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
