// Every level that splits into children lives the whole sunrise-to-midnight, only at a different scale.
import { describe, expect, it } from 'vitest';
import { BUILTIN_FLOWS, LEVELS, PHASES } from '../src/domain.ts';

const phaseOf = (stage: string) => PHASES.find((p) => (p.stages as readonly string[]).includes(stage))?.key;
const phasesOf = (flowKey: string) => new Set(BUILTIN_FLOWS.find((f) => f.key === flowKey)!.steps.map((s) => phaseOf(s.stage)));

describe('lifecycle at every level', () => {
  it('horizon and arc flows reach every phase, sunrise to midnight', () => {
    for (const key of ['flow-horizon', 'flow-arc']) expect([...phasesOf(key)].sort()).toEqual(PHASES.map((p) => p.key).sort());
  });
  it('the feature flow a ray runs reaches every phase too', () => {
    expect([...phasesOf('flow-feature')].sort()).toEqual(PHASES.map((p) => p.key).sort());
  });
  it('the lite flow a slice runs lives a small sunrise to midnight too', () => {
    const lite = BUILTIN_FLOWS.find((f) => f.key === 'flow-lite')!;
    const required = new Set(lite.steps.filter((st) => !st.optional).map((st) => phaseOf(st.stage)));
    for (const ph of ['sunrise', 'morning', 'noon', 'sunset']) expect(required).toContain(ph);
    expect(phasesOf('flow-lite')).toContain('midnight');
  });
  it('the hierarchy is horizon > arc > ray > slice > spark', () => {
    expect(LEVELS.map((l) => l.key)).toEqual(['horizon', 'arc', 'ray', 'slice', 'spark']);
  });
});
