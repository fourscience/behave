# Glossary

One entry per term. Keep it alphabetical. Edit through `model-domain`.

| Term | Definition | Example | Not to be confused with | Owner (team/context) |
|---|---|---|---|---|
| Appetite | The fixed time we are willing to spend on a piece of work. Scope flexes, time does not. | "This is a 1-week appetite." | Estimate | All |
| Goldfish | An agent session that reviews an artifact with no access to the author's conversation. | "The goldfish couldn't explain the retry rule." | Code reviewer (human) | All |
| Harness | The coding agent program that changes a repository for a builder run: claude-code, codex, copilot, Helion's builtin tool loop (any AI provider, e.g. OpenRouter) or a custom command. | "Run the slice with the codex harness." | Runner (where it runs), AI provider (the model API) | All |
| Horizon | The top level of work: a demand or outcome worth pursuing. Runs its own flow at strategy scale (bet, arcs, outcome) or rolls up the arcs and days under it. | "Horizon: teams run their whole delivery in Helion." | Epic, roadmap theme | All |
| Hosting | Where an Atlassian source runs: Atlassian Cloud (the default) or self-hosted Data Center / Server, which signs in with a token at the source's own base URL (a personal access token; for Bitbucket an HTTP access token or a username and password). | "The specs source is self-hosted, so its hosting is Data Center." | Runner (where builds run) | All |
| Reference | Something outside Helion attached to a work item or the project for agents to read: a Confluence page, repo file, Jira issue or URL, kept as a snapshot. Inherited by everything below the item. | "The checkout rules page is a reference on the horizon." | Artifact (a Helion document); import turns a reference into one | All |
| Runner | Where a harness runs: the Helion server itself (local), a machine you register (self-hosted), GitHub Actions, or a managed service called by webhook. Claims build jobs, pushes a branch, reports back. | "The build ran on the self-hosted runner in the office." | Harness, CI pipeline | All |
| Slice | A thin, end-to-end, demoable piece of a feature that fits one fresh agent session or about one human day. | "Slice 3: user can cancel a pending order." | Task, layer | All |
| Source | A connected repository, Jira project or Confluence space, named per project (backend, mobile, specs) and marked context, work and/or tracker. | "Attach the spec from the specs source." | Integration (the kind of tool) | All |
| Work area | The work sources a work item changes. Children inherit it; agents change code or tickets only there. | "This day's work areas are backend and mobile." | Component, team | All |
| Workspace | The all-in-one chat page: a sidebar of the work items you are involved in (created, assigned, wrote in, or a gate waits for your role), the selected item's thread with the elephant, and its steps, docs, references, pull requests and related work beside it. | "Open the workspace on your phone and answer the grill on HEL-9." | Project (the workspace spans all your projects), Task (we say work item) | All |
