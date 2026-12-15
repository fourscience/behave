// The way of working, as data: roles, lifecycle phases, stages, gates and the
// built-in flows from toolkit/skills/flow-*. Projects can override flows in
// the library; these are the defaults.

// Roles are per project data (project_roles). A new project starts from the
// preset below; admins rename, add and remove roles. Flows name roles by key.
export type Role = string;
export const ROLE_COLORS = ['amber', 'lime', 'teal', 'fuchsia', 'violet', 'sky', 'rose', 'orange', 'emerald', 'indigo', 'stone'] as const;
export type RoleColor = (typeof ROLE_COLORS)[number];
export type RoleDef = { key: string; label: string; name: string; description: string; color: RoleColor };
export const ROLE_KEY = /^[a-z][a-z0-9-]{0,23}$/;

/** The suggested starting set: the roles the built-in flows sign with. */
export const ROLE_PRESET: RoleDef[] = [
  { key: 'po', label: 'PO', name: 'Product Owner', description: 'Owns the why and the bet. Signs G1 Bet, G2 Ready and G5 Outcome.', color: 'amber' },
  { key: 'pm', label: 'PM', name: 'Project / delivery manager', description: 'Keeps the flow moving: forecasts, status, risks and dependencies.', color: 'lime' },
  { key: 'ba', label: 'BA', name: 'Business Analyst', description: 'Turns the problem into rules, examples and a spec.', color: 'teal' },
  { key: 'ux', label: 'UX', name: 'UX designer', description: 'Owns the flows and every state a user can see.', color: 'fuchsia' },
  { key: 'qa', label: 'QA', name: 'QA', description: 'Plans risk-based testing and co-signs G2 Ready.', color: 'violet' },
  { key: 'dev', label: 'Dev', name: 'Developer', description: 'Builds and reviews; signs G3 Merge and G4 Release as a peer.', color: 'sky' },
];

/** Extra roles teams often add. Offered next to the preset; nothing signs with them until a flow says so. */
export const ROLE_SUGGESTIONS: RoleDef[] = [
  { key: 'lead', label: 'Lead', name: 'Tech lead', description: 'Owns architecture decisions and ADRs; a natural approver for risky changes.', color: 'indigo' },
  { key: 'sec', label: 'Sec', name: 'Security', description: 'Reviews auth, data and public API changes before release.', color: 'rose' },
  { key: 'ops', label: 'Ops', name: 'Operations / SRE', description: 'Owns rollout, monitoring and rollback.', color: 'orange' },
  { key: 'data', label: 'Data', name: 'Data / analytics', description: 'Defines and checks success measures and outcome data.', color: 'emerald' },
  { key: 'legal', label: 'Legal', name: 'Compliance / legal', description: 'Signs off on regulated or contractual changes.', color: 'stone' },
  { key: 'stake', label: 'Stakeholder', name: 'Stakeholder', description: 'Gives input and feedback; usually comments rather than signs.', color: 'stone' },
];

export const AGENTS = ['elephant', 'scout', 'builder', 'goldfish', 'scribe'] as const;
export type AgentName = (typeof AGENTS)[number];

// Sunrise -> Morning -> Noon -> Sunset -> Midnight: a work item's whole life, from idea to learning, at every level.
// Noon is a loop: build, verify, and iterate back to build until a human accepts it.
export const PHASES = [
  { key: 'sunrise', label: 'Sunrise', blurb: 'Discover and shape: is it worth doing?', stages: ['discover', 'shape'] },
  { key: 'morning', label: 'Morning', blurb: 'Specify and plan: what exactly, in which slices?', stages: ['specify', 'plan'] },
  { key: 'noon', label: 'Noon', blurb: 'Build, verify, iterate until it holds.', stages: ['build', 'verify'] },
  { key: 'sunset', label: 'Sunset', blurb: 'Release safely and measure the outcome.', stages: ['release', 'learn'] },
  { key: 'midnight', label: 'Midnight', blurb: 'Reflect: retro, drift, improve the system.', stages: ['done'] },
] as const;

// Hierarchy, top-down: a horizon is the why; sparks are the smallest to-dos.
// Bottom-up, every piece of work can say which horizon it serves.
export const LEVELS = [
// Every level but a spark lives its own sunrise to midnight; only the scope and the grain differ.
// plan: the doc that lists the children; "Create <children>" turns it into items one level down.
  { key: 'horizon', label: 'Horizon', blurb: 'Why: a demand or outcome worth pursuing. Its sunrise to midnight spans quarters: bet, map arcs, deliver, measure.', flow: true, defaultFlow: 'flow-horizon', plan: 'arcs.md' },
  { key: 'arc', label: 'Arc', blurb: 'A body of work toward a horizon. Its sunrise to midnight spans weeks: pitch, plan rays, deliver, measure.', flow: true, defaultFlow: 'flow-arc', plan: 'rays.md' },
  { key: 'ray', label: 'Ray', blurb: 'One shippable change toward an arc or horizon. Its sunrise to midnight spans days.', flow: true, defaultFlow: 'flow-lite', plan: 'slices.md' },
  { key: 'slice', label: 'Slice', blurb: 'A thin end-to-end piece of a ray; one fresh builder session. Its sunrise to midnight spans hours.', flow: true, defaultFlow: 'flow-lite', plan: '' },
  { key: 'spark', label: 'Spark', blurb: 'A small to-do inside a slice or ray. A checkbox, no flow.', flow: false, defaultFlow: 'none', plan: '' },
] as const;
export type Level = (typeof LEVELS)[number]['key'];
export const LEVEL_KEYS = LEVELS.map((l) => l.key) as Level[];
export const levelIndex = (l: string) => LEVEL_KEYS.indexOf(l as Level);
export const hasFlow = (l: string) => LEVELS.find((x) => x.key === l)?.flow ?? true;
/** The level a new child gets by default. */
export const childLevel = (parent: string): Level => ({ horizon: 'arc', arc: 'ray', ray: 'slice', slice: 'spark', spark: 'spark' } as Record<string, Level>)[parent] ?? 'ray';
export const NO_FLOW: FlowDef = { key: 'none', name: 'No flow (roll up)', tier: 'lite', when: 'Moves with its children: as far along as the least advanced one. Sparks always roll up.', steps: [] };
export const levelDef = (l: string) => LEVELS.find((x) => x.key === l) ?? LEVELS[2];

export const STAGES = ['discover', 'shape', 'specify', 'plan', 'build', 'verify', 'release', 'learn', 'done'] as const;
export type Stage = (typeof STAGES)[number];

export const GATES: Record<string, { label: string; question: string }> = {
  G1: { label: 'G1 Bet', question: 'Is this worth the appetite?' },
  G2: { label: 'G2 Ready', question: 'Can a builder start without questions?' },
  G3: { label: 'G3 Merge', question: 'Does this change do what the spec says, safely?' },
  G4: { label: 'G4 Release', question: 'Is the rollout safe and reversible?' },
  G5: { label: 'G5 Outcome', question: 'Did it work? Keep, iterate or remove?' },
  approach: { label: 'Approach', question: 'Is the migration approach (ADR) sound and reversible?' },
  contract: { label: 'Contract', question: 'Has the new path run long enough to delete the old one? (one-way door)' },
  actions: { label: 'Actions accepted', question: 'Do the postmortem actions have owners?' },
  'full-release': { label: 'Full release', question: 'Did every stage hold its thresholds?' },
  decide: { label: 'Decide', question: 'Build, drop or reshape?' },
  accept: { label: 'Accepted', question: 'Does what was delivered underneath add up to what this promised?' },
};

export type StepKind = 'doc' | 'skill' | 'review' | 'gate' | 'build';
export type ReviewMode = 'explain' | 'critique' | 'ready' | 'verify';

export type FlowStep = {
  id: string;
  stage: Stage;
  title: string;
  kind: StepKind;
  owners: Role[];
  skill?: string;
  agent?: AgentName;
  artifact?: string;          // output path; relative = work item folder, leading "/" = project level
  modes?: ReviewMode[];       // review steps
  reviews?: string[];         // artifacts a review step looks at
  gate?: {
    key: string;
    signers: Role[];          // every one of these roles must approve
    optionalSigners?: Role[]; // may sign; counted if present
    evidence: string[];       // artifacts the signer must have read
    review?: string;          // step id of the goldfish review that must have run
    peer?: boolean;           // signer must not be the last editor of the evidence
  };
  optional?: boolean;
  hint?: string;
};

export type FlowDef = {
  key: string;
  name: string;
  tier: 'lite' | 'standard' | 'risky';
  when: string;
  steps: FlowStep[];
};

const verifyStep = (reviews: string[] = ['ticket.md']): FlowStep => ({
  id: 'verify', stage: 'verify', title: 'Goldfish verify', kind: 'review', owners: ['dev', 'qa'],
  skill: 'goldfish-review', agent: 'goldfish', modes: ['verify'], reviews, artifact: 'review/verify.md',
  hint: 'Fresh context: sees the ticket/spec, the diff and tests only. Link the PR so the diff is included.',
});
const g3 = (): FlowStep => ({
  id: 'g3', stage: 'verify', title: 'G3 Merge', kind: 'gate', owners: ['dev'],
  gate: { key: 'G3', signers: ['dev'], evidence: ['review/verify.md'], review: 'verify' },
  hint: 'A dev who read the diff and the goldfish report decides. Reject sends it back to build for another iteration.',
});

export const BUILTIN_FLOWS: FlowDef[] = [
  {
    key: 'flow-horizon',
    name: 'Horizon',
    tier: 'standard',
    when: 'A demand or outcome spanning many arcs: sunrise to midnight at strategy scale.',
    steps: [
      { id: 'frame', stage: 'discover', title: 'Frame the demand', kind: 'skill', owners: ['po'], skill: 'frame-problem', agent: 'elephant', artifact: 'horizon.md', hint: 'Attach the source pages (Confluence, research) under Links so agents read them.' },
      { id: 'research', stage: 'discover', title: 'Synthesize research', kind: 'skill', owners: ['ux', 'ba'], skill: 'synthesize-research', agent: 'elephant', artifact: 'research.md', optional: true },
      { id: 'premortem', stage: 'shape', title: 'Premortem', kind: 'skill', owners: ['po', 'pm', 'dev'], skill: 'premortem', agent: 'elephant', artifact: 'premortem.md', optional: true },
      { id: 'review-horizon', stage: 'shape', title: 'Goldfish explain + critique the horizon', kind: 'review', owners: ['po', 'pm'], skill: 'goldfish-review', agent: 'goldfish', modes: ['explain', 'critique'], reviews: ['horizon.md', 'premortem.md'], artifact: 'review/horizon.md' },
      { id: 'g1', stage: 'shape', title: 'G1 Bet', kind: 'gate', owners: ['po'], gate: { key: 'G1', signers: ['po'], optionalSigners: ['pm', 'dev'], evidence: ['horizon.md', 'review/horizon.md'], review: 'review-horizon' } },
      { id: 'map', stage: 'specify', title: 'Story map across the whole horizon', kind: 'skill', owners: ['po', 'ba', 'ux'], skill: 'map-stories', agent: 'elephant', artifact: 'story-map.md' },
      { id: 'arcs', stage: 'plan', title: 'Split into arcs', kind: 'skill', owners: ['po', 'pm', 'dev'], skill: 'slice-work', agent: 'elephant', artifact: 'arcs.md', hint: 'One "## Arc title" per arc. Then "Create arcs" makes one arc item each.' },
      { id: 'forecast', stage: 'plan', title: 'Forecast ranges', kind: 'skill', owners: ['pm'], skill: 'forecast', agent: 'elephant', artifact: 'forecast.md', optional: true },
      { id: 'g2', stage: 'plan', title: 'G2 Ready', kind: 'gate', owners: ['po', 'pm'], gate: { key: 'G2', signers: ['po'], optionalSigners: ['pm', 'dev', 'ba'], evidence: ['story-map.md', 'arcs.md'] }, hint: 'Ready to commit teams: the map and the arcs make sense together.' },
      { id: 'build', stage: 'build', title: 'Deliver the arcs', kind: 'build', owners: ['pm'], hint: 'Done when every arc under it is done.' },
      { id: 'verify', stage: 'verify', title: 'Goldfish verify against the horizon', kind: 'review', owners: ['po', 'qa'], skill: 'goldfish-review', agent: 'goldfish', modes: ['verify'], reviews: ['horizon.md', 'story-map.md'], artifact: 'review/verify.md' },
      { id: 'accept', stage: 'verify', title: 'Accepted', kind: 'gate', owners: ['po'], gate: { key: 'accept', signers: ['po'], optionalSigners: ['pm'], evidence: ['review/verify.md'], review: 'verify' }, hint: 'Reject sends it back to build with the reason: more arcs, or fix the ones done.' },
      { id: 'release', stage: 'release', title: 'Launch and communicate', kind: 'doc', owners: ['po', 'pm'], artifact: 'launch.md', optional: true },
      { id: 'outcome', stage: 'learn', title: 'Measure the outcome', kind: 'skill', owners: ['po'], skill: 'measure-outcome', agent: 'elephant', artifact: 'outcome.md' },
      { id: 'g5', stage: 'learn', title: 'G5 Outcome', kind: 'gate', owners: ['po'], gate: { key: 'G5', signers: ['po'], optionalSigners: ['pm'], evidence: ['outcome.md'] } },
      { id: 'retro', stage: 'done', title: 'Retro across the horizon', kind: 'skill', owners: ['po', 'pm', 'dev'], skill: 'retro', agent: 'scribe', artifact: 'retro.md', optional: true },
    ],
  },
  {
    key: 'flow-arc',
    name: 'Arc',
    tier: 'standard',
    when: 'A body of work toward a horizon, delivered as several rays.',
    steps: [
      { id: 'shape', stage: 'shape', title: 'Shape the arc (appetite, no-gos)', kind: 'skill', owners: ['po', 'dev'], skill: 'shape-pitch', agent: 'elephant', artifact: 'arc.md' },
      { id: 'review-arc', stage: 'shape', title: 'Goldfish critique the arc', kind: 'review', owners: ['po', 'qa'], skill: 'goldfish-review', agent: 'goldfish', modes: ['explain', 'critique'], reviews: ['arc.md'], artifact: 'review/arc.md' },
      { id: 'g1', stage: 'shape', title: 'G1 Bet', kind: 'gate', owners: ['po'], gate: { key: 'G1', signers: ['po'], optionalSigners: ['pm', 'dev'], evidence: ['arc.md', 'review/arc.md'], review: 'review-arc' } },
      { id: 'map', stage: 'specify', title: 'Story map', kind: 'skill', owners: ['ba', 'ux'], skill: 'map-stories', agent: 'elephant', artifact: 'story-map.md', optional: true },
      { id: 'rays', stage: 'plan', title: 'Plan the rays', kind: 'skill', owners: ['po', 'dev', 'ba'], skill: 'slice-work', agent: 'elephant', artifact: 'rays.md', hint: 'One "## Ray title" per shippable change. Then "Create rays".' },
      { id: 'g2', stage: 'plan', title: 'G2 Ready', kind: 'gate', owners: ['po', 'dev'], gate: { key: 'G2', signers: ['po', 'dev'], optionalSigners: ['qa', 'ba'], evidence: ['arc.md', 'rays.md'] } },
      { id: 'build', stage: 'build', title: 'Deliver the rays', kind: 'build', owners: ['dev'], hint: 'Done when every ray under it is done.' },
      { id: 'verify', stage: 'verify', title: 'Goldfish verify against the arc', kind: 'review', owners: ['qa', 'po'], skill: 'goldfish-review', agent: 'goldfish', modes: ['verify'], reviews: ['arc.md', 'rays.md'], artifact: 'review/verify.md' },
      { id: 'accept', stage: 'verify', title: 'Accepted', kind: 'gate', owners: ['po'], gate: { key: 'accept', signers: ['po'], optionalSigners: ['dev', 'qa'], evidence: ['review/verify.md'], review: 'verify' } },
      { id: 'rollout', stage: 'release', title: 'Plan the rollout', kind: 'skill', owners: ['dev'], skill: 'plan-rollout', agent: 'elephant', artifact: 'rollout.md', optional: true },
      { id: 'outcome', stage: 'learn', title: 'Measure the outcome', kind: 'skill', owners: ['po'], skill: 'measure-outcome', agent: 'elephant', artifact: 'outcome.md' },
      { id: 'g5', stage: 'learn', title: 'G5 Outcome', kind: 'gate', owners: ['po'], gate: { key: 'G5', signers: ['po'], evidence: ['outcome.md'] } },
      { id: 'retro', stage: 'done', title: 'Retro', kind: 'skill', owners: ['po', 'dev'], skill: 'retro', agent: 'scribe', artifact: 'retro.md', optional: true },
    ],
  },
  {
    key: 'flow-lite',
    name: 'Lite',
    tier: 'lite',
    when: 'Small, reversible, already clear. The default. A whole sunrise to midnight in hours.',
    steps: [
      { id: 'why', stage: 'discover', title: 'Why this (one line)', kind: 'doc', owners: ['dev', 'po'], artifact: 'ticket.md', hint: 'Sunrise, small: one line under "## Why" in ticket.md. A slice starts with its parent filled in.' },
      { id: 'ticket', stage: 'plan', title: 'Ticket with an acceptance example', kind: 'doc', owners: ['dev', 'po', 'qa'], artifact: 'ticket.md', skill: 'example-map', agent: 'elephant', hint: 'At least one Given/When/Then example.' },
      { id: 'build', stage: 'build', title: 'Build (do-less + tdd-cycle)', kind: 'build', owners: ['dev'], skill: 'tdd-cycle', agent: 'builder', artifact: 'build.md', hint: 'Dispatch to a harness (Claude Code, Copilot, Codex) in a fresh context.' },
      verifyStep(['ticket.md']),
      g3(),
      { id: 'check', stage: 'learn', title: 'Check it in use (one line)', kind: 'doc', owners: ['dev', 'qa'], artifact: 'ticket.md', hint: 'Sunset, small: after merge, look at it running and write one line under "## Checked in use".' },
      { id: 'retro', stage: 'done', title: 'Retro in 3 lines', kind: 'skill', owners: ['dev'], skill: 'retro', agent: 'scribe', artifact: 'retro.md', optional: true },
    ],
  },
  {
    key: 'flow-feature',
    name: 'Feature',
    tier: 'standard',
    when: 'New capability, UX change, cross-module work.',
    steps: [
      { id: 'frame', stage: 'discover', title: 'Frame the problem', kind: 'skill', owners: ['po'], skill: 'frame-problem', agent: 'elephant', artifact: 'brief.md' },
      { id: 'research', stage: 'discover', title: 'Synthesize research', kind: 'skill', owners: ['ux'], skill: 'synthesize-research', agent: 'elephant', artifact: 'research.md', optional: true },
      { id: 'grill', stage: 'discover', title: 'Grill until no open branches', kind: 'skill', owners: ['po', 'dev', 'ux'], skill: 'grill', agent: 'elephant', artifact: 'brief.md', hint: 'Best run in the thread: one question at a time.' },
      { id: 'shape', stage: 'shape', title: 'Shape the pitch (appetite, no-gos)', kind: 'skill', owners: ['po', 'ux', 'dev'], skill: 'shape-pitch', agent: 'elephant', artifact: 'brief.md' },
      { id: 'premortem', stage: 'shape', title: 'Premortem', kind: 'skill', owners: ['po', 'dev', 'pm'], skill: 'premortem', agent: 'elephant', artifact: 'premortem.md' },
      { id: 'spike', stage: 'shape', title: 'Spike an unknown', kind: 'skill', owners: ['dev'], skill: 'spike', agent: 'builder', artifact: 'spike.md', optional: true },
      { id: 'review-brief', stage: 'shape', title: 'Goldfish explain + critique the brief', kind: 'review', owners: ['qa', 'po'], skill: 'goldfish-review', agent: 'goldfish', modes: ['explain', 'critique'], reviews: ['brief.md', 'premortem.md'], artifact: 'review/brief.md' },
      { id: 'g1', stage: 'shape', title: 'G1 Bet', kind: 'gate', owners: ['po'], gate: { key: 'G1', signers: ['po'], optionalSigners: ['pm', 'ux', 'dev'], evidence: ['brief.md', 'review/brief.md'], review: 'review-brief' } },
      { id: 'model-domain', stage: 'specify', title: 'Model the domain (glossary)', kind: 'skill', owners: ['ba'], skill: 'model-domain', agent: 'elephant', artifact: '/GLOSSARY.md', optional: true },
      { id: 'examples', stage: 'specify', title: 'Example map', kind: 'skill', owners: ['ba', 'qa'], skill: 'example-map', agent: 'elephant', artifact: 'examples.md' },
      { id: 'ux-states', stage: 'specify', title: 'UX states', kind: 'skill', owners: ['ux'], skill: 'ux-states', agent: 'elephant', artifact: 'ux.md', optional: true },
      { id: 'adr', stage: 'specify', title: 'Record decisions (ADR)', kind: 'skill', owners: ['dev'], skill: 'write-adr', agent: 'elephant', artifact: '/docs/adr/{adr}.md', optional: true },
      { id: 'spec', stage: 'specify', title: 'One-page spec', kind: 'skill', owners: ['dev'], skill: 'write-spec', agent: 'elephant', artifact: 'spec.md' },
      { id: 'review-spec', stage: 'specify', title: 'Goldfish explain + critique + ready', kind: 'review', owners: ['qa'], skill: 'goldfish-review', agent: 'goldfish', modes: ['explain', 'critique', 'ready'], reviews: ['spec.md', 'examples.md', 'ux.md'], artifact: 'review/spec.md' },
      { id: 'g2', stage: 'specify', title: 'G2 Ready', kind: 'gate', owners: ['po', 'dev', 'qa'], gate: { key: 'G2', signers: ['po', 'dev', 'qa'], optionalSigners: ['ba', 'ux'], evidence: ['spec.md', 'examples.md', 'review/spec.md'], review: 'review-spec' }, hint: 'Nobody signs what they did not read.' },
      { id: 'slices', stage: 'plan', title: 'Slice the work', kind: 'skill', owners: ['dev'], skill: 'slice-work', agent: 'elephant', artifact: 'slices.md', hint: 'Then "Create slice items" to get one lite work item per slice.' },
      { id: 'forecast', stage: 'plan', title: 'Forecast ranges', kind: 'skill', owners: ['pm'], skill: 'forecast', agent: 'elephant', artifact: 'forecast.md', optional: true },
      { id: 'test-plan', stage: 'plan', title: 'Test charter', kind: 'skill', owners: ['qa'], skill: 'test-charter', agent: 'elephant', artifact: 'test-plan.md' },
      { id: 'build', stage: 'build', title: 'Build slices (fresh builder each)', kind: 'build', owners: ['dev'], skill: 'tdd-cycle', agent: 'builder', hint: 'Each slice is its own lite work item: builder -> goldfish verify -> G3.' },
      { id: 'verify-whole', stage: 'verify', title: 'Goldfish verify the whole against the spec', kind: 'review', owners: ['qa', 'dev'], skill: 'goldfish-review', agent: 'goldfish', modes: ['verify'], reviews: ['spec.md', 'examples.md', 'ux.md'], artifact: 'review/verify.md', hint: 'All slices together: do the examples hold end to end?' },
      { id: 'qa-session', stage: 'verify', title: 'Exploratory test session', kind: 'doc', owners: ['qa'], artifact: 'qa-session.md', hint: 'Run the charters from test-plan.md. Found something? Iterate: back to build with the reason.' },
      { id: 'rollout', stage: 'release', title: 'Plan the rollout', kind: 'skill', owners: ['dev'], skill: 'plan-rollout', agent: 'elephant', artifact: 'rollout.md' },
      { id: 'review-rollout', stage: 'release', title: 'Goldfish critique the rollout', kind: 'review', owners: ['qa'], skill: 'goldfish-review', agent: 'goldfish', modes: ['critique'], reviews: ['rollout.md'], artifact: 'review/rollout.md', optional: true },
      { id: 'g4', stage: 'release', title: 'G4 Release', kind: 'gate', owners: ['dev'], gate: { key: 'G4', signers: ['dev'], optionalSigners: ['qa'], evidence: ['rollout.md'], peer: true }, hint: 'An informed peer approver - not the author of the rollout plan.' },
      { id: 'outcome', stage: 'learn', title: 'Measure the outcome', kind: 'skill', owners: ['po'], skill: 'measure-outcome', agent: 'elephant', artifact: 'outcome.md' },
      { id: 'g5', stage: 'learn', title: 'G5 Outcome', kind: 'gate', owners: ['po'], gate: { key: 'G5', signers: ['po'], optionalSigners: ['pm', 'ux'], evidence: ['outcome.md'] } },
      { id: 'retro', stage: 'done', title: 'Retro (max 3 experiments)', kind: 'skill', owners: ['po', 'pm', 'ba', 'ux', 'qa', 'dev'], skill: 'retro', agent: 'scribe', artifact: 'retro.md' },
      { id: 'drift', stage: 'done', title: 'Check drift', kind: 'skill', owners: ['dev'], skill: 'check-drift', agent: 'scribe', artifact: 'drift.md', optional: true },
    ],
  },
  {
    key: 'flow-bug',
    name: 'Bug',
    tier: 'standard',
    when: 'Something is broken.',
    steps: [
      { id: 'report', stage: 'discover', title: 'Bug report', kind: 'doc', owners: ['qa', 'po', 'dev'], artifact: 'report.md', hint: 'What happened, what was expected, where, how often.' },
      { id: 'debug', stage: 'build', title: 'Debug systematically (red loop first)', kind: 'build', owners: ['dev'], skill: 'debug-systematically', agent: 'builder', artifact: 'debug-log.md' },
      { id: 'fix', stage: 'build', title: 'Fix + regression test', kind: 'build', owners: ['dev'], skill: 'tdd-cycle', agent: 'builder', artifact: 'build.md' },
      verifyStep(['report.md', 'debug-log.md']),
      g3(),
      { id: 'postmortem', stage: 'learn', title: 'Blameless postmortem (if severe)', kind: 'skill', owners: ['dev', 'qa'], skill: 'postmortem', agent: 'elephant', artifact: 'postmortem.md', optional: true },
      { id: 'actions', stage: 'learn', title: 'Actions accepted', kind: 'gate', owners: ['dev'], optional: true, gate: { key: 'actions', signers: ['dev'], evidence: ['postmortem.md'] } },
      { id: 'charter', stage: 'done', title: 'Add a test charter if this area keeps breaking', kind: 'skill', owners: ['qa'], skill: 'test-charter', agent: 'elephant', artifact: 'test-plan.md', optional: true },
    ],
  },
  {
    key: 'flow-migrate',
    name: 'Migrate / refactor',
    tier: 'standard',
    when: 'Refactor, framework swap, schema change.',
    steps: [
      { id: 'premortem', stage: 'shape', title: 'Premortem', kind: 'skill', owners: ['dev'], skill: 'premortem', agent: 'elephant', artifact: 'premortem.md' },
      { id: 'adr', stage: 'shape', title: 'ADR: why, strategy, rollback', kind: 'skill', owners: ['dev'], skill: 'write-adr', agent: 'elephant', artifact: '/docs/adr/{adr}.md' },
      { id: 'approach', stage: 'shape', title: 'Approach approved', kind: 'gate', owners: ['dev'], gate: { key: 'approach', signers: ['dev'], evidence: ['premortem.md'] } },
      { id: 'rollout', stage: 'plan', title: 'Rollout per step (expand / migrate / contract)', kind: 'skill', owners: ['dev'], skill: 'plan-rollout', agent: 'elephant', artifact: 'rollout.md' },
      { id: 'mikado', stage: 'build', title: 'Refactor safely (Mikado, always green)', kind: 'build', owners: ['dev'], skill: 'refactor-safely', agent: 'builder', artifact: 'mikado.md' },
      verifyStep(['mikado.md', 'rollout.md']),
      g3(),
      { id: 'contract', stage: 'learn', title: 'Contract: delete the old path', kind: 'gate', owners: ['dev'], gate: { key: 'contract', signers: ['dev'], evidence: ['rollout.md'], peer: true } },
      { id: 'handoff', stage: 'done', title: 'Handoff', kind: 'skill', owners: ['dev'], skill: 'handoff', agent: 'scribe', artifact: 'handoff.md', optional: true },
      { id: 'drift', stage: 'done', title: 'Check drift', kind: 'skill', owners: ['dev'], skill: 'check-drift', agent: 'scribe', artifact: 'drift.md' },
    ],
  },
  {
    key: 'flow-risky-release',
    name: 'Risky release',
    tier: 'risky',
    when: 'Data, auth, money, public API, one-way doors.',
    steps: [
      { id: 'rollout', stage: 'release', title: 'Plan the rollout (thresholds, rollback)', kind: 'skill', owners: ['dev'], skill: 'plan-rollout', agent: 'elephant', artifact: 'rollout.md' },
      { id: 'premortem', stage: 'release', title: 'Premortem the release', kind: 'skill', owners: ['dev', 'qa'], skill: 'premortem', agent: 'elephant', artifact: 'premortem.md' },
      { id: 'review-rollout', stage: 'release', title: 'Goldfish critique', kind: 'review', owners: ['qa'], skill: 'goldfish-review', agent: 'goldfish', modes: ['critique'], reviews: ['rollout.md', 'premortem.md'], artifact: 'review/rollout.md' },
      { id: 'g4', stage: 'release', title: 'G4 Release', kind: 'gate', owners: ['dev'], gate: { key: 'G4', signers: ['dev'], optionalSigners: ['qa'], evidence: ['rollout.md', 'review/rollout.md'], review: 'review-rollout', peer: true } },
      { id: 'stages', stage: 'release', title: 'Dark launch -> 1% -> 10% -> 50% -> 100%', kind: 'doc', owners: ['dev', 'qa'], artifact: 'release-log.md', hint: 'Record each stage, its signals and QA sessions.' },
      { id: 'full-release', stage: 'learn', title: 'Full release, remove the flag', kind: 'gate', owners: ['dev'], gate: { key: 'full-release', signers: ['dev'], evidence: ['release-log.md'] } },
      { id: 'outcome', stage: 'learn', title: 'Schedule measure-outcome', kind: 'skill', owners: ['po'], skill: 'measure-outcome', agent: 'elephant', artifact: 'outcome.md' },
    ],
  },
  {
    key: 'flow-spike',
    name: 'Spike',
    tier: 'lite',
    when: 'An unknown blocks the work.',
    steps: [
      { id: 'spike', stage: 'discover', title: 'Timeboxed spike', kind: 'skill', owners: ['dev'], skill: 'spike', agent: 'builder', artifact: 'spike.md' },
      { id: 'decide', stage: 'shape', title: 'Build / drop / reshape', kind: 'gate', owners: ['po', 'dev'], gate: { key: 'decide', signers: ['po'], optionalSigners: ['dev'], evidence: ['spike.md'] } },
    ],
  },
];

// Default output path when a skill is run outside a flow step.
export const SKILL_ARTIFACT: Record<string, string> = {
  grill: 'brief.md', 'frame-problem': 'brief.md', 'shape-pitch': 'brief.md', 'synthesize-research': 'research.md',
  prioritize: 'priorities.md', premortem: 'premortem.md', 'model-domain': '/GLOSSARY.md', 'example-map': 'examples.md',
  'ux-states': 'ux.md', 'write-spec': 'spec.md', 'write-adr': '/docs/adr/{adr}.md', 'place-code': 'placement.md',
  'name-things': 'names.md', 'map-stories': 'story-map.md', 'slice-work': 'slices.md', forecast: 'forecast.md',
  'test-charter': 'test-plan.md', 'do-less': 'build.md', 'tdd-cycle': 'build.md', 'refactor-safely': 'mikado.md',
  'debug-systematically': 'debug-log.md', spike: 'spike.md', 'goldfish-review': 'review/review.md',
  'plan-rollout': 'rollout.md', 'measure-outcome': 'outcome.md', postmortem: 'postmortem.md', retro: 'retro.md',
  'check-drift': 'drift.md', handoff: 'handoff.md', 'status-brief': 'status.md', 'write-skill': 'skill-draft.md',
};

export function stageOfSteps(flow: FlowDef, statuses: Map<string, string>): Stage {
  for (const step of flow.steps) {
    if (step.optional) continue;
    const s = statuses.get(step.id) ?? 'todo';
    if (s !== 'done' && s !== 'skipped') return step.stage;
  }
  return 'done';
}
