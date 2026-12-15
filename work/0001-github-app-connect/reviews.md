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


## Goldfish 4 (verify, ready): NOT READY
BLOCKER-1 is resolved, and so are the review 3 items except S5 (partly) and S11 (gap). New blockers:
- N1: read-only tokens broke the *tracker* purpose.
- N2: "Reconnect" had no path for a connected source.

Should-fix items:
- RepoSetup test strength
- the Workflows permission had no use
- a reattach could leave no purposes
- the return shape of `tokenFor`
- where the workflow error comes from

Addressed in revision 5:
- permissions by purpose (E4.8)
- *tracker* needs `push`
- E6.5 covers connected sources and falls back to *context*
- *Reconnect* in every card menu
- the Workflows permission dropped
- `{token, expires_at}`
- server-side error mapping
- the fake checks `authorization`

## Goldfish 5 (verify): NOT READY
N1 and N2 are resolved. One new blocker: a PUT could add *tracker* without `push`. Should-fix items: the picker should disable *tracker*,
pushing an issue to a non-tracker source needs a message, and the base permissions for a tracker-only source were unclear.
Addressed in revision 6: E3.3 refuses *work* and *tracker* through PUT, R4 states the shared read base, E4.7 adds the tracker refusal,
and the UX row disables both.

## Goldfish 6 (verify): READY
B1 and S1-S3 from review 5 are resolved, and there are no new blockers. One nit (an issue push to a *work*-only source) is applied: E4.7 now refuses it for any source without *tracker*.

## S1 verify (goldfish): FAIL, then PASS
- First pass: B1 (single use of the state had no failing test), S1 (a second create silently replaced the app), S2 (no reminder after delete), S3 (an empty APP_SECRET got through), plus nits.
- Second pass: PASS. Every mutation of the state, 409, admin and secret checks turns the tests red.
- Two nits were applied by the main session: the spec wording on the conversion message, and the `exists` message now warns about an unused app on GitHub.
