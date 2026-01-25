import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { parseHTML } from "https://esm.sh/linkedom@0.16.8";
import { Readability } from "https://esm.sh/@mozilla/readability@0.5.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

// Helper: Extract email header value
function getHeader(message: any, headerName: string): string | null {
  const header = message.payload.headers.find(
    (h: any) => h.name.toLowerCase() === headerName.toLowerCase()
  );
  return header?.value || null;
}

// Helper: Extract email address from "Name <email@example.com>" format
function extractEmailAddress(fromHeader: string): string {
  const match = fromHeader.match(/<(.+?)>/);
  return match ? match[1] : fromHeader;
}

// Helper: Extract sender name from "Name <email@example.com>" format
function extractSenderName(fromHeader: string): string {
  const match = fromHeader.match(/^(.+?)\s*</);
  if (match) {
    return match[1].replace(/"/g, '').trim();
  }
  return extractEmailAddress(fromHeader);
}

// Helper: Decode base64url
function decodeBase64Url(str: string): string {
  const base64 = str.replace(/-/g, '+').replace(/_/g, '/');
  return atob(base64);
}

// Helper: Extract HTML body from Gmail message
function getHtmlBody(payload: any): string {
  if (payload.mimeType === "text/html" && payload.body?.data) {
    return decodeBase64Url(payload.body.data);
  }

  if (payload.parts) {
    for (const part of payload.parts) {
      if (part.mimeType === "text/html" && part.body?.data) {
        return decodeBase64Url(part.body.data);
      }
      // Recursively check nested parts
      if (part.parts) {
        const html = getHtmlBody(part);
        if (html) return html;
      }
    }
  }

  // Fallback to plain text
  if (payload.mimeType === "text/plain" && payload.body?.data) {
    return decodeBase64Url(payload.body.data);
  }

  if (payload.parts) {
    for (const part of payload.parts) {
      if (part.mimeType === "text/plain" && part.body?.data) {
        return decodeBase64Url(part.body.data);
      }
    }
  }

  return "";
}

// Helper: Parse newsletter email content
function parseNewsletterEmail(message: any) {
  const from = getHeader(message, "From") || "";
  const subject = getHeader(message, "Subject") || "No Subject";
  const messageId = getHeader(message, "Message-ID") || "";
  const dateStr = getHeader(message, "Date");
  const threadId = message.threadId;

  const htmlBody = getHtmlBody(message.payload);

  let title = subject;
  let excerpt = "";
  let content = "";
  let author = extractSenderName(from);
  const siteName = extractSenderName(from);
  const emailFrom = extractEmailAddress(from);

  // Try to parse HTML with Readability
  if (htmlBody && htmlBody.includes("<")) {
    try {
      const { document } = parseHTML(htmlBody);
      const reader = new Readability(document);
      const article = reader.parse();

      if (article) {
        excerpt = article.excerpt || "";

        // Extract paragraphs with line breaks
        if (article.content) {
          const { document: articleDoc } = parseHTML(article.content);
          const paragraphs: string[] = [];
          articleDoc.querySelectorAll("p").forEach((p: any) => {
            const text = p.textContent?.trim();
            if (text) paragraphs.push(text);
          });
          content = paragraphs.join("\n\n");
        }

        if (!content && article.textContent) {
          content = article.textContent;
        }
      }
    } catch (err) {
      console.error("Readability parsing failed:", err);
      // Fall back to plain content
      content = htmlBody.substring(0, 50000);
    }
  } else {
    // Plain text email
    content = htmlBody;
  }

  // Generate excerpt from content if not available
  if (!excerpt && content) {
    excerpt = content.substring(0, 300);
  }

  const publishedAt = dateStr ? new Date(dateStr) : new Date();

  return {
    title,
    excerpt,
    content: content.substring(0, 100000), // Limit to 100K chars
    author,
    site_name: siteName,
    email_from: emailFrom,
    email_subject: subject,
    gmail_message_id: messageId,
    gmail_thread_id: threadId,
    published_at: publishedAt,
  };
}

// Helper: Refresh access token if expired
async function refreshAccessToken(account: any, supabase: any): Promise<string> {
  const now = new Date();
  const expiresAt = new Date(account.token_expires_at);

  // If token is still valid, return it
  if (expiresAt > now && account.access_token) {
    return account.access_token;
  }

  // Refresh the token
  const clientId = Deno.env.get("GOOGLE_OAUTH_CLIENT_ID");
  const clientSecret = Deno.env.get("GOOGLE_OAUTH_CLIENT_SECRET");

  const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({
      client_id: clientId!,
      client_secret: clientSecret!,
      refresh_token: account.refresh_token,
      grant_type: "refresh_token",
    }),
  });

  if (!tokenResponse.ok) {
    const errorData = await tokenResponse.json();
    throw new Error(`Token refresh failed: ${errorData.error_description || errorData.error}`);
  }

  const tokens = await tokenResponse.json();
  const newExpiresAt = new Date(Date.now() + (tokens.expires_in * 1000));

  // Update database with new token
  await supabase
    .from("gmail_accounts")
    .update({
      access_token: tokens.access_token,
      token_expires_at: newExpiresAt.toISOString(),
    })
    .eq("id", account.id);

  return tokens.access_token;
}

// Helper: Get date N days ago in Gmail format (YYYY/MM/DD)
function getDateNDaysAgo(days: number): string {
  const date = new Date();
  date.setDate(date.getDate() - days);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}/${month}/${day}`;
}

serve(async (req) => {
  // Handle CORS preflight
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const { user_id } = await req.json();

    if (!user_id) {
      return new Response(
        JSON.stringify({ error: "user_id required" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
    );

    // Fetch all active Gmail accounts for this user
    const { data: accounts, error: accountsError } = await supabase
      .from("gmail_accounts")
      .select("*")
      .eq("user_id", user_id)
      .eq("is_active", true);

    if (accountsError) throw accountsError;

    if (!accounts || accounts.length === 0) {
      return new Response(
        JSON.stringify({ error: "No Gmail accounts connected" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    let totalNewSaves = 0;
    let totalDuplicates = 0;
    let totalProcessed = 0;

    // Process each Gmail account
    for (const account of accounts) {
      console.log(`Processing account: ${account.account_email}`);

      // Refresh access token if needed
      const accessToken = await refreshAccessToken(account, supabase);

      // Fetch newsletter sources for this account
      const { data: sources, error: sourcesError } = await supabase
        .from("newsletter_sources")
        .select("*")
        .eq("gmail_account_id", account.id)
        .eq("is_active", true);

      if (sourcesError) throw sourcesError;

      if (!sources || sources.length === 0) {
        console.log(`No newsletter sources configured for ${account.account_email}`);
        continue;
      }

      // Process each newsletter source
      for (const source of sources) {
        console.log(`Processing source: ${source.name} (${source.email_from})`);

        // Build Gmail search query
        let query = `from:${source.email_from}`;

        if (source.subject_filter) {
          query += ` subject:${source.subject_filter}`;
        }

        const daysBack = account.sync_days_back || 7;
        const afterDate = getDateNDaysAgo(daysBack);
        query += ` after:${afterDate}`;

        console.log(`Gmail query: ${query}`);

        // Fetch messages from Gmail API
        const messagesResponse = await fetch(
          `https://gmail.googleapis.com/gmail/v1/users/me/messages?q=${encodeURIComponent(query)}&maxResults=100`,
          {
            headers: {
              "Authorization": `Bearer ${accessToken}`,
            },
          }
        );

        if (!messagesResponse.ok) {
          const errorData = await messagesResponse.json();
          console.error(`Gmail API error:`, errorData);
          continue;
        }

        const messagesData = await messagesResponse.json();
        const messages = messagesData.messages || [];

        console.log(`Found ${messages.length} messages`);

        // Process each message
        for (const msg of messages) {
          totalProcessed++;

          // Fetch full message content
          const messageResponse = await fetch(
            `https://gmail.googleapis.com/gmail/v1/users/me/messages/${msg.id}`,
            {
              headers: {
                "Authorization": `Bearer ${accessToken}`,
              },
            }
          );

          if (!messageResponse.ok) {
            console.error(`Failed to fetch message ${msg.id}`);
            continue;
          }

          const fullMessage = await messageResponse.json();
          const messageId = getHeader(fullMessage, "Message-ID");

          // Check if already processed
          const { data: existingMsg } = await supabase
            .from("gmail_messages")
            .select("id")
            .eq("user_id", user_id)
            .eq("gmail_message_id", messageId)
            .single();

          if (existingMsg) {
            console.log(`Skipping duplicate: ${messageId}`);
            totalDuplicates++;
            continue;
          }

          // Parse email content
          const parsed = parseNewsletterEmail(fullMessage);

          // Create save record
          const { data: save, error: saveError } = await supabase
            .from("saves")
            .insert({
              user_id,
              url: `https://mail.google.com/mail/u/0/#inbox/${fullMessage.id}`, // Link to Gmail
              title: parsed.title,
              excerpt: parsed.excerpt,
              content: parsed.content,
              author: parsed.author,
              site_name: parsed.site_name,
              published_at: parsed.published_at,
              source: "newsletter",
              email_from: parsed.email_from,
              email_subject: parsed.email_subject,
              gmail_message_id: parsed.gmail_message_id,
              newsletter_source_id: source.id,
              folder_id: source.folder_id || null,
            })
            .select()
            .single();

          if (saveError) {
            console.error("Error creating save:", saveError);
            continue;
          }

          // Track in gmail_messages for deduplication
          await supabase.from("gmail_messages").insert({
            user_id,
            gmail_message_id: parsed.gmail_message_id,
            gmail_thread_id: parsed.gmail_thread_id,
            save_id: save.id,
          });

          // Auto-tag if configured
          if (source.auto_tag && source.auto_tag.length > 0) {
            for (const tagName of source.auto_tag) {
              // Get or create tag
              const { data: tag } = await supabase
                .from("tags")
                .select("id")
                .eq("user_id", user_id)
                .eq("name", tagName)
                .single();

              let tagId = tag?.id;

              if (!tagId) {
                const { data: newTag } = await supabase
                  .from("tags")
                  .insert({ user_id, name: tagName })
                  .select("id")
                  .single();
                tagId = newTag?.id;
              }

              if (tagId) {
                await supabase.from("save_tags").insert({
                  save_id: save.id,
                  tag_id: tagId,
                });
              }
            }
          }

          totalNewSaves++;
          console.log(`Created save: ${parsed.title}`);
        }

        // Update last_synced for source
        await supabase
          .from("newsletter_sources")
          .update({ last_synced: new Date().toISOString() })
          .eq("id", source.id);
      }

      // Update last_synced for account
      await supabase
        .from("gmail_accounts")
        .update({ last_synced: new Date().toISOString() })
        .eq("id", account.id);
    }

    return new Response(
      JSON.stringify({
        success: true,
        accounts_synced: accounts.length,
        newsletters_processed: totalProcessed,
        new_saves: totalNewSaves,
        duplicates_skipped: totalDuplicates,
      }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );

  } catch (err) {
    console.error("Sync error:", err);
    return new Response(
      JSON.stringify({ error: err.message }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
