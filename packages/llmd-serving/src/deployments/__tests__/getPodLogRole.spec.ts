import { getPodLogRole } from '../getPodLogRole';

describe('getPodLogRole', () => {
  it.each([
    ['llminferenceservice-workload-prefill', 'Prefill'],
    ['llminferenceservice-workload-decode', 'Decode'],
    ['llminferenceservice-workload-leader', 'Leader'],
    ['llminferenceservice-workload-worker', 'Worker'],
    ['llminferenceservice-workload-leader-prefill', 'Prefill leader'],
    ['llminferenceservice-workload-worker-prefill', 'Prefill worker'],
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
    expect(getPodLogRole({ 'llm-d.ai/role': 'worker', component: '' })).toBeUndefined();
  });

  it.each([
    ['llminferenceservice-workload-leader', 'decode', 'Leader'],
    ['llminferenceservice-workload-worker', 'decode', 'Worker'],
    ['llminferenceservice-workload-leader-prefill', 'prefill', 'Prefill leader'],
    ['llminferenceservice-workload-worker-prefill', 'prefill', 'Prefill worker'],
  ])('should map %s with inference phase %s to %s', (component, role, expected) => {
    expect(getPodLogRole({ 'llm-d.ai/role': role, 'app.kubernetes.io/component': component })).toBe(
      expected,
    );
  });

  it.each([
    ['prefill', 'Prefill'],
    ['decode', 'Decode'],
  ])('should fall back to the %s phase when the component is generic', (role, expected) => {
    expect(
      getPodLogRole({
        'llm-d.ai/role': role,
        'app.kubernetes.io/component': 'llminferenceservice-workload',
      }),
    ).toBe(expected);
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
