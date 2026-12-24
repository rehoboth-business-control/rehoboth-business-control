-- REHOBOTH BUSINESS CONTROL — idempotent offline chat delivery
-- Run once in Supabase SQL Editor after the existing team_messages migration.
alter table public.team_messages
  add column if not exists client_message_id uuid;

create unique index if not exists team_messages_client_message_id_uidx
  on public.team_messages (client_message_id)
  where client_message_id is not null;

comment on column public.team_messages.client_message_id is
  'Stable client-generated UUID used to safely retry queued offline messages without duplicates.';
