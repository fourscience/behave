import { describe, expect, it } from 'vitest';
import { copilotHost, copilotPrompt, DEFAULT_MODELS } from '../src/agents/providers.ts';

describe('copilot provider', () => {
  it('sends a single turn as is', () => {
    expect(copilotPrompt([{ role: 'user', content: 'Hello' }])).toBe('Hello');
  });

  it('carries earlier turns with the last message, since every call is a fresh session', () => {
    const p = copilotPrompt([
      { role: 'user', content: 'Q1' },
      { role: 'assistant', content: 'A1' },
      { role: 'user', content: 'Q2' },
    ]);
    expect(p).toBe('<conversation>\n<user>\nQ1\n</user>\n\n<assistant>\nA1\n</assistant>\n</conversation>\n\nQ2');
  });

  it('lets Copilot route by default on every tier', () => {
    expect(DEFAULT_MODELS.copilot).toEqual({ strong: 'auto', mid: 'auto', fast: 'auto' });
  });

  it('reads the GitHub Enterprise host from the base URL; github.com means no host', () => {
    expect(copilotHost(null)).toBeUndefined();
    expect(copilotHost('https://octocorp.ghe.com')).toBe('octocorp.ghe.com');
    expect(copilotHost('octocorp.ghe.com/')).toBe('octocorp.ghe.com');
    expect(copilotHost('https://github.com')).toBeUndefined();
  });
});
