/** A role key. Each project defines its own roles; the built-in flows sign with the preset keys. */
export type Role = string;
export type RoleColor = 'amber' | 'lime' | 'teal' | 'fuchsia' | 'violet' | 'sky' | 'rose' | 'orange' | 'emerald' | 'indigo' | 'stone';
export type RoleRules = { signs: string[]; maySign: string[]; ownsStages: string[]; produces: { path: string; stage: string; title?: string; optional?: boolean }[]; flows: string[]; context?: { path: string; title?: string; include?: 'always' | 'index' }[] };
/** A context doc (context/…): defines the project; everyone and every agent reads it, only its editor roles change it. */
export type ContextDoc = { path: string; title: string; purpose: string; include: 'always' | 'index'; editors: string[]; keepers: string[]; list_editors: string[]; artifact: { id: string; version: number; size: number } | null; can_edit: boolean };
/** One definition per role: key, label, name, color, description, the role card (markdown) and its flow rules. */
export type RoleDef = { key: string; label: string; name: string; description?: string; color: RoleColor; position?: number; card?: string; rules?: RoleRules };
export type Access = 'admin' | 'editor' | 'viewer';
export type User = { id: string; email: string; name: string; is_admin: boolean };
export type Project = { id: string; key: string; name: string; description: string; settings: Record<string, string>; me: { access: Access; roles: Role[] }; roles: RoleDef[] };
export type StepKind = 'doc' | 'skill' | 'review' | 'gate' | 'build';
export type FlowStep = {
  id: string; stage: string; title: string; kind: StepKind; owners: Role[]; skill?: string; agent?: string; artifact?: string;
  modes?: string[]; reviews?: string[]; optional?: boolean; hint?: string;
  gate?: { key: string; signers: Role[]; optionalSigners?: Role[]; evidence: string[]; review?: string; peer?: boolean };
};
export type Flow = { key: string; name: string; tier: string; when: string; steps: FlowStep[] };
export type LevelKey = 'horizon' | 'arc' | 'ray' | 'slice' | 'spark';
export type Maturity = 'idea' | 'proof' | 'committed';
export type SourceKind = 'github' | 'jira' | 'bitbucket' | 'confluence';
export type Purpose = 'context' | 'work' | 'tracker';
export type Source = { id: string; kind: SourceKind; name: string; purposes: Purpose[]; notes: string; config: Record<string, string>; has_secret: boolean };
export type ItemLink = { id: string; kind: string; external_id: string; url: string; title: string; state: string; in_context: boolean; fetched_at: string | null; artifact_path: string | null; chars: number | null; source: string | null };
export type WorkItemRow = {
  level: LevelKey;
  id: string; number: number; slug: string; title: string; summary: string; flow_key: string; tier: string; stage: string; status: string;
  parent_id: string | null; parent_number: number | null; assignee_id: string | null; assignee_name: string | null; children: number; children_done: number;
  gates: { step_id: string; gate_key: string; status: string }[] | null; active_step: string | null; running: number; position: number; iteration: number;
  maturity: Maturity; cut_reason: string | null;
  found_in_version?: string | null; fixed_in_version?: string | null; shipped_in_version?: string | null;
  links: { kind: string; external_id: string; url: string; state: string }[] | null;
};
export type Signoff = { id: string; user_id: string; user_name: string; role: Role; decision: 'approve' | 'reject'; comment: string | null; override_reason: string | null; created_at: string };
export type Gate = { id: string; step_id: string; gate_key: string; status: string; signoffs: Signoff[] };
export type ArtifactRow = { id: string; path: string; kind: string; title: string; version: number; updated_at: string; work_item_id: string | null; size: number; my_read_version?: number | null; work_item_number?: number; work_item_slug?: string; work_item_title?: string; updated_by_name?: string };
export type WorkItem = Omit<WorkItemRow, 'gates' | 'links' | 'children'> & {
  project: { key: string; name: string };
  assignee: { id: string; name: string } | null;
  flow: Flow;
  steps: { step_id: string; status: string; note: string | null; updated_by_name: string | null; updated_at: string }[];
  gates: Gate[];
  artifacts: ArtifactRow[];
  children: { id: string; number: number; title: string; stage: string; status: string; flow_key: string; level: LevelKey; assignee_name: string | null; children: number; children_done: number }[];
  parent: { id: string; number: number; title: string } | null;
  ancestors: { id: string; number: number; title: string; summary: string; level: LevelKey; stage: string; status: string }[];
  links: ItemLink[];
  inherited_refs: { id: string; kind: string; title: string; url: string; state: string; source: string | null; origin: string; in_context: boolean; artifact_path: string | null }[];
  sources: { id: string; kind: SourceKind; name: string; purposes: Purpose[] }[];
  effective_areas: { areas: string[]; from: string };
  areas: string[];
  me: { access: Access; roles: Role[] };
  releases?: { found_in: { version: string; status: string } | null; fixed_in: { version: string; status: string } | null; shipped_in: { version: string; status: string } | null };
};
export type Run = {
  id: string; work_item_id: string | null; step_id: string | null; agent: string; skill: string | null; mode: string | null; provider_label: string; model: string;
  status: 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled'; verdict: string | null; error: string | null; created_at: string; finished_at: string | null;
  artifact_id: string | null; artifact_path?: string; output?: string; created_by_name?: string; work_item_number?: number; work_item_title?: string;
  tokens_in: number | null; tokens_out: number | null;
  harness?: string | null; result?: { branch?: string; commit?: string; files?: string[]; pr?: { number: string; url: string } | null } | null;
  context: { documents: { path: string; version: number | null; chars: number }[]; excluded: string[]; thread: number; feedback?: { id: string; path: string; author: string }[]; warnings: string[]; target?: string; policy: { sees: string; never: string } };
};
export type Meta = {
  levels: { key: LevelKey; label: string; blurb: string; flow: boolean; defaultFlow: string; plan: string }[];
  rolePreset: RoleDef[]; agents: string[]; stages: string[];
  phases: { key: string; label: string; blurb: string; stages: string[] }[];
  gates: Record<string, { label: string; question: string }>;
  contextPolicy: Record<string, { sees: string; never: string }>;
  harnesses: Record<string, { label: string; needs: string }>;
};
export type LibraryItem = { id: string; type: string; name: string; description: string; content: string; effective?: string; meta: Record<string, any>; builtin: boolean; overridden?: boolean; updated_at: string };
export type RunnerRow = {
  id: string; project_id: string | null; name: string; kind: 'local' | 'self_hosted' | 'github_actions' | 'webhook'; kind_label: string;
  config: Record<string, string>; harnesses: string[]; info: Record<string, string>; last_seen_at: string | null; online: boolean | null;
};
export type RunnersData = { runners: RunnerRow[]; harnesses: { key: string; label: string; needs: string }[]; kinds: Record<string, string>; local_enabled: boolean; server_url: string };
