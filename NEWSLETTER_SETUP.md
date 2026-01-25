# Newsletter Email Integration Setup Guide

This guide walks you through setting up the Gmail newsletter integration feature for Stash.

## What Was Implemented

Stash now includes a complete newsletter email ingestion system:

- ✅ **Database Schema**: New tables for Gmail accounts, newsletter sources, and message tracking
- ✅ **Gmail OAuth**: Secure OAuth 2.0 authentication to connect multiple Gmail accounts
- ✅ **Sync Function**: Edge Function that fetches emails from Gmail based on sender filters
- ✅ **UI**: Newsletter settings modal with account management and source configuration
- ✅ **Manual Sync**: "Sync Now" button to manually trigger newsletter import

## Setup Steps

### 1. Update Database Schema

Run the updated schema in your Supabase SQL Editor:

```bash
# The schema has been updated in supabase/schema.sql
# You need to run the NEW tables section in your Supabase SQL Editor
```

1. Go to your Supabase project: https://supabase.com/dashboard
2. Navigate to **SQL Editor**
3. Open `supabase/schema.sql` and copy the section starting from `-- Newsletter Email Ingestion Tables`
4. Paste and run it in the SQL Editor

This will create:
- `gmail_accounts` table (stores OAuth tokens for your Gmail accounts)
- `newsletter_sources` table (defines which newsletters to import)
- `gmail_messages` table (deduplication tracking)
- New columns on `saves` table for newsletter metadata

### 2. Set Up Google Cloud Project

You need a Google Cloud project with Gmail API access:

#### A. Create Google Cloud Project

1. Go to [Google Cloud Console](https://console.cloud.google.com/)
2. Create a new project (or use existing)
3. Enable the **Gmail API**:
   - Go to **APIs & Services > Library**
   - Search for "Gmail API"
   - Click **Enable**

#### B. Create OAuth 2.0 Credentials

1. Go to **APIs & Services > Credentials**
2. Click **Create Credentials > OAuth client ID**
3. Configure OAuth consent screen (if not done):
   - User Type: **External**
   - App name: **Stash Newsletter Integration**
   - User support email: Your email
   - Developer contact: Your email
   - Scopes: Add `https://www.googleapis.com/auth/gmail.readonly`
4. Application type: **Web application**
5. Name: **Stash Web App**
6. Authorized redirect URIs:
   ```
   http://localhost:3000/gmail-auth.html
   https://your-stash-url.com/gmail-auth.html
   ```
   (Replace with your actual Stash URL after deployment)
7. Click **Create**
8. Copy the **Client ID** and **Client Secret**

### 3. Configure Stash

#### A. Update web/config.js

Replace the placeholder with your Google OAuth Client ID:

```javascript
GOOGLE_OAUTH_CLIENT_ID: 'YOUR_CLIENT_ID_HERE.apps.googleusercontent.com',
```

#### B. Set Supabase Environment Variables

Your Edge Functions need the OAuth credentials:

1. Go to Supabase Dashboard > **Project Settings > Edge Functions**
2. Add these environment variables:
   ```
   GOOGLE_OAUTH_CLIENT_ID=your_client_id_here.apps.googleusercontent.com
   GOOGLE_OAUTH_CLIENT_SECRET=your_client_secret_here
   GOOGLE_OAUTH_REDIRECT_URI=https://your-stash-url.com/gmail-auth.html
   ```

### 4. Deploy Edge Functions

Deploy the two new Edge Functions to Supabase:

```bash
# Install Supabase CLI if you haven't
npm install -g supabase

# Login to Supabase
supabase login

# Link your project
supabase link --project-ref YOUR_PROJECT_REF

# Deploy gmail-oauth function
supabase functions deploy gmail-oauth

# Deploy sync-newsletters function
supabase functions deploy sync-newsletters
```

### 5. Test the Integration

1. **Open Stash web app**
2. Click **Newsletter Settings** in the sidebar
3. Click **Connect Gmail Account**
4. Follow the OAuth flow to authorize Google
5. After connecting, click **Add Newsletter Source**:
   - Name: e.g., "Morning Brew"
   - Sender Email: e.g., "crew@morningbrew.com"
   - Subject Filter: (optional) e.g., "Daily"
   - Gmail Account: Select the account you just connected
   - Folder/Tags: (optional) Auto-organize imports
6. Click **Sync Now** to test!

## Usage

### Adding Newsletter Sources

Each newsletter source represents a sender you want to import:

- **Name**: Friendly name (e.g., "The Verge")
- **Sender Email**: The exact "from" address (e.g., "newsletter@theverge.com")
- **Subject Filter**: (Optional) Only import emails with this keyword in the subject
- **Gmail Account**: Which connected Gmail account to fetch from
- **Auto-folder**: (Optional) Automatically file in a specific folder
- **Auto-tags**: (Optional) Automatically apply tags

### Manual Sync

Click the **Sync Now** button to manually fetch newsletters. The sync will:

1. Check all connected Gmail accounts
2. For each newsletter source, query Gmail with sender filter
3. Fetch emails from the last 7 days (configurable)
4. Parse email content with Readability
5. Save to Stash with automatic deduplication
6. Apply folder/tag assignments

### Viewing Newsletters

Newsletters appear in your main Stash feed with:
- Source: "newsletter"
- Email metadata (sender, subject)
- Extracted article content

You can filter by:
- Newsletter source
- Folder (if auto-assigned)
- Tags (if auto-tagged)

## Configuration Options

### Gmail Account Settings

Each Gmail account has:
- `sync_days_back`: How many days back to fetch (default: 7)
  - Edit this in the database if you want to change it
  - Example: Sync last 30 days instead of 7

### Newsletter Source Settings

- **Active/Inactive**: Toggle sources on/off without deleting
- **Last Synced**: See when each source was last checked
- **Edit**: Update sender filters or folder/tag assignments
- **Delete**: Remove source completely

## Troubleshooting

### "No Gmail accounts connected" error
- Make sure you completed the OAuth flow
- Check that tokens are stored in `gmail_accounts` table

### OAuth fails with "redirect_uri_mismatch"
- Verify the redirect URI in Google Cloud Console exactly matches your Stash URL
- Include both local (http://localhost:3000) and production URLs

### No emails imported
- Check the sender email is exact (case-sensitive)
- Verify emails exist in the last 7 days
- Try removing subject filter to test
- Check Supabase Edge Function logs for errors

### Emails not parsing correctly
- Some newsletters use complex HTML that Readability can't parse well
- Plain text emails should work fine
- Check the `content` field in the database

### Token expired errors
- Tokens are automatically refreshed
- If refresh fails, disconnect and reconnect the Gmail account

## Future Enhancements

Potential additions for later:

- **Automatic scheduled sync**: Add cron job to sync 2-3 times daily
- **Bulk sync**: "Sync last 30 days" for initial import
- **Sender auto-detection**: Suggest newsletter sources based on your Gmail
- **Rich previews**: Preserve newsletter formatting
- **Unsubscribe tracking**: Mark newsletters as archived when unsubscribed

## Security Notes

- ✅ OAuth tokens are encrypted in Supabase
- ✅ Read-only Gmail access (can't delete or modify emails)
- ✅ Tokens stored server-side only
- ✅ Row-level security enforced on all tables
- ⚠️ Client ID is public (this is normal for OAuth)
- ⚠️ Client Secret must NEVER be exposed (stays in Edge Function env vars)

## Questions or Issues?

The newsletter integration is fully implemented and ready to use! Follow the setup steps above, and you'll be importing newsletters into Stash in no time.

If you run into issues:
1. Check Supabase Edge Function logs
2. Verify OAuth credentials are correct
3. Test with a simple newsletter first (no subject filter)
4. Check browser console for errors
