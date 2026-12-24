-- REHOBOTH BUSINESS CONTROL — collaboration & messaging
-- Run once in Supabase SQL Editor. Does not alter sales, stock or accounting data.
create table if not exists public.team_messages (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  sender_id uuid not null references auth.users(id) on delete cascade,
  sender_name text not null default 'Utilisateur',
  message text not null check (char_length(message) between 1 and 4000),
  created_at timestamptz not null default now()
);
create index if not exists team_messages_org_created_idx
  on public.team_messages (organization_id, created_at desc);
alter table public.team_messages enable row level security;
drop policy if exists team_messages_read_members on public.team_messages;
create policy team_messages_read_members on public.team_messages
for select to authenticated
using (exists (
  select 1 from public.organization_members m
  where m.organization_id = team_messages.organization_id
    and m.user_id = auth.uid()
));
drop policy if exists team_messages_send_members on public.team_messages;
create policy team_messages_send_members on public.team_messages
for insert to authenticated
with check (
  sender_id = auth.uid()
  and exists (
    select 1 from public.organization_members m
    where m.organization_id = team_messages.organization_id
      and m.user_id = auth.uid()
  )
);
drop policy if exists team_messages_delete_own_or_admin on public.team_messages;
create policy team_messages_delete_own_or_admin on public.team_messages
for delete to authenticated
using (
  sender_id = auth.uid()
  or exists (
    select 1 from public.organization_members m
    where m.organization_id = team_messages.organization_id
      and m.user_id = auth.uid()
      and lower(coalesce(m.role,'')) in ('pdg','admin','administrator')
  )
);
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'team_messages'
  ) then
    alter publication supabase_realtime add table public.team_messages;
  end if;
end $$;
