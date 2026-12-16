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
No access level overrides it, admins included; admins change the keepers instead, and that is logged.

Links are plain relative markdown links resolved in the export layout (project docs at the root, work item docs under
`work/<n>-<slug>/`), so one link works in Helion, for agents and in the repository. Agents follow links two hops
within a character budget; a builder or goldfish follows them only into project docs (their isolation rules hold);
broken links become warnings. Harnesses read with `follow` over REST, MCP or the CLI.

## Consequences
- The elephant may now propose writes under `/context/`. It reads outside text, so a change still needs a person
  holding a keeper role to apply it.
- A context doc nobody holds a keeper role for can't be changed until an admin changes its keepers.
- Paths are fixed under `context/`; a doc elsewhere is not a context doc.
- Every agent run carries the "always" docs: large ones cost context. Mark them "on demand" instead.
- Backlinks scan the project's docs on each read: fine for a POC, an index table when projects get big.

## Revisit when
- Teams want keepers per section of a doc, review-before-change (a gate) on context docs, or context docs per work area.
