-- Saved Myla Assistant chats. Each chat is private to the person who wrote it:
-- owners and administrators have no policy that lets them read someone else's.
-- A saved answer keeps record ids, not record contents. Reopening a chat reads
-- the records again under the reader's current permissions.
create table if not exists public.myla_chats (
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.organizations(id) on delete cascade,
 user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
 title text not null check (char_length(title) between 1 and 120),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
create table if not exists public.myla_chat_turns (
 id uuid primary key default gen_random_uuid(),
 chat_id uuid not null references public.myla_chats(id) on delete cascade,
 question text not null check (char_length(question) between 1 and 2000),
 reply jsonb not null check (octet_length(reply::text) <= 20000),
 -- The change prepared from this question, if any. Its outcome is read from the
 -- proposal itself, so a chat can never claim a change that did not happen.
 proposal_id uuid references public.myla_action_proposals(id) on delete set null,
 created_at timestamptz not null default now()
);
create index if not exists myla_chats_mine on public.myla_chats(organization_id,user_id,updated_at desc);
create index if not exists myla_chats_user on public.myla_chats(user_id);
create index if not exists myla_chat_turns_chat on public.myla_chat_turns(chat_id,created_at);
create index if not exists myla_chat_turns_proposal on public.myla_chat_turns(proposal_id) where proposal_id is not null;

alter table public.myla_chats enable row level security;
alter table public.myla_chat_turns enable row level security;
revoke all on public.myla_chats, public.myla_chat_turns from public, anon, authenticated;
grant select, delete on public.myla_chats to authenticated;
grant insert (organization_id,user_id,title), update (title,updated_at) on public.myla_chats to authenticated;
grant select on public.myla_chat_turns to authenticated;
grant insert (chat_id,question,reply), update (proposal_id) on public.myla_chat_turns to authenticated;
grant select, insert, update, delete on public.myla_chats, public.myla_chat_turns to service_role;

-- app_role is null for anyone who has left the company, or while it is inactive.
drop policy if exists myla_chats_own on public.myla_chats;
create policy myla_chats_own on public.myla_chats for all to authenticated
 using (user_id=(select auth.uid()) and public.app_role(organization_id) is not null)
 with check (user_id=(select auth.uid()) and public.app_role(organization_id) is not null);
drop policy if exists myla_chat_turns_own on public.myla_chat_turns;
create policy myla_chat_turns_own on public.myla_chat_turns for all to authenticated
 using (exists (select 1 from public.myla_chats c where c.id=chat_id and c.user_id=(select auth.uid())))
 with check (exists (select 1 from public.myla_chats c where c.id=chat_id and c.user_id=(select auth.uid())));
