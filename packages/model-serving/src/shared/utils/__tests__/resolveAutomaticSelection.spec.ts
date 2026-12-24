import { resolveAutomaticSelection } from '../resolveAutomaticSelection';

describe('resolveAutomaticSelection', () => {
  it('falls back without changing Automatic intent and uses the current match when one returns', () => {
    const intent = { mode: 'automatic' as const };
    expect(resolveAutomaticSelection(intent, 'config-a')).toMatchObject({ selection: 'config-a' });
    expect(resolveAutomaticSelection(intent, undefined, 'built-in')).toEqual({
      autoSelect: false,
      selection: 'built-in',
    });
    expect(resolveAutomaticSelection(intent, 'config-b')).toEqual({
      autoSelect: true,
      selection: 'config-b',
      suggestion: 'config-b',
    });
  });

  it('preserves a manual choice even with a different current match', () => {
    expect(
      resolveAutomaticSelection({ mode: 'manual', selection: 'config-a' }, 'config-b'),
    ).toEqual({
      autoSelect: false,
      selection: 'config-a',
      suggestion: 'config-b',
    });
  });

  it('does not confuse explicit Manual without a pick with untouched Automatic', () => {
    expect(resolveAutomaticSelection({ mode: 'manual' }, 'config-b')).toEqual({
      autoSelect: false,
      selection: undefined,
      suggestion: 'config-b',
    });
    expect(resolveAutomaticSelection(undefined, 'config-b').autoSelect).toBe(true);
  });
});
