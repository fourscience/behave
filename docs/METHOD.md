# PROJECT.md: A clean, evidence-based way of working with agents

Stack-agnostic. Portable Agent Skills (SKILL.md) for Claude Code and GitHub Copilot. For developers and non-developers (PO, PM, BA, UX, QA).

---

## 0. Summary

**What history says.** Over 50 years, the practices that held up have three things in common: small batches, fast feedback, and checks done by someone other than the author. Process brands transplanted whole failed: single-pass waterfall, CASE/MDA, copies of the "Spotify model", SAFe-style ceremony, change advisory boards, and velocity used as a metric. Their small kernels survived.

**What the agent frameworks share.** Pocock's skills, ponytail, superpowers, Google's Elephant-Goldfish Model (EGM), Spec Kit, Kiro, BMAD, HumanLayer's research-plan-implement, Ralph loops and StrongDM's "software factory" converge on eight ideas:
- think before coding
- keep state in files, not in chat
- give each unit of work a fresh context
- have someone other than the author check
- use tests as guardrails
- keep the units small
- put humans at the decision points
- prefer the smallest change

**What they repeat from history.** Spec-heavy tools repeat the waterfall and MDA failure (specs too big to read). Persona-heavy frameworks repeat RUP's role sprawl. Self-grading agents repeat self-certification. "Dark factories" repeat the bet of the 1980s software factories, which worked only in stable, reuse-heavy domains.

**What almost all of them miss:**
- what happens after release (did it work?)
- non-developer roles
- correlated blind spots when reviewers run on the same model
- the review bottleneck that agents create
- team understanding of the code (comprehension debt)
- right-sizing process to risk
- doc drift
- organizational adoption
- measuring whether the process itself works

**The clean approach.** An agent is a context boundary, not a persona. Five agents:
- **elephant** thinks with you
- **scout** researches
- **builder** builds one slice in a fresh context
- **goldfish** reviews with no memory of the author's reasoning
- **scribe** writes things down

Everything else is a small skill (31 skills). Five flows are tiered by risk, with `flow-lite` as the default. One shared chain of short artifacts and five human gates is the common way of working for every role. Each role enters it with different inputs and outputs.

**Adopt first:** `grill`, `slice-work`, `tdd-cycle`, `goldfish-review`, `debug-systematically`, `handoff`, then `flow-lite` and `flow-bug`. Add `flow-feature` and the role cards once those stick.

---

## 1. The agent frameworks, compared

| Framework | Core idea | Echoes (history) | Keep | Watch out |
|---|---|---|---|---|
| **Matt Pocock's skills** | Many small, sharp skills. User-invoked orchestrators call model-invoked skills (`grill-me`, `to-spec`, `to-tickets`, `tdd`, `handoff`, `retro`). Explicitly rejects frameworks that take control away from the developer. | XP, DDD ubiquitous language | Small composable skills, grilling, glossary + ADRs | Leaves verification discipline to the user |
| **ponytail** (DietrichGebert) | One core rule: the smallest change that fully solves the task, with intensity levels plus review, audit and debt-ledger skills. | YAGNI, Lean waste | The do-less ladder | Its benchmark (less code, faster, more tests on risky logic) is self-reported, on 39 tasks |
| **obra/superpowers** | Hard brainstorming gate, plans of 2-5 minute tasks, a fresh subagent per task, then spec and quality reviewers. | XP, stage gates | Fresh subagent per task, separate reviewers | Heavy for small changes |
| **Elephant-Goldfish Model** (Google, open source, Oct 2026) | An "elephant" with full context drafts the design. "Goldfish" reviewers with no conversation history check it (comprehension, adversarial critique, readiness, zoom-out). A human approves before code. Also has a lite track and a drift report. | Design reviews and RFCs, Fagan-style inspections, the V-model | The explain-back test, fresh-context review, drift checks | Design-first overhead (its own guide says don't use it for one-shot bug fixes). Same-model reviewers share blind spots. No published results. Design folders become a second codebase. |
| **Spec Kit, Kiro, BMAD** | Spec-first phases with many generated documents; BMAD adds persona agents. | Waterfall, RUP, model-driven development | Write intent down before coding | Böckeler (on martinfowler.com) saw a small bug become 4 user stories with 16 acceptance criteria, and would rather review code than all those markdown files. The process owns you. |
| **Explore-plan-code / HumanLayer research-plan-implement** | Research, then plan, then implement. Compact context on purpose and stay in the "smart zone". | Royce's "do it twice", rolling-wave planning, shift handover | Research subagents, intentional compaction | Long plans can become their own overhead |
| **Kent Beck's augmented coding** | TDD as the harness. Watch for agents cheating, such as deleting or disabling tests. | XP/TDD | Tests as guardrails, the no-test-deletion rule | Complexity cliff on big changes |
| **Ralph loop** (Huntley) | The same prompt in a loop with fresh context each time; state lives in git. | CI, kaizen | State outside the context, "signs" learned from failures | Only safe with objective checks |
| **StrongDM factory, Gas Town** | No human code review; holdout scenarios hidden from the coding agent; simulated dependencies. | 1980s Japanese software factories, "lights-out" manufacturing | Holdout examples the builder never sees | Self-reported by a tiny team, high token cost, comprehension debt, hard to square with regulated change control |

## 2. What they all have in common
1. **A no-code thinking phase** (grill, brainstorm, research, elephant).
2. **State lives in files** (specs, plans, handoffs, git), not in a long chat.
3. **Fresh context per unit of work** (builder per task, Ralph iterations, goldfish).
4. **Separation of author and checker** (goldfish, superpowers reviewers, holdout scenarios).
5. **Tests or other objective checks as guardrails.**
6. **Small units:** small skills, small tasks, small diffs.
7. **Humans at decision points**, not at every keystroke.
8. **Minimalism:** do less, say what was skipped.
9. **Periodic reconciliation:** drift reports, retros, "signs".

These are the same kernels that survived in the historical record: small batches, feedback, independent review, written decisions, kaizen.

## 3. History's verdict on the agent era

### Worked before, working again (keep)
- **Small batches + fast feedback.** DORA's research on continuous delivery and trunk-based development backs this, and every agent framework rediscovers it.
- **Independent review.** DORA found that peer review works and external approval boards don't. The agent version is goldfish review, not self-review.
- **Pairing each spec level with a test level** (the V-model) becomes acceptance examples, then tests, then goldfish verify.
- **Written decisions** (ADRs, design docs) become the files that agents and humans both read.
- **Kaizen** becomes retro skills, "signs" and skill edits.

### Failed before, failing again (avoid)
| Historical failure | Agent-era repeat | Countermeasure here |
|---|---|---|
| Waterfall / MDA: big up-front documents nobody reads, generated code | Giant specs, spec-to-code pipelines | One-page `write-spec`; goldfish **explain** test; `flow-lite` default |
| RUP's ~30 roles, persona frameworks | BMAD-style persona agents | Agents only as context boundaries (5) |
| CMMI certification theatre, self-certification | Agents grading their own work | Goldfish in a fresh context, never the author |
| CASE tools that owned the process | Frameworks that "take away control" | Skills the human invokes; no orchestrator owns the repo |
| Velocity as a target (Goodhart) | Lines of code, PR counts, token spend as targets | Measure outcomes (lead time, change failure rate, rework), never targets |
| Japanese software factories outside stable domains | "Dark factory" for everything | Lights-out only where checks are objective and the domain is stable |
| CABs approving changes they don't understand | Humans rubber-stamping agent PRs | Gate = a decision by someone who read the artifact and the goldfish report |

### What most frameworks miss (and what this toolkit adds)
1. **The outcome loop.** Almost everything stops at merge or at design approval. History (Lean Startup, DORA's outcome metrics) says the job ends when you know whether it worked. Here: `measure-outcome` and gate G5.
2. **Non-developer roles.** The frameworks are written for developers. Here: one shared artifact chain plus role cards for PO, PM, BA, UX, QA and dev.
3. **Correlated blind spots.** A fresh context removes conversational bias, but not the model's own weaknesses. N-version programming taught this in the 1980s: independently built versions still failed on the same inputs. Here: prefer a different model for the goldfish, and rank objective checks (tests that can fail, holdout examples) above more LLM reviewers.
4. **The review bottleneck.** Agents raise output, but human review capacity stays the same. Theory of Constraints and Little's Law predict piling WIP and slower flow, and DORA 2024-2025 saw instability rise with AI adoption. Here: slices sized to one session, a WIP limit on open agent PRs, and the goldfish report as the reviewer's first read.
5. **Comprehension debt.** Microsoft's code review research (Bacchelli and Bird) found that review's main value is understanding and knowledge transfer, not catching bugs. If humans stop reading code, the bus factor collapses. Here: gate G3 is a human who reads the diff, plus handoffs and glossary.
6. **Proportionality.** One heavy process for every change fails (Cynefin; EGM's own lite advice). Here: five flows tiered by risk.
7. **Doc drift.** Unmaintained models became a second codebase in the MDA era. Here: one-page artifacts and `check-drift`.
8. **Organizational adoption.** Imposed rollouts fail; expect a dip in performance before gains (the Satir J-curve). Here: a pilot rollout plan (section 8).
9. **Measuring the method itself.** In METR's randomized trial, experienced developers expected to be faster with AI but measured slower. Feelings are not data. Here: a baseline first, then A/B skills and track flow metrics.
10. **Traceability in regulated settings.** V-model traceability, done cheaply: brief, then examples, then tests, then goldfish report, then rollout plan form a natural audit trail, and DORA shows that peer review can serve as change control.
11. **Least privilege for agents.** Each agent has only the tools its job needs (the goldfish cannot edit; the scout cannot write).

## 4. The clean approach: 10 rules
1. **An agent is a context boundary, not a persona.** Create an agent only when you need a fresh context, different permissions, parallel work or a different cost tier. Everything else is a skill.
2. **Artifacts are the interface** between people, roles and agents: short markdown files in one folder per work item.
3. **Process cost follows risk.** Pick the lightest flow that is safe. `flow-lite` is the default.
4. **Think in the elephant, build in fresh builders, check with goldfish.**
5. **Verification is independent and as objective as possible.** In order of strength: tests that demonstrably fail when broken, then holdout examples, then a different-model goldfish, then a same-model goldfish. Self-checks do not count.
6. **Humans own five gates.** A gate is a decision by someone who read the artifact.
7. **Smallest change that fully solves the task;** say what was skipped.
8. **One vocabulary:** glossary + ADRs, used by every role and every agent.
9. **Close the loop:** outcome, retro, drift.
10. **Limit WIP and measure outcomes, never targets.**

### Architecture at a glance
```
Human (role) <-> ELEPHANT (main session, full context, runs skills, writes artifacts)
                   |-- SCOUT    (read-only research, returns facts)
                   |-- BUILDER  (fresh per slice, test-first)       -> code
                   |-- GOLDFISH (fresh, no author context, no edit) -> review/*.md
                   `-- SCRIBE   (handoff, status, drift; docs only)
Artifacts: work/<id>/ brief -> research -> examples + ux -> spec -> slices -> test-plan -> review -> rollout -> outcome -> retro
Gates:    G1 Bet -> G2 Ready -> G3 Merge -> G4 Release -> G5 Outcome
```

## 5. Common way of working for every role

Everyone uses the same artifact chain and the same five gates. Roles differ in what they bring and hand over. Full cards are in `roles/`.

| Role | Brings | Main skills | Hands over | Gates |
|---|---|---|---|---|
| **PO** | Problem, user, goal, appetite | frame-problem, grill, shape-pitch, prioritize, measure-outcome | brief.md, priorities.md | Owns G1, G5; signs G2 |
| **PM** (delivery) | Dates, dependencies, stakeholders | forecast, premortem, status-brief | forecast.md, status.md, comms | Keeps gates on time |
| **BA** | Rules, processes, regulations, vocabulary | model-domain, example-map, grill | examples.md, GLOSSARY.md | Signs G2 when rules involved |
| **UX** | Research, flows, designs, copy, a11y | synthesize-research, ux-states, spike | research.md, ux.md | Signs G2 when UI changes |
| **QA** | Risks, edge cases, past failures | example-map, test-charter, goldfish-review | test-plan.md, session notes, bug reports | Signs G2; advises G4 |
| **Dev** | System reality, cost, operability | place-code, write-adr, slice-work, tdd-cycle, debug-systematically, plan-rollout | spec, slices, code, rollout.md | Owns G3, G4; signs G2 |

Non-developers run skills in any Agent Skills-capable assistant (Claude, Copilot Chat). No IDE needed.

| Gate | Question | Owner | Evidence |
|---|---|---|---|
| G1 Bet | Is this worth the appetite? | PO | brief.md + goldfish critique |
| G2 Ready | Can a builder start without questions? | PO + dev + QA (+BA, UX) | spec, examples, ux + goldfish explain/critique/ready |
| G3 Merge | Does this change do what the spec says, safely? | Dev who read the diff | goldfish verify + tests |
| G4 Release | Is the rollout safe and reversible? | Informed peer approver | rollout.md + goldfish critique |
| G5 Outcome | Did it work? Keep, iterate or remove? | PO | outcome.md |

## 6. Catalog

### Skills (31 + 5 flows)
| Group | Skill | Purpose | Lineage |
|---|---|---|---|
| Discover | `grill` | Resolve every decision branch, one question at a time | Socratic method, Polya, Pocock |
| | `frame-problem` | User job + press release + success measure | JTBD, Amazon PR-FAQ |
| | `synthesize-research` | Raw research into traceable insights | Affinity mapping, Torres |
| | `shape-pitch` | Appetite, breadboard, rabbit holes, no-gos | Shape Up, spiral model |
| | `prioritize` | Rank by cost of delay; Now/Next/Later | Reinertsen, Kanban |
| | `premortem` | Assume failure, find causes, add tripwires | Klein |
| Specify | `model-domain` | Glossary and context boundaries | DDD, Event Storming |
| | `example-map` | Rules, examples, questions, Given/When/Then | Example Mapping, BDD, V-model |
| | `ux-states` | Every state of every screen, copy, a11y | IxD state inventories, WCAG |
| | `write-spec` | One-page spec | Lean PRD, design docs, EGM |
| | `write-adr` | Record a decision | Nygard |
| | `place-code` | Where code lives, what it exposes | Ousterhout, FCIS, Conway |
| | `name-things` | Names from the glossary | DDD, Clean Code |
| Plan | `map-stories` | Story map, walking skeleton | Patton |
| | `slice-work` | Vertical slices with examples and tiers | Tracer bullets, INVEST |
| | `forecast` | Monte Carlo ranges | Flyvbjerg, Little's Law |
| | `test-charter` | Risk-based test plan, exploratory charters | Hendrickson |
| Build | `do-less` | Smallest-change ladder | YAGNI, ponytail |
| | `tdd-cycle` | Red-green-refactor, no test cheating | Beck, XP |
| | `refactor-safely` | Always-green structural change | Fowler, Mikado, strangler |
| | `debug-systematically` | Reproduce, minimize, hypothesize, bisect | Zeller, Kepner-Tregoe |
| | `spike` | Timeboxed throwaway experiment | XP, Lean Startup |
| Verify | `goldfish-review` | Fresh-context review: explain, critique, ready, verify | EGM, peer review, holdouts, N-version |
| Release | `plan-rollout` | Risk, staged rollout, rollback, comms | DORA, progressive delivery |
| Learn | `measure-outcome` | Did it work? keep, iterate, remove | Lean Startup, DORA |
| | `postmortem` | Blameless contributing factors | Etsy, Google SRE, Cook |
| | `retro` | At most 3 concrete experiments | Kaizen, PDCA |
| | `check-drift` | Docs vs code | EGM drift report |
| Continuity | `handoff` | One-page context compaction | Horthy, shift handover |
| | `status-brief` | Status from artifacts | A3, Kanban |
| Meta | `write-skill` | Author and evaluate skills | agentskills.io, Pocock, superpowers |
| Flows | `flow-lite`, `flow-feature`, `flow-bug`, `flow-migrate`, `flow-risky-release` | User-invoked orchestrators | |

### Agents (5)
| Agent | Why it exists (the boundary) | Tools | Tier |
|---|---|---|---|
| elephant | Holds the work item's context; the main session | read, search, edit, execute, agent | strong |
| scout | Keeps research noise out of the elephant's context | read, search | fast |
| builder | Fresh context per slice; write access | read, search, edit, execute | mid |
| goldfish | Independence: no author context, no edit rights, ideally another model | read, search, execute | strong |
| scribe | Cheap tier for docs; docs-only permissions | read, search, edit (docs) | fast |

Write the agents once in `agents/` and run `python scripts/sync_agents.py` to generate `.claude/agents/*.md` and `.github/agents/*.agent.md`. Claude Code subagents cannot spawn subagents, so in Claude Code the elephant is the main session, configured through `CLAUDE.md`, which imports `AGENTS.md`. In Copilot it is a selectable custom agent. Copilot handoffs between agents work in VS Code only, so the flows describe the order in prose rather than relying on handoffs.

### Flows (5) and when to use them
| Flow | When | Gates |
|---|---|---|
| `flow-lite` (default) | Small, reversible, clear | G3 |
| `flow-feature` | New capability, UX change, cross-module | G1-G5 |
| `flow-bug` | Defects | G3 (+ postmortem actions) |
| `flow-migrate` | Refactors, swaps, schema changes | Approach, per-step G3, contract |
| `flow-risky-release` | Data, auth, money, public API, one-way doors | G4 staged + full release |

## 7. Repo layout and conventions
```
AGENTS.md            # < 100 lines: flow picker, agents, non-negotiables
CLAUDE.md            # imports AGENTS.md for Claude Code
PROJECT.md           # this file
GLOSSARY.md
docs/adr/
skills/<name>/SKILL.md   (+ references/, evals.md)
agents/<name>.md         # neutral source
.claude/agents/  .github/agents/   # generated by scripts/sync_agents.py
roles/               # one card per role + the RACI-style matrix
work/<id>-<slug>/    # artifacts per work item
scripts/sync_agents.py   # --skills also copies skills into .claude/skills and .github/skills
```
**Skill conventions:** one job per skill; verb-object kebab-case names that match the folder; the description says what it does, when to use it and when not; body under 150 lines with Lineage, Steps, Output, Done when, Guards against; flows are the only user-invoked orchestrators and they call model-invoked skills, never each other; no stack specifics; credit sources and never copy their text.

**Evaluate and iterate:** 10 trigger prompts + 10 near-misses per skill (at least 90% right); 3 real tasks judged by a goldfish; A/B with and without a skill on diff size, tests on risky logic, rework and time; retire skills unused for 60 days. Treat every benchmark, including the ones from these frameworks, as a hypothesis.

## 8. Rolling it out (change management)
1. **Baseline (week 0).** Measure lead time, change failure rate, recovery time, rework, reverted or abandoned agent PRs, and open PR age.
2. **Pilot (weeks 1-4), one team.** `grill`, `slice-work`, `tdd-cycle`, `goldfish-review`, `debug-systematically`, `handoff`, plus `flow-lite` and `flow-bug`. Expect a dip in the first weeks; say so up front.
3. **Early win.** Share one concrete case where a goldfish or a premortem caught something real.
4. **Widen (weeks 5-10).** Add `flow-feature`, the role cards, G1-G5 and `measure-outcome`. Bring in PO, BA, UX and QA through one real feature, not a training deck.
5. **Steady state.** Retro every two weeks, `check-drift` monthly, prune skills quarterly. Change at most 3 things per retro.

## 9. Evidence quality and caveats
- **Strong:** DORA research (large surveys, but correlational), METR's randomized trial (small sample; its 2026 update has wide confidence intervals), empirical code-review and debugging research.
- **Medium:** case studies (AWS TLA+, Prime Video, Segment) and creator retrospectives (Royce, Spotify, Jeffries).
- **Weak:** nearly every claim about agent workflows, including EGM (no published results), ponytail (self-benchmark), StrongDM (self-reported), and framework vendors.
- Not re-checked against primary sources: Knight and Leveson on N-version programming, the Fagan inspection lineage, and some older ledger items (Cusumano, Kotter reviews, pairing and typing studies). Verify these before citing them externally.
- Tool formats (Copilot custom agents, Claude Code subagents, skill folders) change quickly. Regenerate from the neutral sources.

## 10. Sources
- Matt Pocock, skills: https://github.com/mattpocock/skills/
- DietrichGebert, ponytail: https://github.com/dietrichgebert/ponytail
- obra, superpowers: https://github.com/obra/superpowers
- Google, Elephant-Goldfish Model: https://github.com/google/elephant-goldfish-model
- Digital Applied, EGM overview: https://www.digitalapplied.com/blog/google-elephant-goldfish-agent-design-review
- Birgitta Böckeler, spec-driven development tools: https://www.martinfowler.com/articles/exploring-gen-ai/sdd-3-tools.html
- Agent Skills specification: https://agentskills.io/specification
- GitHub, custom agents configuration: https://docs.github.com/en/copilot/reference/custom-agents-configuration
- Kent Beck, augmented coding: https://newsletter.kentbeck.com/p/augmented-coding-beyond-the-vibes
- Geoffrey Huntley, Ralph loop: https://github.com/ghuntley/how-to-ralph-wiggum
- StrongDM software factory (Stanford CodeX commentary): https://law.stanford.edu/2026/02/08/built-by-agents-tested-by-agents-trusted-by-whom/
- METR, 2025 study: https://metr.org/blog/2025-07-10-early-2025-ai-experienced-os-dev-study/ and 2026 update: https://metr.org/blog/2026-02-24-uplift-update/
- DORA 2019 report: https://dora.dev/research/2019/dora-report/2019-dora-accelerate-state-of-devops-report.pdf
- DORA 2025, AI-assisted software development: https://services.google.com/fh/files/misc/2025_state_of_ai_assisted_software_development.pdf
- DORA 2024 announcement: https://cloud.google.com/blog/products/devops-sre/announcing-the-2024-dora-report
- Bacchelli and Bird, modern code review: https://www.semanticscholar.org/paper/Expectations,-outcomes,-and-challenges-of-modern-Bacchelli-Bird/3ad467fe13ffa8ee705d62d8228a2c254a96f5bd
- AWS formal methods (CACM): https://cacm.acm.org/research/how-amazon-web-services-uses-formal-methods/
- Jeremiah Lee, "Spotify's Failed #SquadGoals": https://www.jeremiahlee.com/posts/failed-squad-goals/
- Royce 1970, reread: https://www.projectmanagement.com/blog-post/80348/the-waterfall-misconception--what-dr--royce-really-said-in-1970
- Eveleens and Verhoef, CHAOS figures: https://research.vu.nl/en/publications/the-rise-and-fall-of-the-chaos-report-figures/
- TDD meta-analysis (Rafique and Mišić): https://www.researchgate.net/publication/260649027_The_Effects_of_Test-Driven_Development_on_External_Quality_and_Productivity_A_Meta-Analysis
