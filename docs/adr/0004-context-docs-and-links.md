# 0004. Context docs kept by roles, and links agents follow

- Status: accepted
- Date: 2026-12-16

## Context
What shapes a project (what it is, house rules, the architecture, coding guidelines, test strategy) lived in loose docs,
the glossary and ADRs, and anyone with edit access could change any of it. Agents saw the glossary and ADR titles, not
these. Teams want each role to keep its own docs (the architect the architecture, developers the coding guidelines),
everyone and every agent to read them, and nobody else to change them: QA reads project.md but doesn't edit it.
Docs also refer to each other, and an agent working from one doc should be able to reach the ones it points to.

## Options
1. **A permission per document, set by hand.** Flexible, but nothing says which docs matter for agents, and roles
   don't bring their docs along.
2. **Context docs as a kind of project doc under `context/`, kept by roles.** Two sources: the project's own list
   (admins pick the keepers) and a `context` rule on role cards (adding the architect brings
   `context/architecture.md`). One check, `docWriteRefusal`, guards every write path; agents get the docs by default.
3. **Store them outside Helion (in the repo) and read them from there.** Agents in a checkout would see them, but
   Helion's own agents, the elephant and people outside the repo would not, and nothing enforces who changes them.

## Decision
Option 2. A context doc is a project-level doc under `context/`. Its keepers are the union of the roles ticked in the
project's list and the roles whose cards keep it. Writes need a keeper role: REST saves, live (Yjs) editing, delete,
agent runs (for the person who starts them), elephant proposals (applied by a person), imports and the harness API.
No access level overrides it, admins included; admins change the keepers instead, and that is logged (in Settings,
and when a role's card starts or stops keeping a doc). A role that keeps a doc (in the project's list or through its
card) can't be removed until the doc is handed off, a logged change, so a doc never opens up or locks unnoticed.

One doc, one path: doc paths are refused with `.`/`..`/empty segments or stray spaces (so `./context/project.md` can't
sit beside `context/project.md`, in Helion or in the exported repo), a context doc is matched without case and must be
written with its own spelling, `context/` is closed to work item docs (no item doc can shadow a context doc for
agents), and a path under `context/` that isn't a context doc can't be written (only deleted) until an admin adds it.

Links are plain relative markdown links resolved in the export layout (project docs at the root, work item docs under
`work/<n>-<slug>/`), so one link works in Helion, for agents and in the repository. Agents follow links two hops
within a character budget; broken links become warnings. Isolation holds: the elephant, scout and scribe follow any
link; the builder follows links into project docs and into the spec, examples, UX or ticket at the top of its own or
its parent's folder (never reviews or other slices); the goldfish only into context docs, the glossary and ADRs
(never plans or handoffs, even project-level ones). Harnesses read with `follow` over REST, MCP or the CLI.

## Consequences
- The elephant may now propose writes under `/context/`. It reads outside text, so a change still needs a person
  holding a keeper role to apply it.
- A context doc nobody holds a keeper role for can't be changed until an admin changes its keepers.
- Paths are fixed under `context/`; a doc elsewhere is not a context doc.
- Every agent run carries the "always" docs: large ones cost context. Mark them "on demand" instead.
- Backlinks scan the project's docs on each read: fine for a POC, an index table when projects get big.
- Live editing checks the keeper rule when a person opens the doc. If keepers change while it is open, the change
  applies the next time they open it; saving a version is checked every time.
- Harness reads (`helion doc`, `read_doc`) are a person's reads with their token: any member reads any doc and its
  links. Agent isolation applies to Helion's own agent runs, not to a harness a person runs.
- Seeded keepers are only roles the project has; a project without PO, PM or Dev gets an open doc until an admin
  picks keepers.

## Revisit when
- Teams want keepers per section of a doc, review-before-change (a gate) on context docs, or context docs per work area.
