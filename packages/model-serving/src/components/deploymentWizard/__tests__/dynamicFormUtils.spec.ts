import { renderHook } from '@testing-library/react';
import type { LoadedExtension, Extension } from '@openshift/dynamic-plugin-sdk';
import { mockExtensions } from '../../../__tests__/mockUtils';
import { resolveWizardFieldState, useWizardFieldOverrides } from '../dynamicFormUtils';
import type {
  ModelTypeFieldOverride,
  DeploymentWizardFieldOverride,
  ResolveEffectiveValueContext,
  WizardField,
  WizardFormData,
} from '../../../shared/types/form-data';
import { isModelTypeFieldOverride, resolveFieldValue } from '../../../shared/types/form-data';

jest.mock('@odh-dashboard/plugin-core');

const makeOverrideExtension = (
  uid: string,
  field: DeploymentWizardFieldOverride,
): LoadedExtension<Extension> =>
  ({
    uid,
    type: 'model-serving.deployment/wizard-field-override',
    pluginID: '',
    pluginName: '',
    properties: { field },
  } as unknown as LoadedExtension<Extension>);

const makeModelTypeOverride = (
  uid: string,
  key: string,
  { forced, isActive = true }: { forced?: boolean; isActive?: boolean } = {},
): LoadedExtension<Extension> =>
  makeOverrideExtension(uid, {
    id: 'modelType',
    type: 'modifier',
    isActive: () => isActive,
    extraOption: { key, label: key },
    ...(forced !== undefined ? { forced } : {}),
  } as ModelTypeFieldOverride);

describe('useWizardFieldOverrides', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('should return empty array when no extensions are registered', () => {
    mockExtensions([]);
    const { result } = renderHook(() => useWizardFieldOverrides(isModelTypeFieldOverride, {}));
    expect(result.current).toEqual([]);
  });

  it('should return active overrides filtered by predicate', () => {
    mockExtensions([makeModelTypeOverride('uid-a', 'Option A')]);
    const { result } = renderHook(() => useWizardFieldOverrides(isModelTypeFieldOverride, {}));
    expect(result.current).toHaveLength(1);
    expect(result.current[0].extraOption.key).toBe('Option A');
  });

  it('should exclude inactive overrides', () => {
    mockExtensions([makeModelTypeOverride('uid-a', 'Option A', { isActive: false })]);
    const { result } = renderHook(() => useWizardFieldOverrides(isModelTypeFieldOverride, {}));
    expect(result.current).toEqual([]);
  });

  it('should sort overrides deterministically by uid', () => {
    mockExtensions([
      makeModelTypeOverride('uid-c', 'Option C'),
      makeModelTypeOverride('uid-a', 'Option A'),
      makeModelTypeOverride('uid-b', 'Option B'),
    ]);
    const { result } = renderHook(() => useWizardFieldOverrides(isModelTypeFieldOverride, {}));
    expect(result.current.map((o) => o.extraOption.key)).toEqual([
      'Option A',
      'Option B',
      'Option C',
    ]);
  });

  it('should return only the forced override when one is present', () => {
    mockExtensions([
      makeModelTypeOverride('uid-a', 'Option A'),
      makeModelTypeOverride('uid-b', 'NVIDIA NIM', { forced: true }),
    ]);
    const { result } = renderHook(() => useWizardFieldOverrides(isModelTypeFieldOverride, {}));
    expect(result.current).toHaveLength(1);
    expect(result.current[0].extraOption.key).toBe('NVIDIA NIM');
    expect(result.current[0].forced).toBe(true);
  });

  it('should log error and return first forced override when multiple are forced', () => {
    const consoleSpy = jest.spyOn(console, 'error').mockImplementation();
    mockExtensions([
      makeModelTypeOverride('uid-b', 'Forced B', { forced: true }),
      makeModelTypeOverride('uid-a', 'Forced A', { forced: true }),
    ]);
    const { result } = renderHook(() => useWizardFieldOverrides(isModelTypeFieldOverride, {}));
    expect(result.current).toHaveLength(1);
    expect(result.current[0].extraOption.key).toBe('Forced A');
    expect(consoleSpy).toHaveBeenCalledWith(
      expect.stringContaining('Multiple forced overrides detected'),
    );
  });

  it('should return all overrides when none are forced', () => {
    mockExtensions([
      makeModelTypeOverride('uid-a', 'Option A'),
      makeModelTypeOverride('uid-b', 'Option B'),
    ]);
    const { result } = renderHook(() => useWizardFieldOverrides(isModelTypeFieldOverride, {}));
    expect(result.current).toHaveLength(2);
  });
});

///// resolveWizardFieldState

type FakeTemplate = { name: string; namespace: string };
type FakeIntent = { selectionName?: string };
type FakeDependencies = { project?: string };
type FakeResolveContext = ResolveEffectiveValueContext<
  FakeIntent,
  FakeTemplate[],
  FakeDependencies
>;

/**
 * Test resolver matching a manual intent (or a saved edit selection) by name against the
 * currently loaded candidates, constrained to the current project when one is provided.
 * Loading is not a settled state: no value is published while candidates are unavailable.
 */
const resolveByName = ({
  storedIntent,
  existingFieldData,
  dependencies,
  externalData,
}: FakeResolveContext): FakeTemplate | undefined => {
  if (!externalData?.loaded) {
    return undefined;
  }
  const wanted = storedIntent?.selectionName ?? existingFieldData?.selectionName;
  if (!wanted) {
    return undefined;
  }
  return externalData.data.find(
    (template) =>
      template.name === wanted &&
      (!dependencies.project || template.namespace === dependencies.project),
  );
};

const makeResolverField = (
  id: string,
  {
    stateKey,
    resolve = resolveByName,
  }: {
    stateKey?: string;
    resolve?: (context: FakeResolveContext) => FakeTemplate | undefined;
  } = {},
): WizardField => ({
  id,
  type: 'addition',
  ...(stateKey ? { stateKey } : {}),
  isActive: () => true,
  component: () => null,
  reducerFunctions: {
    setFieldData: (data) => data,
    getInitialFieldData: () => undefined,
    resolveEffectiveValue: (context) => resolve(context as unknown as FakeResolveContext),
    resolveDependencies: (formData) => ({
      project: formData.projectScope as string | undefined,
    }),
  },
});

const makeLegacyField = (): WizardField => ({
  id: 'legacy',
  type: 'addition',
  isActive: () => true,
  component: () => null,
  reducerFunctions: {
    setFieldData: (data) => data,
    getInitialFieldData: () => undefined,
    getFieldData: (stored) => ({ decoded: (stored as { encoded: string }).encoded }),
  },
});

const makeRawState = (extra: Record<string, unknown> = {}): WizardFormData['state'] =>
  ({ ...extra } as unknown as WizardFormData['state']);

describe('resolveWizardFieldState', () => {
  it('should not let a field read another field intent when both share a state key', () => {
    const fieldB = makeResolverField('b/modelServer', {
      stateKey: 'modelServer',
      // Falls back to the first candidate when B has no intent of its own
      resolve: (context) => resolveByName(context) ?? context.externalData?.data[0],
    });
    const sharedNameTemplate = { name: 'a-template', namespace: 'test-project' };
    const bTemplate = { name: 'b-template', namespace: 'test-project' };

    const state = resolveWizardFieldState(
      makeRawState(),
      [fieldB],
      // Intent written for field A only; B must never resolve against it
      { 'a/modelServer': { selectionName: 'a-template' } },
      { 'b/modelServer': { data: [bTemplate, sharedNameTemplate], loaded: true } },
    );

    expect(state.modelServer).toBe(bTemplate);
  });

  it('should update the effective selection from new candidates without a dispatch or mutation', () => {
    const fieldA = makeResolverField('a/modelServer', { stateKey: 'modelServer' });
    const rawState = makeRawState();
    const fieldIntents = { 'a/modelServer': { selectionName: 'shared-template' } };
    const candidateA = { name: 'shared-template', namespace: 'test-project', version: 1 };
    const candidateB = { name: 'shared-template', namespace: 'test-project', version: 2 };

    const first = resolveWizardFieldState(rawState, [fieldA], fieldIntents, {
      'a/modelServer': { data: [candidateA], loaded: true },
    });
    expect(first.modelServer).toBe(candidateA);

    // Same raw intent and state references: only the candidate list changed
    const second = resolveWizardFieldState(rawState, [fieldA], fieldIntents, {
      'a/modelServer': { data: [candidateB], loaded: true },
    });
    expect(second.modelServer).toBe(candidateB);

    // Prior snapshots and the raw state are never mutated
    expect(first.modelServer).toBe(candidateA);
    expect('modelServer' in rawState).toBe(false);
    expect(fieldIntents).toEqual({ 'a/modelServer': { selectionName: 'shared-template' } });
  });

  it('should drop the shared-key value when the resolver returns undefined', () => {
    const staleValue = { stale: 'value from the previously active method' };
    const rawState = makeRawState({ modelServer: staleValue });
    const fieldA = makeResolverField('a/modelServer', { stateKey: 'modelServer' });

    const state = resolveWizardFieldState(
      rawState,
      [fieldA],
      {},
      {
        'a/modelServer': { data: [], loaded: false }, // loading is not a settled no-match
      },
    );

    expect('modelServer' in state).toBe(false);
    expect(rawState.modelServer).toBe(staleValue);
  });

  it('should keep legacy field values and getFieldData behavior alongside resolver fields', () => {
    const fieldA = makeResolverField('a/modelServer', { stateKey: 'modelServer' });
    const legacyField = makeLegacyField();
    const template = { name: 'a-template', namespace: 'test-project' };
    const legacyValue = { encoded: 'legacy-value' };
    const rawState = makeRawState({ legacy: legacyValue });

    const state = resolveWizardFieldState(
      rawState,
      [fieldA, legacyField],
      { 'a/modelServer': { selectionName: 'a-template' } },
      { 'a/modelServer': { data: [template], loaded: true } },
    );

    expect(state.modelServer).toBe(template);
    expect(state.legacy).toBe(legacyValue);
    expect(resolveFieldValue(legacyField, state)).toEqual({ decoded: 'legacy-value' });
  });

  it('should return the raw state unchanged when no field opts into resolution', () => {
    const legacyField = makeLegacyField();
    const rawState = makeRawState({ legacy: { encoded: 'value' } });

    expect(resolveWizardFieldState(rawState, [legacyField], {}, {})).toBe(rawState);
  });

  it('should settle the effective value from the new project when template names are shared', () => {
    const fieldA = makeResolverField('a/modelServer', { stateKey: 'modelServer' });
    const fieldIntents = { 'a/modelServer': { selectionName: 'shared-template' } };
    const oldProjectTemplate = { name: 'shared-template', namespace: 'old-project' };
    const newProjectTemplate = { name: 'shared-template', namespace: 'new-project' };

    const beforeSwitch = resolveWizardFieldState(
      makeRawState({ projectScope: 'old-project' }),
      [fieldA],
      fieldIntents,
      { 'a/modelServer': { data: [oldProjectTemplate], loaded: true } },
    );
    expect(beforeSwitch.modelServer).toBe(oldProjectTemplate);

    const afterSwitch = resolveWizardFieldState(
      makeRawState({ projectScope: 'new-project' }),
      [fieldA],
      fieldIntents,
      { 'a/modelServer': { data: [newProjectTemplate], loaded: true } },
    );
    // The settled value comes from the new project's candidates, not the old snapshot
    expect(afterSwitch.modelServer).toBe(newProjectTemplate);
  });
});
