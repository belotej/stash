-- Stash: Pocket Replacement Schema
-- Run this in your Supabase SQL Editor

-- Enable UUID extension
create extension if not exists "uuid-ossp";

-- Folders table
create table folders (
  id uuid default uuid_generate_v4() primary key,
  user_id uuid references auth.users(id) on delete cascade not null,
  name text not null,
  color text default '#6366f1',
  created_at timestamp with time zone default now(),
  updated_at timestamp with time zone default now()
);

-- Saves table (main content)
create table saves (
  id uuid default uuid_generate_v4() primary key,
  user_id uuid references auth.users(id) on delete cascade not null,
  folder_id uuid references folders(id) on delete set null,

  -- Content
  url text,
  title text,
  excerpt text,
  content text, -- full article text
  highlight text, -- if this is a highlight save

  -- Metadata
  site_name text,
  author text,
  published_at timestamp with time zone,
  image_url text,

  -- Status
  is_archived boolean default false,
  is_favorite boolean default false,
  read_at timestamp with time zone,

  -- Source tracking
  source text default 'extension', -- 'extension', 'import', 'manual'

  -- Audio (TTS)
  audio_url text, -- Generated TTS audio file URL

  created_at timestamp with time zone default now(),
  updated_at timestamp with time zone default now()
);

-- Tags table
create table tags (
  id uuid default uuid_generate_v4() primary key,
  user_id uuid references auth.users(id) on delete cascade not null,
  name text not null,
  color text default '#6366f1',
  created_at timestamp with time zone default now(),

  unique(user_id, name)
);

-- Junction table for saves <-> tags (many-to-many)
create table save_tags (
  save_id uuid references saves(id) on delete cascade not null,
  tag_id uuid references tags(id) on delete cascade not null,
  created_at timestamp with time zone default now(),

  primary key (save_id, tag_id)
);

-- Indexes for performance
create index saves_user_id_idx on saves(user_id);
create index saves_created_at_idx on saves(created_at desc);
create index saves_folder_id_idx on saves(folder_id);
create index saves_is_archived_idx on saves(is_archived);
create index tags_user_id_idx on tags(user_id);
create index folders_user_id_idx on folders(user_id);

-- Full-text search index
alter table saves add column fts tsvector
  generated always as (
    setweight(to_tsvector('english', coalesce(title, '')), 'A') ||
    setweight(to_tsvector('english', coalesce(excerpt, '')), 'B') ||
    setweight(to_tsvector('english', coalesce(content, '')), 'C') ||
    setweight(to_tsvector('english', coalesce(highlight, '')), 'B')
  ) stored;

create index saves_fts_idx on saves using gin(fts);

-- Row Level Security (RLS) - IMPORTANT!
alter table saves enable row level security;
alter table tags enable row level security;
alter table folders enable row level security;
alter table save_tags enable row level security;

-- RLS Policies: Users can only access their own data
create policy "Users can view own saves" on saves
  for select using (auth.uid() = user_id);

create policy "Users can insert own saves" on saves
  for insert with check (auth.uid() = user_id);

create policy "Users can update own saves" on saves
  for update using (auth.uid() = user_id);

create policy "Users can delete own saves" on saves
  for delete using (auth.uid() = user_id);

create policy "Users can view own tags" on tags
  for select using (auth.uid() = user_id);

create policy "Users can insert own tags" on tags
  for insert with check (auth.uid() = user_id);

create policy "Users can update own tags" on tags
  for update using (auth.uid() = user_id);

create policy "Users can delete own tags" on tags
  for delete using (auth.uid() = user_id);

create policy "Users can view own folders" on folders
  for select using (auth.uid() = user_id);

create policy "Users can insert own folders" on folders
  for insert with check (auth.uid() = user_id);

create policy "Users can update own folders" on folders
  for update using (auth.uid() = user_id);

create policy "Users can delete own folders" on folders
  for delete using (auth.uid() = user_id);

-- For save_tags, check via the saves table
create policy "Users can view own save_tags" on save_tags
  for select using (
    exists (select 1 from saves where saves.id = save_id and saves.user_id = auth.uid())
  );

create policy "Users can insert own save_tags" on save_tags
  for insert with check (
    exists (select 1 from saves where saves.id = save_id and saves.user_id = auth.uid())
  );

create policy "Users can delete own save_tags" on save_tags
  for delete using (
    exists (select 1 from saves where saves.id = save_id and saves.user_id = auth.uid())
  );

-- Function to update updated_at timestamp
create or replace function update_updated_at()
returns trigger as $$
begin
  new.updated_at = now();
  return new;
end;
$$ language plpgsql;

-- Triggers for updated_at
create trigger saves_updated_at
  before update on saves
  for each row execute function update_updated_at();

create trigger folders_updated_at
  before update on folders
  for each row execute function update_updated_at();

-- Function for full-text search
create or replace function search_saves(search_query text, user_uuid uuid)
returns setof saves as $$
begin
  return query
  select *
  from saves
  where user_id = user_uuid
    and fts @@ plainto_tsquery('english', search_query)
  order by ts_rank(fts, plainto_tsquery('english', search_query)) desc;
end;
$$ language plpgsql;

-- User preferences table (for digest emails, etc.)
create table user_preferences (
  id uuid default uuid_generate_v4() primary key,
  user_id uuid references auth.users(id) on delete cascade not null unique,

  -- Email digest settings
  digest_enabled boolean default false,
  digest_email text, -- email to send digest to
  digest_day smallint default 0, -- 0 = Sunday, 1 = Monday, etc.
  digest_hour smallint default 9, -- Hour to send (0-23, default 9am)
  last_digest_sent timestamp with time zone,

  created_at timestamp with time zone default now(),
  updated_at timestamp with time zone default now()
);

-- Index for finding users due for digest
create index user_preferences_digest_idx on user_preferences(digest_enabled, digest_day, digest_hour)
  where digest_enabled = true;

-- RLS for user_preferences
alter table user_preferences enable row level security;

create policy "Users can view own preferences" on user_preferences
  for select using (auth.uid() = user_id);

create policy "Users can insert own preferences" on user_preferences
  for insert with check (auth.uid() = user_id);

create policy "Users can update own preferences" on user_preferences
  for update using (auth.uid() = user_id);

-- Trigger for updated_at
create trigger user_preferences_updated_at
  before update on user_preferences
  for each row execute function update_updated_at();

-- ============================================
-- Newsletter Email Ingestion Tables
-- ============================================

-- Gmail accounts table (supports multiple Gmail accounts per user)
create table gmail_accounts (
  id uuid default uuid_generate_v4() primary key,
  user_id uuid references auth.users(id) on delete cascade not null,
  account_email text not null,           -- Email address (e.g., "jason@gmail.com")
  account_name text,                     -- Friendly name (e.g., "Personal", "Work")
  refresh_token text not null,
  access_token text,
  token_expires_at timestamp with time zone,
  last_synced timestamp with time zone,
  sync_days_back smallint default 7,     -- How many days back to fetch emails
  is_active boolean default true,
  created_at timestamp with time zone default now(),
  updated_at timestamp with time zone default now(),

  unique(user_id, account_email)
);

-- Newsletter sources table (tracks sender filters for email ingestion)
create table newsletter_sources (
  id uuid default uuid_generate_v4() primary key,
  user_id uuid references auth.users(id) on delete cascade not null,
  name text not null,                    -- "The Verge", "Morning Brew", etc.
  email_from text not null,              -- Sender email to filter (e.g., "newsletter@morningbrew.com")
  subject_filter text,                   -- Optional subject keyword filter
  gmail_account_id uuid references gmail_accounts(id) on delete cascade, -- Which Gmail account to fetch from
  folder_id uuid references folders(id) on delete set null, -- Auto-assign to folder
  auto_tag text[],                       -- Auto-apply tags
  is_active boolean default true,
  last_synced timestamp with time zone,
  created_at timestamp with time zone default now(),
  updated_at timestamp with time zone default now(),

  unique(user_id, name)
);

-- Gmail messages table (deduplication tracking)
create table gmail_messages (
  id uuid default uuid_generate_v4() primary key,
  user_id uuid references auth.users(id) on delete cascade not null,
  gmail_message_id text not null,        -- Gmail's unique message ID
  gmail_thread_id text,
  save_id uuid references saves(id) on delete set null, -- Link to created save
  processed_at timestamp with time zone default now(),

  unique(user_id, gmail_message_id)
);

-- Extend saves table with newsletter metadata
alter table saves add column email_from text;
alter table saves add column email_subject text;
alter table saves add column gmail_message_id text;
alter table saves add column newsletter_source_id uuid references newsletter_sources(id) on delete set null;

-- Indexes for performance
create index gmail_accounts_user_id_idx on gmail_accounts(user_id);
create index newsletter_sources_user_id_idx on newsletter_sources(user_id);
create index newsletter_sources_gmail_account_id_idx on newsletter_sources(gmail_account_id);
create index gmail_messages_user_id_idx on gmail_messages(user_id);
create index gmail_messages_gmail_message_id_idx on gmail_messages(gmail_message_id);
create index saves_newsletter_source_id_idx on saves(newsletter_source_id);
create index saves_gmail_message_id_idx on saves(gmail_message_id);

-- RLS policies for gmail_accounts
alter table gmail_accounts enable row level security;

create policy "Users can view own gmail accounts" on gmail_accounts
  for select using (auth.uid() = user_id);

create policy "Users can insert own gmail accounts" on gmail_accounts
  for insert with check (auth.uid() = user_id);

create policy "Users can update own gmail accounts" on gmail_accounts
  for update using (auth.uid() = user_id);

create policy "Users can delete own gmail accounts" on gmail_accounts
  for delete using (auth.uid() = user_id);

-- RLS policies for newsletter_sources
alter table newsletter_sources enable row level security;

create policy "Users can view own newsletter sources" on newsletter_sources
  for select using (auth.uid() = user_id);

create policy "Users can insert own newsletter sources" on newsletter_sources
  for insert with check (auth.uid() = user_id);

create policy "Users can update own newsletter sources" on newsletter_sources
  for update using (auth.uid() = user_id);

create policy "Users can delete own newsletter sources" on newsletter_sources
  for delete using (auth.uid() = user_id);

-- RLS policies for gmail_messages
alter table gmail_messages enable row level security;

create policy "Users can view own gmail messages" on gmail_messages
  for select using (auth.uid() = user_id);

create policy "Users can insert own gmail messages" on gmail_messages
  for insert with check (auth.uid() = user_id);

-- Triggers for updated_at
create trigger gmail_accounts_updated_at
  before update on gmail_accounts
  for each row execute function update_updated_at();

create trigger newsletter_sources_updated_at
  before update on newsletter_sources
  for each row execute function update_updated_at();
