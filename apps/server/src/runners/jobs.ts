// Build jobs (ADR 0002). A builder run with a harness is a job: queued on one runner, claimed over HTTP,
// executed by runner/helion-runner.mjs, then reported back here. The server does every GitHub call:
// it opens the pull request, links it to the work item, writes build.md and completes the build step.
import { config, githubUrl } from '../config.ts';
import { decrypt, randomToken, sha256 } from '../crypto.ts';
import { sql } from '../db.ts';
import { publish } from '../hub.ts';
import { logActivity } from '../activity.ts';
import { httpError } from '../auth.ts';
import { getSource, github, isInstallationSource, listSources, requirePurpose, tokenFor, upsertLink, type Source } from '../integrations/index.ts';
import { getOrCreateArtifact, slugify, writeVersion } from '../artifacts.ts';
import { effectiveAreas } from '../sources.ts';
import { getFlow } from '../library.ts';
import { getWorkItem, setStepStatus, type WorkItem } from '../workitems.ts';
import { modelFor, type ProviderRow } from '../agents/providers.ts';
import { detectHarnesses, startRunner } from '../../runner/helion-runner.mjs';

export const HARNESS_INFO: Record<string, { label: string; needs: string }> = {
  'claude-code': { label: 'Claude Code', needs: 'the claude CLI on the runner, signed in: CLAUDE_CODE_OAUTH_TOKEN from `claude setup-token` (your subscription) or ANTHROPIC_API_KEY' },
  codex: { label: 'Codex', needs: 'the codex CLI on the runner: `codex login` (ChatGPT plan) or OPENAI_API_KEY' },
  copilot: { label: 'GitHub Copilot CLI', needs: 'the copilot CLI on the runner and a Copilot-enabled token in COPILOT_GITHUB_TOKEN' },
  builtin: { label: 'Helion builtin', needs: 'an AI provider (Settings): OpenRouter, OpenAI, Anthropic, Ollama… With the offline mock it makes a placeholder change, so the loop works without keys' },
  command: { label: 'Custom command', needs: 'HELION_HARNESS_CMD on the runner, e.g. "aider --yes --message-file {task_file}"' },
};
export const RUNNER_KINDS = {
  local: 'This Helion server (demo)',
  self_hosted: 'Self-hosted (any machine that can reach Helion)',
  github_actions: 'GitHub Actions (managed)',
  webhook: 'Webhook (any managed runner service)',
} as const;
export type RunnerKind = keyof typeof RUNNER_KINDS;
export type Runner = { id: string; project_id: string | null; name: string; kind: RunnerKind; config: Record<string, string>; harnesses: string[]; info: Record<string, unknown>; last_seen_at: string | null };

const RUNNER_COLS = sql`id, project_id, name, kind, config, harnesses, info, last_seen_at`;

export const newRunnerToken = () => `hlr_${randomToken(24)}`;

export async function runnerFromToken(auth: string | undefined) {
  const token = auth?.match(/^Bearer\s+(hlr_\S+)$/i)?.[1];
  if (!token) throw httpError(401, 'Runner token required');
  const [r] = await sql<Runner[]>`update runners set last_seen_at = now() where token_hash = ${sha256(token)} returning ${RUNNER_COLS}`;
  if (!r) throw httpError(401, 'Unknown runner token');
  return r;
}

export async function listRunners(projectId: string) {
  return sql<Runner[]>`
    select ${RUNNER_COLS} from runners
    where project_id = ${projectId} or (kind = 'local' and ${config.localRunner})
    order by project_id nulls first, created_at`;
}

/** The named runner, else the project's default, else this server's own, else the first one. */
async function pickRunner(projectId: string, runnerId?: string) {
  const runners = await listRunners(projectId);
  const [p] = await sql<{ settings: Record<string, string> }[]>`select settings from projects where id = ${projectId}`;
  const want = runnerId ?? p.settings.default_runner_id;
  const r = runners.find((x) => x.id === want) ?? (runnerId ? undefined : runners.find((x) => x.kind === 'local') ?? runners[0]);
  if (!r) throw httpError(400, runnerId ? 'Unknown runner' : 'No runner: add one under Settings > Runners, or start the server with LOCAL_RUNNER=true');
  return r;
}

/** The repository a work item's build goes to: the named source, else the first GitHub work source in its areas. */
async function repoFor(w: WorkItem, source?: string): Promise<Source> {
  if (source) {
    const s = await getSource(w.project_id, source);
    requirePurpose(s, 'work'); // E4.7: a context or tracker installation source can't be built in
    return s;
  }
  const { areas } = await effectiveAreas(w);
  const all = await listSources(w.project_id);
  const repo = all.find((s) => s.kind === 'github' && s.purposes.includes('work') && areas.includes(s.name)) ?? all.find((s) => s.kind === 'github' && s.purposes.includes('work'));
  if (!repo) throw httpError(400, 'No GitHub repository to build in: connect one under Sources (purpose "work"), or create one there');
  return getSource(w.project_id, repo.id);
}

/** Where to clone from. A custom clone_url must be a real remote (or a local path, when the server allows it). */
function cloneUrl(s: Source) {
  if (isInstallationSource(s)) return defaultCloneUrl(s); // R3: never from config
  const custom = s.config.clone_url?.trim();
  if (custom) {
    const remote = /^(https:\/\/|ssh:\/\/|git@[\w.-]+:)/.test(custom);
    const local = /^(file:\/\/|\/)/.test(custom) && config.allowLocalRepos;
    if (!remote && !local) throw httpError(400, `Source ${s.name}: clone_url must start with https://, ssh:// or git@`);
    return custom;
  }
  return defaultCloneUrl(s);
}
const defaultCloneUrl = (s: Source) => isInstallationSource(s) ? `${githubUrl()}/${s.config.owner}/${s.config.repo}.git` : `${(s.config.api_url || 'https://api.github.com').replace(/\/api\/v3\/?$/, '').replace('://api.github.com', '://github.com')}/${s.config.owner}/${s.config.repo}.git`;

export type JobSpec = {
  projectId: string; w: WorkItem; userId: string; harness: string; runnerId?: string; source?: string;
  provider: ProviderRow; tier: 'strong' | 'mid' | 'fast'; prompt: string; target: string; manifest: Record<string, unknown>;
  stepId?: string; skill?: string; instructions?: string;
};

/** Queue a builder job and hand it to its runner. Returns the agent run row. */
export async function enqueueJob(j: JobSpec) {
  if (!HARNESS_INFO[j.harness]) throw httpError(400, `Unknown harness ${j.harness}`);
  const runner = await pickRunner(j.projectId, j.runnerId);
  if (runner.harnesses.length && !runner.harnesses.includes(j.harness))
    throw httpError(400, `Runner "${runner.name}" cannot run ${HARNESS_INFO[j.harness].label} (it has ${runner.harnesses.join(', ')}). Needs ${HARNESS_INFO[j.harness].needs}.`);
  const repo = await repoFor(j.w, j.source);
  cloneUrl(repo); // refuse a bad clone_url now, not on the runner
  const [p] = await sql<{ key: string }[]>`select key from projects where id = ${j.projectId}`;
  const ref = `${p.key}-${j.w.number}`;
  const branch = `helion/${ref.toLowerCase()}-${slugify(j.w.title).slice(0, 32)}`;
  const model = j.harness === 'builtin' ? modelFor(j.provider, j.tier) : null;
  const job = {
    repo: { source: repo.name, name: `${repo.config.owner}/${repo.config.repo}`, base_branch: repo.config.base_branch || '' },
    branch, title: `${ref}: ${j.w.title}`, commit_message: `${ref}: ${j.w.title}${j.w.iteration > 1 ? ` (iteration ${j.w.iteration})` : ''}`,
    target: j.target, iteration: j.w.iteration, model, prompt: j.prompt,
  };
  const label = `${HARNESS_INFO[j.harness].label} on ${runner.name}`;
  const [run] = await sql`
    insert into agent_runs (project_id, work_item_id, step_id, agent, skill, provider_id, provider_label, model, status, context, instructions, created_by, harness, runner_id, job)
    values (${j.projectId}, ${j.w.id}, ${j.stepId ?? null}, 'builder', ${j.skill ?? null}, ${j.harness === 'builtin' ? j.provider.id : null}, ${label},
            ${model ?? j.harness}, 'queued', ${sql.json({ ...j.manifest, harness: j.harness, runner: runner.name, repo: job.repo.name, branch } as never)},
            ${j.instructions ?? null}, ${j.userId}, ${j.harness}, ${runner.id}, ${sql.json(job as never)})
    returning *`;
  publish({ projectId: j.projectId, type: 'run.updated', id: run.id, workItemId: j.w.id });
  await logActivity({ projectId: j.projectId, workItemId: j.w.id, userId: j.userId, agent: 'builder', action: 'run.queued', summary: `queued the builder on #${j.w.number}: ${label}, branch ${branch}` });
  await dispatch(runner, run.id, j.projectId).catch(async (e) => {
    await fail(run.id, j.projectId, j.w, `Could not start ${runner.name}: ${(e as Error).message}`);
  });
  return (await sql`select * from agent_runs where id = ${run.id}`)[0];
}

/** Runners that do not poll are woken up: GitHub Actions by workflow_dispatch, others by a webhook. */
async function dispatch(runner: Runner, runId: string, projectId: string) {
  if (runner.kind === 'github_actions') {
    const s = await getSource(projectId, runner.config.source);
    const ref = runner.config.ref || s.config.base_branch || 'main';
    await github.dispatch(s, runner.config.workflow || 'helion.yml', ref, { job_id: runId });
  } else if (runner.kind === 'webhook') {
    const res = await fetch(runner.config.url, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ job_id: runId, helion_url: process.env.PUBLIC_API_URL || config.publicUrl }),
    });
    if (!res.ok) throw new Error(`webhook answered ${res.status}`);
  }
}

async function fail(runId: string, projectId: string, w: WorkItem | null, error: string) {
  await sql`update agent_runs set status = 'failed', error = ${error}, finished_at = now() where id = ${runId} and status in ('queued', 'running')`;
  await logActivity({ projectId, workItemId: w?.id, agent: 'builder', action: 'run.failed', summary: `builder failed: ${error.slice(0, 200)}` });
  publish({ projectId, type: 'run.updated', id: runId, workItemId: w?.id ?? undefined });
}

/** Give the runner its next job (or the one it was started for), with the credentials it needs. */
export async function claim(runner: Runner, jobId?: string) {
  const [run] = await sql`
    update agent_runs set status = 'running', claimed_at = now()
    where id = (select id from agent_runs where status = 'queued' and runner_id = ${runner.id} ${jobId ? sql`and id = ${jobId}` : sql``}
                order by created_at limit 1 for update skip locked)
    returning *`;
  if (!run) return null;
  publish({ projectId: run.project_id, type: 'run.updated', id: run.id, workItemId: run.work_item_id });
  try {
    return await jobPayload(runner, run);
  } catch (e) {
    await fail(run.id, run.project_id, null, `Could not hand the job to ${runner.name}: ${(e as Error).message}`);
    return null;
  }
}

async function jobPayload(runner: Runner, run: Record<string, any>) {
  const repo = await getSource(run.project_id, run.job.repo.source);
  let provider: Record<string, unknown> | undefined;
  if (run.harness === 'builtin' && run.provider_id) {
    const [p] = await sql<ProviderRow[]>`select * from ai_providers where id = ${run.provider_id}`;
    // The server's own fallback keys never leave the server: only its local runner may use them.
    const fallback = runner.kind !== 'local' ? undefined : p?.kind === 'anthropic' ? config.anthropicApiKey : p?.kind === 'openai' ? config.openaiApiKey : undefined;
    if (p) provider = { kind: p.kind, base_url: p.base_url, model: run.model, api_key: decrypt(p.api_key_enc) ?? fallback };
  }
  return {
    id: run.id, harness: run.harness, branch: run.job.branch, title: run.job.title, commit_message: run.job.commit_message, prompt: run.job.prompt,
    repo: { name: run.job.repo.name, clone_url: cloneUrl(repo), base_branch: run.job.repo.base_branch, push_token: (await tokenFor(repo, 'push')).token },
    provider,
  };
}

async function ownRun(runner: Runner, runId: string) {
  const [run] = await sql`select * from agent_runs where id = ${runId} and runner_id = ${runner.id}`;
  if (!run) throw httpError(404, 'Job not found for this runner');
  return run;
}

export async function appendLog(runner: Runner, runId: string, text: string) {
  const run = await ownRun(runner, runId);
  if (run.status === 'running') {
    await sql`update agent_runs set output = output || ${text} where id = ${runId}`;
    publish({ projectId: run.project_id, type: 'run.delta', id: runId, workItemId: run.work_item_id, data: text });
  }
  return { status: run.status };
}

export async function finish(runner: Runner, runId: string, body: { ok: boolean; error?: string; branch?: string; commit?: string; files?: string[]; summary?: string }) {
  const run = await ownRun(runner, runId);
  if (run.status !== 'running') return { status: run.status };
  const w = await getWorkItem(run.work_item_id);
  if (!body.ok) {
    await fail(runId, run.project_id, w, body.error || 'The runner reported a failure');
    return { status: 'failed' };
  }
  const s = await getSource(run.project_id, run.job.repo.source);
  const warnings: string[] = [];
  const pr = await github.ensurePR(s, {
    branch: run.job.branch, title: run.job.title,
    body: `${body.summary?.trim() || 'Built by Helion.'}\n\n---\nBuilt by the Helion builder (${run.provider_label}). The goldfish reviews this diff in Helion; it is merged when G3 is approved.`,
  }).catch((e) => { warnings.push(`Could not open the pull request: ${(e as Error).message}`); return null; });
  const link = pr ? await upsertLink(run.project_id, w.id, 'github_pr', { ...pr, meta: { ...pr.meta, helion: true, head: body.commit } }, s.id) : null;

  // build.md: one section per iteration, newest last, so the next builder and the reviewers see the history.
  const a = await getOrCreateArtifact(run.project_id, w.id, run.job.target || 'build.md', null);
  const [cur] = await sql<{ content: string }[]>`select content from artifacts where id = ${a.id}`;
  const section = [
    `## Iteration ${run.job.iteration ?? 1}: ${run.provider_label}`,
    `- Branch: \`${run.job.branch}\` at \`${(body.commit ?? '').slice(0, 8)}\``,
    pr ? `- Pull request: [#${pr.external_id}](${pr.url})` : `- Pull request: not opened (${warnings[0]})`,
    `- Files: ${(body.files ?? []).map((f) => `\`${f}\``).join(', ') || 'none'}`,
    '', body.summary?.trim() || '_The harness gave no summary._',
  ].join('\n');
  await writeVersion(a.id, `${cur.content.trim() ? cur.content.trimEnd() : '# Build'}\n\n${section}\n`, { userId: null, source: 'agent', runId, note: `builder · ${run.harness}` });
  await sql`
    update agent_runs set status = 'succeeded', finished_at = now(), artifact_id = ${a.id},
      result = ${sql.json({ branch: body.branch, commit: body.commit, files: body.files ?? [], pr: pr ? { number: pr.external_id, url: pr.url } : null } as never)},
      context = context || ${sql.json({ warnings: [...((run.context?.warnings as string[]) ?? []), ...warnings] } as never)}
    where id = ${runId}`;
  await logActivity({
    projectId: run.project_id, workItemId: w.id, agent: 'builder', action: 'run.succeeded',
    summary: `builder pushed ${body.files?.length ?? 0} file(s) to ${run.job.branch}${pr ? ` and opened PR #${pr.external_id}` : ''} for #${w.number}`,
  });
  // A harness that finished with a pull request completes the build step, like complete_step over MCP.
  if (link && run.step_id) {
    const step = (await getFlow(w.project_id, w.flow_key)).steps.find((x) => x.id === run.step_id);
    if (step?.kind === 'build') await setStepStatus(await getWorkItem(w.id), step, 'done', run.created_by, `built by ${run.provider_label}, PR #${pr!.external_id}`);
  }
  publish({ projectId: run.project_id, type: 'run.updated', id: runId, workItemId: w.id });
  return { status: 'succeeded', pr };
}

export async function cancel(runId: string, projectId: string) {
  const [r] = await sql`update agent_runs set status = 'cancelled', finished_at = now() where id = ${runId} and status in ('queued', 'running') returning work_item_id`;
  if (r) publish({ projectId, type: 'run.updated', id: runId, workItemId: r.work_item_id });
  return { ok: !!r };
}

/** Jobs nobody will finish: never picked up (a dispatched workflow that died before claiming), or a runner gone quiet. */
export async function reapStale() {
  const rows = await sql`
    update agent_runs set status = 'failed', finished_at = now(),
      error = case when status = 'queued' then 'No runner picked this job up within 30 minutes' else 'The runner stopped reporting (2 hours without finishing)' end
    where harness is not null and ((status = 'queued' and created_at < now() - interval '30 minutes') or (status = 'running' and claimed_at < now() - interval '2 hours'))
    returning id, project_id, work_item_id`;
  for (const r of rows) publish({ projectId: r.project_id, type: 'run.updated', id: r.id, workItemId: r.work_item_id });
  return rows.length;
}

/** A runner that goes away takes its unfinished jobs with it, so they do not wait forever. */
export async function failJobsOf(runnerId: string, why: string) {
  const rows = await sql`update agent_runs set status = 'failed', finished_at = now(), error = ${why} where runner_id = ${runnerId} and status in ('queued', 'running') returning id, project_id, work_item_id`;
  for (const r of rows) publish({ projectId: r.project_id, type: 'run.updated', id: r.id, workItemId: r.work_item_id });
}

// ---------- the server's own runner ----------

let localStop: AbortController | undefined;

/** Register this server as a runner and start polling its own API. Off with LOCAL_RUNNER=false. */
export async function startLocalRunner(url: string, opts: { pollMs?: number; harnesses?: string[] } = {}) {
  if (!config.localRunner) return undefined;
  const token = newRunnerToken();
  const harnesses = opts.harnesses ?? detectHarnesses();
  await sql`
    insert into runners (project_id, name, kind, token_hash, harnesses) values (null, 'This server', 'local', ${sha256(token)}, ${harnesses})
    on conflict (kind) where kind = 'local' do update set token_hash = excluded.token_hash, harnesses = excluded.harnesses`;
  const [local] = await sql`select id from runners where kind = 'local'`;
  await failJobsOf(local.id, 'The server restarted while this job ran');
  localStop?.abort();
  localStop = new AbortController();
  void startRunner({ url, token, harnesses, pollMs: opts.pollMs, signal: localStop.signal, log: () => undefined }).catch((e) => console.error('local runner stopped:', (e as Error).message));
  return localStop;
}

export function stopLocalRunner() {
  localStop?.abort();
}

/** The GitHub Actions workflow a repository needs for the github_actions runner. */
export function workflowYaml() {
  return `# Helion builder: runs one Helion job when Helion dispatches it (ADR 0002 in Helion).
# Repository secrets: HELION_URL, HELION_RUNNER_TOKEN, and the logins of the harnesses you use:
# CLAUDE_CODE_OAUTH_TOKEN (claude setup-token) or ANTHROPIC_API_KEY, OPENAI_API_KEY, COPILOT_GITHUB_TOKEN.
name: Helion builder
on:
  workflow_dispatch:
    inputs:
      job_id:
        description: Helion job id
        required: true
jobs:
  build:
    runs-on: ubuntu-latest
    timeout-minutes: 60
    steps:
      - uses: actions/setup-node@v4
        with:
          node-version: 22
      - name: Install harnesses
        run: npm install -g @anthropic-ai/claude-code @openai/codex @github/copilot
      - name: Run the job
        env:
          HELION_URL: \${{ secrets.HELION_URL }}
          HELION_RUNNER_TOKEN: \${{ secrets.HELION_RUNNER_TOKEN }}
          CLAUDE_CODE_OAUTH_TOKEN: \${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}
          ANTHROPIC_API_KEY: \${{ secrets.ANTHROPIC_API_KEY }}
          OPENAI_API_KEY: \${{ secrets.OPENAI_API_KEY }}
          COPILOT_GITHUB_TOKEN: \${{ secrets.COPILOT_GITHUB_TOKEN }}
        run: |
          curl -fsSL "$HELION_URL/runner.mjs" -o "$RUNNER_TEMP/helion-runner.mjs"
          node "$RUNNER_TEMP/helion-runner.mjs" --job "\${{ inputs.job_id }}"
`;
}

// ---------- the pull request around a work item ----------

async function linkedPR(w: WorkItem) {
  // Only pull requests a Helion builder opened: a PR someone linked by hand is never commented on or merged.
  const [l] = await sql`select * from external_links where work_item_id = ${w.id} and kind = 'github_pr' and source_id is not null and (meta->>'helion')::boolean order by updated_at desc limit 1`;
  return l ? { link: l, source: await getSource(w.project_id, l.source_id) } : undefined;
}

/** The goldfish's verify report goes onto the PR, so the review is visible where the code is. */
export async function postReviewOnPR(w: WorkItem, review: string, verdict: string | null) {
  const pr = await linkedPR(w);
  if (!pr || pr.link.state !== 'open') return;
  await github.comment(pr.source, pr.link.external_id, `### Helion goldfish review${verdict ? `: ${verdict}` : ''}\n\n${review.slice(0, 60_000)}\n\n---\nFresh-context review in Helion. A human decides at G3 Merge.`);
  await logActivity({ projectId: w.project_id, workItemId: w.id, agent: 'goldfish', action: 'github.review', summary: `posted the goldfish review on PR #${pr.link.external_id}` });
}

/** G3 approved: merge the linked pull request. Off per project with settings.merge_on_g3 = "false". */
export async function mergeOnApproval(w: WorkItem, by: string) {
  const [p] = await sql<{ settings: Record<string, string>; key: string }[]>`select settings, key from projects where id = ${w.project_id}`;
  if (p.settings.merge_on_g3 === 'false') return undefined;
  const pr = await linkedPR(w);
  if (!pr || pr.link.state !== 'open') return undefined;
  try {
    const r = await github.merge(pr.source, pr.link.external_id, `${p.key}-${w.number}: ${w.title} (#${pr.link.external_id})`, p.settings.merge_method || 'squash', pr.link.meta?.head);
    await upsertLink(w.project_id, w.id, 'github_pr', { external_id: pr.link.external_id, url: pr.link.url, title: pr.link.title, state: 'merged', meta: { ...pr.link.meta, merge_sha: r.sha } }, pr.source.id);
    await logActivity({ projectId: w.project_id, workItemId: w.id, action: 'github.merged', summary: `merged PR #${pr.link.external_id} after G3 was approved by ${by}` });
    return { merged: true, pr: pr.link.external_id };
  } catch (e) {
    const message = `G3 is approved but PR #${pr.link.external_id} could not be merged: ${(e as Error).message}`;
    await logActivity({ projectId: w.project_id, workItemId: w.id, action: 'github.merge_failed', summary: message.slice(0, 300) });
    return { merged: false, pr: pr.link.external_id, error: message };
  }
}
