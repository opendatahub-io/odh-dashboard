import React from 'react';
import { isEqual } from 'lodash-es';
import type { ExternalDataMap } from './ExternalDataLoader';
import {
  getFieldDependencies,
  getStateKey,
  resolveWizardFieldState,
  type ResolvedWizardField,
  useWizardFields,
} from './dynamicFormUtils';
import { hasResolveEffectiveValue } from '../../shared/types/form-data';
import type {
  InitialWizardFormData,
  WizardField,
  WizardFormData,
  WizardStateOverrides,
} from '../../shared/types/form-data';

///// Field type stuff

export type WizardFormState = WizardFormData['state'];

////// Reducer stuff

type WizardFieldReducerState = {
  fieldValues: Record<string, unknown>;
  initialValues: Record<string, unknown>;
  /**
   * Raw user intent for resolver fields, keyed by field id — never by state key, so fields
   * sharing a slot (e.g. kserve and llmd-serving both writing `modelServer`) cannot read
   * each other's intent when the active method switches. Private to the wizard: only the
   * resolved effective values are published into form state.
   */
  fieldIntents: Record<string, unknown>;
};

export type WizardFormAction<Field extends WizardField<unknown> = WizardField<unknown>> =
  | {
      type: 'setFieldData';
      payload: {
        id: string;
        data: unknown;
      };
    }
  | {
      /** Stores raw intent for a resolver field; the effective value is derived at read time. */
      type: 'setFieldIntent';
      payload: {
        fieldId: string;
        data: unknown;
      };
    }
  | {
      type: 'clearFieldData';
      payload: {
        id: string;
      };
    }
  | {
      /** Clears a single field's intent when it deactivates or its reset predicate fires. */
      type: 'clearFieldIntent';
      payload: {
        fieldId: string;
      };
    }
  | {
      type: 'initFieldData';
      payload: {
        field: Field;
        existingFieldData?: unknown;
        externalData?: ReturnType<NonNullable<Field['externalDataHook']>>;
        dependencies?: Record<string, unknown>;
      };
    };

/**
 * The reducer manages field values alongside tracked initial values, enabling
 * dirty detection without external refs.
 *
 * - `setFieldData` — sets a field's UI state (marks it dirty vs its initial value)
 * - `setFieldIntent` — stores raw intent for resolver fields (their effective value is derived at read time)
 * - `clearFieldData` — removes a single field's state
 * - `clearFieldIntent` — removes a single field's intent
 * - `initFieldData` — initializes a field's state (separately from `setFieldData` to avoid dirty detection)
 *
 * To re-initialize the whole form (e.g. from YAML), remount it with new initial data.
 */
export const wizardFormReducer = (
  state: WizardFieldReducerState,
  action: WizardFormAction,
): WizardFieldReducerState => {
  switch (action.type) {
    case 'setFieldData':
      return {
        ...state,
        fieldValues: { ...state.fieldValues, [action.payload.id]: action.payload.data },
      };
    case 'setFieldIntent':
      return {
        ...state,
        fieldIntents: { ...state.fieldIntents, [action.payload.fieldId]: action.payload.data },
      };
    case 'clearFieldData': {
      const newFieldValues = { ...state.fieldValues };
      const newInitialValues = { ...state.initialValues };
      delete newFieldValues[action.payload.id];
      delete newInitialValues[action.payload.id];

      return {
        fieldValues: newFieldValues,
        initialValues: newInitialValues,
        fieldIntents: state.fieldIntents,
      };
    }
    case 'clearFieldIntent': {
      if (!(action.payload.fieldId in state.fieldIntents)) {
        return state;
      }
      const newFieldIntents = { ...state.fieldIntents };
      delete newFieldIntents[action.payload.fieldId];

      return { ...state, fieldIntents: newFieldIntents };
    }
    case 'initFieldData': {
      const { field, existingFieldData, externalData, dependencies } = action.payload;

      const initialValue = field.reducerFunctions.getInitialFieldData(
        existingFieldData,
        externalData?.data,
        dependencies ?? {},
      );

      return {
        ...state,
        initialValues: {
          ...state.initialValues,
          [getStateKey(field)]: initialValue,
        },
      };
    }
    default:
      return state;
  }
};

///// Hooks

export type UseDeploymentWizardReducerResult = {
  state: WizardFormState;
  dispatch: React.Dispatch<WizardFormAction>;
  fields: WizardField<unknown>[];
  externalDataLoaded: boolean;
  computedOverrides: WizardStateOverrides;
};

/**
 * Hook that manages dynamic wizard field state from extensions.
 *
 * The state flow is:
 * - `fields` is computed from the merged `formState` and returns the `isActive` fields
 *   (resolver fields activate against the raw state; dependent fields against the resolved
 *   snapshot, so a field reading a resolved selection — e.g. kserve's timeout via
 *   `modelServer.data.selection` — stays visible)
 * - External data is loaded for active fields (via ExternalDataLoader)
 *   - Mounts a dynamic hook via HookNotify
 * - When field is initialized, initFieldData calculates the initial value based on its dependencies and external data
 * - When a field's dependencies change, initFieldData is called again to recalculate the initial value
 *   - This is done with a prevRef to the formState to compare dependencies
 * - When a field is removed from the form, clearFieldData is called to remove the field's state
 * - Resolver fields opt out of the cached-value flow: they store intent only, and their
 *   effective value is derived at read time from current dependencies and external data
 *
 * @param formState - Reducer state + field hooks state
 * @param dispatch - Dispatch function from the reducer
 * @param externalDataMap - External data loaded by ExternalDataLoader
 * @param initialData - Initial data for pre-populating fields (e.g., when editing an existing deployment)
 * @param fieldIntents - Raw intent map from the reducer state, keyed by field id
 */
export const useDeploymentWizardReducer = (
  formState: WizardFormState,
  dispatch: React.Dispatch<WizardFormAction>,
  externalDataMap: ExternalDataMap = {},
  initialData?: InitialWizardFormData,
  fieldIntents: Record<string, unknown> = {},
  earlyField?: ResolvedWizardField,
): UseDeploymentWizardReducerResult => {
  const mergedStateRef = React.useRef(formState);
  mergedStateRef.current = formState;

  // Selector (resolver) fields activate against the raw merged state, so a field can never
  // gate its own resolution on the value it publishes
  const allFields = useWizardFields();
  const rawActiveFields = React.useMemo(
    () => allFields.filter((field) => field.isActive(formState)),
    [allFields, formState],
  );

  // The single resolved snapshot every consumer reads: raw state with resolver fields'
  // effective values published at their state keys
  const resolvedState = React.useMemo(
    () =>
      resolveWizardFieldState(
        formState,
        rawActiveFields,
        fieldIntents,
        externalDataMap,
        initialData,
        earlyField,
      ),
    [formState, rawActiveFields, fieldIntents, externalDataMap, initialData, earlyField],
  );

  // Dependent (non-resolver) fields activate against the effective snapshot: their
  // predicates read published values that the raw state no longer carries for resolver fields
  const activeFields = React.useMemo(
    () =>
      allFields.filter((field) =>
        hasResolveEffectiveValue(field)
          ? rawActiveFields.includes(field)
          : field.isActive(resolvedState),
      ),
    [allFields, rawActiveFields, resolvedState],
  );

  // Fill in current field context for init actions.
  const enhancedDispatch: React.Dispatch<WizardFormAction> = React.useCallback(
    (action) => {
      if (action.type === 'initFieldData') {
        const { field } = action.payload;
        if (hasResolveEffectiveValue(field)) {
          // Resolver fields skip cached initialization writes (including ones originating
          // in ExternalDataLoader): their resolver receives saved initial data and current
          // external data directly, so a cached value could only go stale
          return;
        }
        dispatch({
          ...action,
          payload: {
            ...action.payload,
            existingFieldData:
              action.payload.existingFieldData ?? initialData?.[getStateKey(field)],
            dependencies:
              action.payload.dependencies ??
              getFieldDependencies(field, mergedStateRef.current, initialData),
          },
        });
      } else {
        dispatch(action);
      }
    },
    [dispatch, initialData],
  );

  const prevActiveFields = React.useRef<WizardField<unknown>[]>([]);
  const prevMergedState = React.useRef<WizardFormState>(formState);

  React.useEffect(() => {
    for (const prevField of prevActiveFields.current) {
      const isGone = !activeFields.some((f) => f.id === prevField.id);
      if (isGone) {
        dispatch({ type: 'clearFieldData', payload: { id: getStateKey(prevField) } });
        // Clear the deactivated field's own intent; fields sharing its state key keep theirs
        dispatch({ type: 'clearFieldIntent', payload: { fieldId: prevField.id } });
      }
    }

    for (const field of activeFields) {
      const isNew = !prevActiveFields.current.some((f) => f.id === field.id);

      const dependencies = getFieldDependencies(field, formState, initialData);
      const prevDependencies = getFieldDependencies(field, prevMergedState.current, initialData);
      const isDependenciesChanged = !isEqual(dependencies, prevDependencies);

      if (isNew || isDependenciesChanged) {
        if (
          isDependenciesChanged &&
          field.shouldResetOnDependencyChange &&
          field.shouldResetOnDependencyChange(prevDependencies, dependencies)
        ) {
          dispatch({ type: 'clearFieldData', payload: { id: getStateKey(field) } });
          dispatch({ type: 'clearFieldIntent', payload: { fieldId: field.id } });
        }
        if (!hasResolveEffectiveValue(field)) {
          dispatch({
            type: 'initFieldData',
            payload: {
              field,
              existingFieldData: initialData?.[getStateKey(field)],
              externalData: field.id in externalDataMap ? externalDataMap[field.id] : undefined,
              dependencies,
            },
          });
        }
      }
    }

    prevActiveFields.current = activeFields;
    prevMergedState.current = formState;
  }, [activeFields, dispatch, externalDataMap, initialData, formState]);

  const computedOverrides = React.useMemo((): WizardStateOverrides => {
    let overrides: WizardStateOverrides = {};
    for (const field of activeFields) {
      const storedValue: unknown = resolvedState[getStateKey(field)];
      if (storedValue == null) {
        continue;
      }
      // Resolver fields publish effective values directly; getFieldData stays legacy-only
      const effectiveValue: unknown = hasResolveEffectiveValue(field)
        ? storedValue
        : field.reducerFunctions.getFieldData?.(storedValue, resolvedState) ?? storedValue;
      const fieldOverrides = field.reducerFunctions.getFieldOverrides?.(
        effectiveValue,
        resolvedState,
      );
      if (fieldOverrides) {
        overrides = { ...overrides, ...fieldOverrides };
      }
    }
    return overrides;
  }, [activeFields, resolvedState]);

  return React.useMemo(
    () => ({
      state: resolvedState,
      dispatch: enhancedDispatch,
      fields: activeFields,
      externalDataLoaded: true,
      computedOverrides,
    }),
    [resolvedState, enhancedDispatch, activeFields, computedOverrides],
  );
};
