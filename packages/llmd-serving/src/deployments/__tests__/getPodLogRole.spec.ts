import { getPodLogRole } from '../getPodLogRole';

describe('getPodLogRole', () => {
  it.each([
    ['llminferenceservice-workload-prefill', 'Prefill'],
    ['llminferenceservice-workload-decode', 'Decode'],
    ['llminferenceservice-workload-leader', 'Leader'],
    ['llminferenceservice-workload-worker', 'Worker'],
    ['llminferenceservice-router-scheduler', 'EPP'],
  ])('should recognize %s as %s', (value, expected) => {
    expect(getPodLogRole({ 'app.kubernetes.io/component': value })).toBe(expected);
  });

  it('should omit unknown, generic, absent and malformed values', () => {
    expect(getPodLogRole(undefined)).toBeUndefined();
    expect(getPodLogRole({ 'llm-d.ai/role': 'unknown' })).toBeUndefined();
    expect(getPodLogRole({ 'app.kubernetes.io/component': 'worker' })).toBeUndefined();
    expect(getPodLogRole({ component: 'leader' })).toBeUndefined();
    expect(
      getPodLogRole({ 'app.kubernetes.io/component': 'llminferenceservice-workload' }),
    ).toBeUndefined();
    expect(getPodLogRole({ component: 42 } as unknown as Record<string, string>)).toBeUndefined();
  });

  it('should prefer an explicit llm-d role over a component alias', () => {
    expect(
      getPodLogRole({
        'llm-d.ai/role': 'decode',
        'app.kubernetes.io/component': 'llminferenceservice-workload-prefill',
      }),
    ).toBe('Decode');
  });

  it('should use the first recognized label, ignoring unknown values', () => {
    expect(
      getPodLogRole({
        'llm-d.ai/role': 'unknown',
        'app.kubernetes.io/component': 'llminferenceservice-workload-worker',
        component: 'leader',
      }),
    ).toBe('Worker');
  });
});
