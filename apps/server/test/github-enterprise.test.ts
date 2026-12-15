import { describe, expect, it } from 'vitest';
import { github, githubApiUrl, githubWebUrl } from '../src/integrations/index.ts';

describe('GitHub Enterprise hosts', () => {
  it('reaches the REST API of a data-residency tenant, whichever form of its address is given', () => {
    for (const input of ['otp-hq.ghe.com', 'https://otp-hq.ghe.com', 'https://otp-hq.ghe.com/', ' https://api.otp-hq.ghe.com ']) {
      expect(githubApiUrl(input)).toBe('https://api.otp-hq.ghe.com');
    }
  });

  it('uses api.github.com when empty or github.com, and Enterprise Server URLs as given', () => {
    expect(githubApiUrl(undefined)).toBe('https://api.github.com');
    expect(githubApiUrl('')).toBe('https://api.github.com');
    expect(githubApiUrl('https://github.com')).toBe('https://api.github.com');
    expect(githubApiUrl('https://git.example.com/api/v3/')).toBe('https://git.example.com/api/v3');
    expect(githubApiUrl('http://127.0.0.1:4010')).toBe('http://127.0.0.1:4010');
  });

  it('clones and links on the web host', () => {
    expect(githubWebUrl(undefined)).toBe('https://github.com');
    expect(githubWebUrl('otp-hq.ghe.com')).toBe('https://otp-hq.ghe.com');
    expect(githubWebUrl('https://api.otp-hq.ghe.com')).toBe('https://otp-hq.ghe.com');
    expect(githubWebUrl('https://git.example.com/api/v3')).toBe('https://git.example.com');
  });
});

describe('GitHub token', () => {
  it('refuses to call GitHub without a saved token instead of sending "Bearer undefined"', async () => {
    const source = { id: 'x', project_id: 'p', kind: 'github' as const, name: 'backend', purposes: [], notes: '', config: { owner: 'o', repo: 'r', api_url: 'otp-hq.ghe.com' }, secret_enc: null };
    await expect(github.test(source)).rejects.toThrow(/No token saved for source "backend"/);
  });
});

describe('GitHub connection test', () => {
  it('explains a 404 on the repository as a name or access problem', async () => {
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async () => new Response('{"message":"Not Found"}', { status: 404 })) as typeof fetch;
    try {
      const source = { id: 'x', project_id: 'p', kind: 'github' as const, name: 'backend', purposes: [], notes: '', config: { owner: 'o', repo: 'r', api_url: 'otp-hq.ghe.com' }, secret_enc: null, token: 't' };
      await expect(github.test(source)).rejects.toThrow(/the token works, but GitHub shows no repository o\/r/);
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});
