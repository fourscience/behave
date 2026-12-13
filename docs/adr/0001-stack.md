# 0001. One Node service on plain Postgres

- Status: accepted
- Date: 2026-12-13

## Context
Behave needs accounts, project permissions with roles, realtime updates on boards and threads,
co-editing of markdown artifacts, streaming agent output and an MCP endpoint for coding harnesses.
It must be self-hostable with one command, and small enough that the team (and its agents) can
change any part of it.

## Options
1. **Self-hosted Supabase** (Postgres + GoTrue auth + PostgREST + Realtime + Storage). Gives auth
   and row-level security for free, but runs about ten containers, puts permission logic in RLS
   policies, and still needs a server for agent runs, Yjs, MCP and webhooks.
2. **Plain Postgres + one Node service** (Fastify). Auth, permissions and realtime live in about a
   thousand lines we own; Postgres `LISTEN/NOTIFY` fans events out across instances.
3. A hosted backend (Firebase, Convex, Liveblocks). Fastest start; not self-hostable on our terms.

## Decision
Option 2. Postgres is the only stateful dependency. Gate rules (role, read-at-latest-version,
peer, goldfish first) are enforced in one place, in TypeScript, next to the tests that prove them.
The schema stays plain SQL, so moving to Supabase later (RLS on the same tables, GoTrue for users)
is possible without a data migration.

## Consequences
- We own session auth, invite flows and password hashing (bcrypt). No SSO yet.
- Yjs documents are held in memory by the instance that opened them; one instance, or sticky
  routing by artifact id, until BEH-1 ("Scale realtime collaboration across server instances") lands.
- `NOTIFY` payloads are capped at 8 kB; events carry ids, not content.

## Revisit when
We need SSO or SCIM, more than a few hundred concurrent editors, or file storage beyond markdown.
