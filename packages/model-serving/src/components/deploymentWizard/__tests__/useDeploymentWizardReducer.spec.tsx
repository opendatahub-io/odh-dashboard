import React from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { Extension, LoadedExtension } from '@openshift/dynamic-plugin-sdk';
import { mockExtensions } from '../../../__tests__/mockUtils';
import {
  useDeploymentWizardReducer,
  wizardFormReducer,
  type WizardFormState,
} from '../useDeploymentWizardReducer';
import type { ExternalDataMap } from '../ExternalDataLoader';
import { resolveWizardFieldState } from '../dynamicFormUtils';
import { useResolvedModelServer } from '../fields/useResolvedModelServer';
import type {
  InitialWizardFormData,
  ResolveEffectiveValueContext,
  WizardField,
} from '../../../shared/types/form-data';

jest.mock('@odh-dashboard/plugin-core');

type FakeTemplate = { name: string; namespace: string };
type FakeIntent = { selectionName?: string };
type FakeResolveContext = ResolveEffectiveValueContext<
  FakeIntent,
  FakeTemplate[],
  Record<string, unknown>
>;

/**
 * Matches a manual intent by name against the currently loaded candidates; falls back to the
 * first candidate when the field has no intent of its own. Loading is not a settled state.
 */
const resolveIntentOrFirst = ({
  storedIntent,
  externalData,
}: FakeResolveContext): FakeTemplate | undefined => {
  if (!externalData?.loaded) {
    return undefined;
  }
  if (storedIntent?.selectionName) {
    const match = externalData.data.find(
      (template) => template.name === storedIntent.selectionName,
    );
    if (match) {
      return match;
    }
  }
  return externalData.data[0];
};

const makeResolverField = (
  id: string,
  {
    stateKey,
    method,
    resetOnProjectChange = false,
  }: {
    stateKey?: string;
    method?: string;
    resetOnProjectChange?: boolean;
  } = {},
): WizardField => ({
  id,
  type: 'addition',
  ...(stateKey ? { stateKey } : {}),
  isActive: (formData) => !method || formData.method === method,
  component: () => null,
  reducerFunctions: {
    setFieldData: (data) => data,
    getInitialFieldData: () => undefined,
    resolveEffectiveValue: (context) =>
      resolveIntentOrFirst(context as unknown as FakeResolveContext),
    resolveDependencies: (formData) => ({ project: formData.projectScope }),
  },
  ...(resetOnProjectChange
    ? { shouldResetOnDependencyChange: (prev, next) => prev.project !== next.project }
    : {}),
});

const makeLegacyField = (): WizardField => ({
  id: 'legacy',
  type: 'addition',
  isActive: () => true,
  component: () => null,
  reducerFunctions: {
    setFieldData: (data) => data,
    getInitialFieldData: () => 'initial',
    getFieldData: (stored) => `decoded:${stored as string}`,
    resolveDependencies: (formData) => ({ project: formData.projectScope }),
  },
  shouldResetOnDependencyChange: (prev, next) => prev.project !== next.project,
});

const makeFieldExtension = (field: WizardField): LoadedExtension<Extension> =>
  ({
    uid: `ext-${field.id}`,
    type: 'model-serving.deployment/wizard-field',
    pluginID: '',
    pluginName: '',
    properties: { field },
  } as unknown as LoadedExtension<Extension>);

type HarnessProps = {
  rawState: WizardFormState;
  externalDataMap?: ExternalDataMap;
  initialData?: InitialWizardFormData;
};

/** Drives the real reducer so intent and lifecycle actions can be observed end to end. */
const useWizardHarness = ({ rawState, externalDataMap, initialData }: HarnessProps) => {
  const [reducerState, dispatch] = React.useReducer(wizardFormReducer, {
    fieldValues: {},
    initialValues: {},
    fieldIntents: {},
  });
  const wizard = useDeploymentWizardReducer(
    rawState,
    dispatch,
    externalDataMap,
    initialData,
    reducerState.fieldIntents,
  );
  return { wizard, reducerState, dispatch };
};

const renderWizardHarness = (props: HarnessProps) =>
  renderHook(useWizardHarness, { initialProps: props });

const makeRawState = (extra: Record<string, unknown> = {}): WizardFormState =>
  ({ ...extra } as unknown as WizardFormState);

const aTemplate = { name: 'a-template', namespace: 'test-project' };
const bTemplate = { name: 'b-template', namespace: 'test-project' };
const refreshedATemplate = { name: 'a-template', namespace: 'test-project', version: 2 };

describe('useDeploymentWizardReducer', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('provides the resolved template to advanced hooks before their state is assembled', () => {
    const selector: WizardField = {
      ...makeResolverField('a/modelServer', { stateKey: 'modelServer' }),
      reducerFunctions: {
        ...makeLegacyField().reducerFunctions,
        resolveEffectiveDependencies: (state) => ({ project: state.project?.projectName }),
        resolveEffectiveValue: ({ externalData }) =>
          externalData?.loaded ? { data: { selection: externalData.data } } : undefined,
      },
    };
    mockExtensions([makeFieldExtension(selector)]);
    const entries: ExternalDataMap = {
      [selector.id]: { loaded: true, data: aTemplate, dependencies: { project: undefined } },
    };
    const { result } = renderHook(() => useResolvedModelServer({}, {}, entries));
    expect(result.current?.value?.data?.selection).toEqual(aTemplate);
    const state = resolveWizardFieldState(
      makeRawState(),
      [selector],
      {},
      {},
      undefined,
      result.current,
    );
    expect(state.modelServer).toBe(result.current?.value);
  });

  it('activates advanced fields from the resolved selection and withholds old project data', () => {
    const selector = makeResolverField('a/modelServer', { stateKey: 'modelServer' });
    const advanced: WizardField = {
      ...makeLegacyField(),
      id: 'advanced',
      isActive: (state) => state.modelServer !== undefined,
    };
    mockExtensions([makeFieldExtension(selector), makeFieldExtension(advanced)]);

    const oldCandidates: ExternalDataMap = {
      [selector.id]: { loaded: true, data: [aTemplate], dependencies: { project: 'old' } },
    };
    const { result, rerender } = renderWizardHarness({
      rawState: makeRawState({ projectScope: 'old' }),
      externalDataMap: oldCandidates,
    });
    expect(result.current.wizard.fields).toContain(advanced);

    rerender({ rawState: makeRawState({ projectScope: 'new' }), externalDataMap: oldCandidates });
    expect(result.current.wizard.state.modelServer).toBeUndefined();
    expect(result.current.wizard.fields).not.toContain(advanced);

    rerender({
      rawState: makeRawState({ projectScope: 'new' }),
      externalDataMap: {
        [selector.id]: { loaded: true, data: [bTemplate], dependencies: { project: 'new' } },
      },
    });
    expect(result.current.wizard.state.modelServer).toBe(bTemplate);
    expect(result.current.wizard.fields).toContain(advanced);
  });

  it('should store intent by field id and publish only the resolved value at the state key', () => {
    const fieldA = makeResolverField('a/modelServer', { stateKey: 'modelServer' });
    mockExtensions([makeFieldExtension(fieldA)]);

    const { result } = renderWizardHarness({
      rawState: makeRawState(),
      externalDataMap: { 'a/modelServer': { data: [aTemplate], loaded: true } },
    });

    act(() => {
      result.current.dispatch({
        type: 'setFieldIntent',
        payload: { fieldId: 'a/modelServer', data: { selectionName: 'a-template' } },
      });
    });

    expect(result.current.reducerState.fieldIntents).toEqual({
      'a/modelServer': { selectionName: 'a-template' },
    });
    // The intent map is private: only the resolved value reaches form state
    expect(result.current.wizard.state.modelServer).toBe(aTemplate);
    expect(result.current.wizard.state['a/modelServer']).toBeUndefined();
  });

  it('should clear only the deactivated field intent on a method switch at a shared state key', async () => {
    const fieldA = makeResolverField('a/modelServer', {
      stateKey: 'modelServer',
      method: 'a',
    });
    const fieldB = makeResolverField('b/modelServer', {
      stateKey: 'modelServer',
      method: 'b',
    });
    const fieldC = makeResolverField('c/other');
    mockExtensions([
      makeFieldExtension(fieldA),
      makeFieldExtension(fieldB),
      makeFieldExtension(fieldC),
    ]);

    const externalDataMap: ExternalDataMap = {
      'a/modelServer': { data: [aTemplate], loaded: true },
      // B's candidates include a template named after A's pick, so a leaked intent is visible
      'b/modelServer': { data: [bTemplate, aTemplate], loaded: true },
      'c/other': { data: [], loaded: true },
    };
    const { result, rerender } = renderWizardHarness({
      rawState: makeRawState({ method: 'a' }),
      externalDataMap,
    });

    act(() => {
      result.current.dispatch({
        type: 'setFieldIntent',
        payload: { fieldId: 'a/modelServer', data: { selectionName: 'a-template' } },
      });
      result.current.dispatch({
        type: 'setFieldIntent',
        payload: { fieldId: 'c/other', data: { selectionName: 'c-template' } },
      });
    });
    expect(result.current.wizard.state.modelServer).toBe(aTemplate);

    rerender({ rawState: makeRawState({ method: 'b' }), externalDataMap });

    // A's intent is cleared with the field; C's intent survives; B resolves its own value
    await waitFor(() =>
      expect(result.current.reducerState.fieldIntents).toEqual({
        'c/other': { selectionName: 'c-template' },
      }),
    );
    expect(result.current.wizard.state.modelServer).toBe(bTemplate);
  });

  it('should clear only the reset field intent when its reset predicate fires', async () => {
    const fieldA = makeResolverField('a/modelServer', {
      stateKey: 'modelServer',
      resetOnProjectChange: true,
    });
    const fieldC = makeResolverField('c/other');
    mockExtensions([makeFieldExtension(fieldA), makeFieldExtension(fieldC)]);

    const externalDataMap: ExternalDataMap = {
      'a/modelServer': { data: [aTemplate], loaded: true },
      'c/other': { data: [], loaded: true },
    };
    const { result, rerender } = renderWizardHarness({
      rawState: makeRawState({ projectScope: 'project-1' }),
      externalDataMap,
    });

    act(() => {
      result.current.dispatch({
        type: 'setFieldIntent',
        payload: { fieldId: 'a/modelServer', data: { selectionName: 'a-template' } },
      });
      result.current.dispatch({
        type: 'setFieldIntent',
        payload: { fieldId: 'c/other', data: { selectionName: 'c-template' } },
      });
    });

    rerender({ rawState: makeRawState({ projectScope: 'project-2' }), externalDataMap });

    await waitFor(() =>
      expect(result.current.reducerState.fieldIntents).toEqual({
        'c/other': { selectionName: 'c-template' },
      }),
    );
    // No cached initialization write happened for the resolver field
    expect(result.current.reducerState.initialValues).toEqual({});
    expect(result.current.reducerState.fieldValues).toEqual({});
  });

  it('should keep clearing legacy field state when its reset predicate fires', async () => {
    const legacyField = makeLegacyField();
    mockExtensions([makeFieldExtension(legacyField)]);

    const { result, rerender } = renderWizardHarness({
      rawState: makeRawState({ projectScope: 'project-1' }),
    });

    // Existing lifecycle: initialization on mount, then a user edit
    await waitFor(() =>
      expect(result.current.reducerState.initialValues).toEqual({ legacy: 'initial' }),
    );
    act(() => {
      result.current.dispatch({
        type: 'setFieldData',
        payload: { id: 'legacy', data: 'user-value' },
      });
    });
    expect(result.current.reducerState.fieldValues).toEqual({ legacy: 'user-value' });

    rerender({ rawState: makeRawState({ projectScope: 'project-2' }) });

    await waitFor(() => expect(result.current.reducerState.fieldValues).toEqual({}));
    // Re-initialized from the new dependencies, as before
    expect(result.current.reducerState.initialValues).toEqual({ legacy: 'initial' });
  });

  it('should not cache initialization writes for resolver fields, including loader-originated inits', async () => {
    const fieldA = makeResolverField('a/modelServer', { stateKey: 'modelServer' });
    mockExtensions([makeFieldExtension(fieldA)]);

    const { result } = renderWizardHarness({
      rawState: makeRawState(),
      externalDataMap: { 'a/modelServer': { data: [aTemplate], loaded: true } },
    });

    // Mount initialization is skipped: the resolver reads saved data and external data directly
    await waitFor(() => expect(result.current.wizard.state.modelServer).toBe(aTemplate));
    expect(result.current.reducerState.initialValues).toEqual({});
    expect(result.current.reducerState.fieldValues).toEqual({});

    // An init action routed through the wizard dispatch (e.g. from ExternalDataLoader) is dropped
    act(() => {
      result.current.wizard.dispatch({
        type: 'initFieldData',
        payload: { field: fieldA, externalData: { data: [aTemplate], loaded: true } },
      });
    });
    expect(result.current.reducerState.initialValues).toEqual({});
  });

  it('should re-resolve the effective value when external data changes, without writing field state', () => {
    const fieldA = makeResolverField('a/modelServer', { stateKey: 'modelServer' });
    mockExtensions([makeFieldExtension(fieldA)]);

    const { result, rerender } = renderWizardHarness({
      rawState: makeRawState(),
      externalDataMap: { 'a/modelServer': { data: [aTemplate], loaded: true } },
    });

    act(() => {
      result.current.dispatch({
        type: 'setFieldIntent',
        payload: { fieldId: 'a/modelServer', data: { selectionName: 'a-template' } },
      });
    });
    expect(result.current.wizard.state.modelServer).toBe(aTemplate);

    rerender({
      rawState: makeRawState(),
      externalDataMap: { 'a/modelServer': { data: [refreshedATemplate], loaded: true } },
    });
    expect(result.current.wizard.state.modelServer).toBe(refreshedATemplate);
    expect(result.current.reducerState.fieldValues).toEqual({});

    // A pending load is not a settled no-match: no stale value is published
    rerender({
      rawState: makeRawState(),
      externalDataMap: { 'a/modelServer': { data: [], loaded: false } },
    });
    expect('modelServer' in result.current.wizard.state).toBe(false);
  });
});
