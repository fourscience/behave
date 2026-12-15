// Self-hosted Atlassian (Data Center / Server): config.hosting = 'datacenter'.
// Cloud stays the default, so sources saved before this keep working unchanged.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { confluence, jiraApi, type Source } from '../src/integrations/index.ts';

type Call = { url: string; init: RequestInit };
const calls: Call[] = [];

function mockFetch(answer: (url: string, init: RequestInit) => unknown) {
  calls.length = 0;
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init = {}) => {
    calls.push({ url: String(url), init });
    return new Response(JSON.stringify(answer(String(url), init)), { status: 200 });
  });
}
const auth = (c: Call) => (c.init.headers as Record<string, string>).authorization;
const source = (kind: 'jira' | 'confluence', config: Record<string, string>): Source =>
  ({ id: 'x', project_id: 'p', kind, name: kind, purposes: ['context'], notes: '', config, secret_enc: null, token: 'tok' });

afterEach(() => vi.restoreAllMocks());

describe('Jira Data Center', () => {
  const dc = source('jira', { hosting: 'datacenter', base_url: 'https://jira.acme.test/', project_key: 'SHOP' });

  it('tests the connection over REST v2 with a bearer personal access token', async () => {
    mockFetch((url) => (url.endsWith('/myself') ? { displayName: 'Dana' } : { name: 'Shop' }));
    expect(await jiraApi.test(dc)).toBe('Connected as Dana to Shop');
    expect(calls.map((c) => c.url)).toEqual(['https://jira.acme.test/rest/api/2/myself', 'https://jira.acme.test/rest/api/2/project/SHOP']);
    expect(auth(calls[0])).toBe('Bearer tok');
  });

  it('creates issues with a plain-text description', async () => {
    mockFetch(() => ({ key: 'SHOP-7' }));
    const r = await jiraApi.createIssue(dc, 'Checkout', 'First paragraph\n\nSecond');
    expect(calls[0].url).toBe('https://jira.acme.test/rest/api/2/issue');
    expect(JSON.parse(String(calls[0].init.body)).fields.description).toBe('First paragraph\n\nSecond');
    expect(r).toMatchObject({ external_id: 'SHOP-7', url: 'https://jira.acme.test/browse/SHOP-7' });
  });

  it('reads issues whose description is wiki text, not ADF', async () => {
    mockFetch(() => ({ key: 'SHOP-7', fields: { summary: 'Checkout', status: { name: 'Open' }, description: 'Use UTC.' } }));
    const r = await jiraApi.getIssue(dc, 'SHOP-7');
    expect(calls[0].url).toBe('https://jira.acme.test/rest/api/2/issue/SHOP-7?fields=summary,status,description');
    expect(r.content).toContain('Use UTC.');
  });

  it('searches with the v2 search endpoint', async () => {
    mockFetch(() => ({ issues: [{ key: 'SHOP-1', fields: { summary: 'A', status: { name: 'Done' } } }] }));
    const r = await jiraApi.search(dc, 'refund');
    expect(calls[0].url).toMatch(/^https:\/\/jira\.acme\.test\/rest\/api\/2\/search\?/);
    expect(r[0]).toMatchObject({ external_id: 'SHOP-1', state: 'Done' });
  });

  it('caps long Data Center descriptions under the Jira text limit', async () => {
    mockFetch(() => ({ key: 'SHOP-8' }));
    await jiraApi.createIssue(dc, 'Long', 'x'.repeat(40_000));
    expect(JSON.parse(String(calls[0].init.body)).fields.description).toHaveLength(32_000);
  });

  it('keeps Cloud issues in ADF and Cloud search on /search/jql', async () => {
    const cloud = source('jira', { base_url: 'https://acme.atlassian.net', email: 'd@acme.test', project_key: 'SHOP' });
    mockFetch((url) => (url.includes('/search') ? { issues: [] } : { key: 'SHOP-9' }));
    await jiraApi.createIssue(cloud, 'T', 'Body');
    await jiraApi.search(cloud, 'q');
    expect(JSON.parse(String(calls[0].init.body)).fields.description).toMatchObject({ type: 'doc', version: 1 });
    expect(calls[1].url).toMatch(/^https:\/\/acme\.atlassian\.net\/rest\/api\/3\/search\/jql\?/);
  });

  it('keeps Cloud as the default: REST v3, email and token', async () => {
    mockFetch((url) => (url.endsWith('/myself') ? { displayName: 'Dana' } : { name: 'Shop' }));
    await jiraApi.test(source('jira', { base_url: 'https://acme.atlassian.net', email: 'd@acme.test', project_key: 'SHOP' }));
    expect(calls[0].url).toBe('https://acme.atlassian.net/rest/api/3/myself');
    expect(auth(calls[0])).toBe('Basic ' + Buffer.from('d@acme.test:tok').toString('base64'));
  });
});

describe('Confluence Data Center', () => {
  it('uses the base URL as given (no /wiki added) and a bearer token', async () => {
    mockFetch(() => ({ name: 'Specs' }));
    await confluence.test(source('confluence', { hosting: 'datacenter', base_url: 'https://wiki.acme.test/confluence/', space_key: 'SPEC' }));
    expect(calls[0].url).toBe('https://wiki.acme.test/confluence/rest/api/space/SPEC');
    expect(auth(calls[0])).toBe('Bearer tok');
  });

  it('links pages under the same base', async () => {
    mockFetch(() => ({ id: '9', title: 'Rules', version: { number: 2 }, _links: { webui: '/display/SPEC/Rules' }, body: { storage: { value: '<p>x</p>' } } }));
    const p = await confluence.getPage(source('confluence', { hosting: 'datacenter', base_url: 'https://wiki.acme.test' }), '9');
    expect(calls[0].url).toBe('https://wiki.acme.test/rest/api/content/9?expand=body.storage,version,space');
    expect(p.url).toBe('https://wiki.acme.test/display/SPEC/Rules');
  });

  it('keeps sources saved before hosting existed: no email means a bearer token under /wiki', async () => {
    mockFetch(() => ({ name: 'Specs' }));
    await confluence.test(source('confluence', { base_url: 'https://wiki.acme.test', space_key: 'SPEC' }));
    expect(calls[0].url).toBe('https://wiki.acme.test/wiki/rest/api/space/SPEC');
    expect(auth(calls[0])).toBe('Bearer tok');
  });

  it('does not double /wiki on a Cloud URL that already ends in it', async () => {
    mockFetch(() => ({ name: 'Specs' }));
    await confluence.test(source('confluence', { base_url: 'https://acme.atlassian.net/wiki/', email: 'b@acme.test', space_key: 'SPEC' }));
    expect(calls[0].url).toBe('https://acme.atlassian.net/wiki/rest/api/space/SPEC');
  });

  it('keeps Cloud as the default: /wiki is added', async () => {
    mockFetch(() => ({ name: 'Specs' }));
    await confluence.test(source('confluence', { base_url: 'https://acme.atlassian.net', email: 'b@acme.test', space_key: 'SPEC' }));
    expect(calls[0].url).toBe('https://acme.atlassian.net/wiki/rest/api/space/SPEC');
  });
});
