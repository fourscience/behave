# Glossary

One entry per term. Keep it alphabetical. Edit through `model-domain`.

| Term | Definition | Example | Not to be confused with | Owner (team/context) |
|---|---|---|---|---|
| Appetite | The fixed time we are willing to spend on a piece of work. Scope flexes, time does not. | "This is a 1-week appetite." | Estimate | All |
| Connect offer | The repositories a project admin may add as installation sources, built on the server from what their own GitHub user can see. Single use, expires after 10 minutes. | "The offer only listed acme/api, so acme/secret couldn't be added." | Installation (everything the app can reach) | All |
| Disconnected | An installation source Helion can no longer reach because the app was uninstalled or suspended, the repository was removed from the installation, or the app settings were deleted. Reconnecting reattaches the same source. | "backend is disconnected since the org removed the app." | Deleted source | All |
| GitHub App | The one app per Helion instance that an instance admin creates on GitHub. It is installed on accounts and gives Helion short-lived, per-repository tokens. | "Install the GitHub App on acme and pick the repos." | OAuth app, personal access token | All |
| Goldfish | An agent session that reviews an artifact with no access to the author's conversation. | "The goldfish couldn't explain the retry rule." | Code reviewer (human) | All |
| Harness | The coding agent program that changes a repository for a builder run: claude-code, codex, copilot, Helion's builtin tool loop (any AI provider, e.g. OpenRouter) or a custom command. | "Run the slice with the codex harness." | Runner (where it runs), AI provider (the model API) | All |
| Horizon | The top level of work: a demand or outcome worth pursuing. Runs its own flow at strategy scale (bet, arcs, outcome) or rolls up the arcs and days under it. | "Horizon: teams run their whole delivery in Helion." | Epic, roadmap theme | All |
| Installation | The GitHub App installed on one GitHub user or organization, with the repositories that account chose to share. | "The acme installation shares api and web." | Installation source | All |
| Installation source | A GitHub source that reaches its repository through an installation and stores no token. | "backend is an installation source, so there is no token to rotate." | Token source | All |
| Instance admin | The person who administers the whole Helion install (the first account to sign up is one). Creates the GitHub App. | "Ask the instance admin to set up the GitHub App." | Project admin | All |
| Project admin | A member with the admin role in one project. Adds, edits and removes that project's sources, runners and repositories. Instance admins act as project admins in every project. | "Only a project admin can connect GitHub." | Instance admin | All |
| Reference | Something outside Helion attached to a work item or the project for agents to read: a Confluence page, repo file, Jira issue or URL, kept as a snapshot. Inherited by everything below the item. | "The checkout rules page is a reference on the horizon." | Artifact (a Helion document); import turns a reference into one | All |
| Runner | Where a harness runs: the Helion server itself (local), a machine you register (self-hosted), GitHub Actions, or a managed service called by webhook. Claims build jobs, pushes a branch, reports back. | "The build ran on the self-hosted runner in the office." | Harness, CI pipeline | All |
| Slice | A thin, end-to-end, demoable piece of a feature that fits one fresh agent session or about one human day. | "Slice 3: user can cancel a pending order." | Task, layer | All |
| Source | A connected repository, Jira project or Confluence space, named per project (backend, mobile, specs) and marked context, work and/or tracker. | "Attach the spec from the specs source." | Integration (the kind of tool) | All |
| Token source | A source that holds a pasted token (personal access token, app password or API token). | "The GHE repo stays a token source." | Installation source | All |
| Work area | The work sources a work item changes. Children inherit it; agents change code or tickets only there. | "This day's work areas are backend and mobile." | Component, team | All |
| Workspace | The all-in-one chat page: a sidebar of the work items you are involved in (created, assigned, wrote in, or a gate waits for your role), the selected item's thread with the elephant, and its steps, docs, references, pull requests and related work beside it. | "Open the workspace on your phone and answer the grill on HEL-9." | Project (the workspace spans all your projects), Task (we say work item) | All |
