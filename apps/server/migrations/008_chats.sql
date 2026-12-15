-- Workspace chats: a conversation with the elephant in a project, not tied to one work item.
-- From a chat (or a work item thread) the elephant proposes actions - create or update work items,
-- write docs - and a human applies them.
create table chats (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  created_by uuid not null references users(id),
  title text not null default 'New chat',
  -- Set while the elephant answers, so a chat gets one answer at a time; a stale value (a crash) expires.
  answering_since timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index chats_created_by on chats (created_by, updated_at desc);

alter table messages alter column work_item_id drop not null;
alter table messages add column chat_id uuid references chats(id) on delete cascade;
alter table messages add constraint messages_one_home check ((work_item_id is null) <> (chat_id is null));
create index messages_chat on messages (chat_id, created_at);

-- Actions the elephant proposed in this message: [{ do, ..., status: proposed|applied|failed|dismissed, result?, error? }]
alter table messages add column actions jsonb;
alter table messages add column actions_status text check (actions_status in ('proposed', 'applying', 'applied', 'dismissed'));
alter table messages add column actions_claimed_at timestamptz;

-- Runs outlive a deleted chat, for the audit of what the elephant read and wrote.
alter table agent_runs add column chat_id uuid references chats(id) on delete set null;
