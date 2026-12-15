# Reviews: GitHub App connect

## Goldfish 1 (critique, ready, explain): NOT READY
Blockers:
- B1: the OAuth and manifest mechanics were underspecified.
- B2: `/user/installations` let a user link repositories they can't see.
- B3: the plain source API could forge `installation_id`, `api_url` or `clone_url`.
- B4: the app's visibility and owner were undecided.

Should-fix items: the old webhook route, the token use sites, workflows permission for runners, redaction and old runners,
repository id, lifecycle, the `APP_SECRET` guard, state rules, the admin page, glossary and open questions.
How they were addressed: revision 2.

## Goldfish 2 (ready, critique): NOT READY
Status of the earlier blockers:
- B1 and B4 are fixed.
- B2 and B3 were only partly fixed.

New blockers:
- X1: PUT could turn a token source into an installation source.
- X2: read access on GitHub led to write access through Helion.
- X3: forcing `api.github.com` made the fake GitHub server unreachable.

Should-fix items: rule cross-references, PUT body semantics, state on the setup URL, 422 on mint, interfaces and tables,
reattaching within the same project, the E5.5 rule, the use-site list (eager vs lazy minting), the success-measure query,
and the old route's single-source fallback. Nits included revoking the user token and `/repositories/{id}` paths.
How they were addressed: revision 3 (E3.2 to E3.4, E2.4, R3 base-URL settings, Interfaces, a lazy `tokenFor`, E6.5 and E6.6).

## Goldfish 3: see below

## Goldfish 3 (ready, verify): NOT READY
Status of the earlier blockers:
- B1, B2, B4, X1 and X3 are resolved.
- B3 is mostly resolved.
- X2 is not resolved.

New blocker:
- BLOCKER-1: the *work* purpose gated only the label. Export, a builder run with an explicit source, and GitHub Actions dispatch could still write.

Should-fix items:
- R3 scope vs GHES token sources
- test plumbing for the base URLs
- PUT with keys left out
- non-GitHub clients and RepoSetup when `Source.token` goes away
- E4.5 vs dispatch
- missing interfaces
- the measure's query
- the cache vs refresh conflict
- clearing the cache on disconnect
- reattaching without `push`
- search paths
- `workflows: write` on push tokens

How they were addressed: revision 4. Read-only tokens for non-work sources (E4.7), R3 limited to installation sources, call-time settings,
PUT keeps protected keys, `tokenFor` for every kind, push tokens not cached and without workflows, cache drops, E2.11 activity detail,
and the interface additions.

## Goldfish 4: see below
