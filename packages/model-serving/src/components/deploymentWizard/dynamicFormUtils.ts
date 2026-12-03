import React from 'react';
import { isEqual } from 'lodash-es';
import { useResolvedExtensions } from '@odh-dashboard/plugin-core';
import type { RecursivePartial } from '@odh-dashboard/foundation';
import type { ExternalDataMap } from './ExternalDataLoader';
import { modelServerSelectFieldSchema } from './fields/ModelServerTemplateSelectField';
import {
  hasResolveEffectiveValue,
  type DeploymentWizardFieldOverride,
  type InitialWizardFormData,
  type WizardField,
  type WizardFormData,
} from '../../shared/types/form-data';
import {
  isDeploymentWizardFieldOverrideExtension,
  isWizardFieldExtension,
} from '../../../extension-points/deployment-wizard';

export const useWizardFieldOverrides = <T extends DeploymentWizardFieldOverride>(
  predicate: (field: DeploymentWizardFieldOverride) => field is T,
  formData?: RecursivePartial<WizardFormData['state']>,
): T[] => {
  const [extensions] = useResolvedExtensions(isDeploymentWizardFieldOverrideExtension);

  return React.useMemo(() => {
    const active = extensions
      .filter((ext) => ext.properties.field.isActive(formData ?? {}))
      .toSorted((a, b) => a.uid.localeCompare(b.uid))
      .map((ext) => ext.properties.field)
      .filter(predicate);

    const forced = active.filter((field) => 'forced' in field && field.forced);
    if (forced.length > 1) {
      // eslint-disable-next-line no-console
      console.error(
        `Multiple forced overrides detected for field "${forced[0].id}" (${forced.length} found). Using the first match.`,
      );
    }
    if (forced.length > 0) {
      return [forced[0]];
    }
    return active;
  }, [extensions, predicate, formData]);
};

/**
 * Every registered wizard field, before activation filtering.
 */
export const useWizardFields = (): WizardField<unknown>[] => {
  const [extensions] = useResolvedExtensions(isWizardFieldExtension);

  return React.useMemo(() => extensions.map((ext) => ext.properties.field), [extensions]);
};

export const useActiveFields = (
  formData: RecursivePartial<WizardFormData['state']>,
): WizardField<unknown>[] => {
  const fields = useWizardFields();

  return React.useMemo(() => {
    return fields.filter((field) => field.isActive(formData));
  }, [fields, formData]);
};

export const getFieldDependencies = (
  field: WizardField<unknown>,
  formData: WizardFormData['state'],
  initialData?: InitialWizardFormData,
): Record<string, unknown> => {
  const { resolveEffectiveDependencies, resolveDependencies } = field.reducerFunctions;
  return (resolveEffectiveDependencies ?? resolveDependencies)?.(formData, initialData) ?? {};
};

const getScopedExternalData = (
  field: WizardField<unknown>,
  entry: ExternalDataMap[string] | undefined,
  dependencies: Record<string, unknown>,
): ExternalDataMap[string] | undefined => {
  if (entry === undefined) {
    return undefined;
  }
  // Entries without a recorded snapshot (e.g. assembled outside the loader) are trusted as current
  if (entry.dependencies === undefined) {
    return entry;
  }
  const scopeOf = (deps: Record<string, unknown>): Record<string, unknown> =>
    field.externalDataScope ? field.externalDataScope(deps) : deps;
  return isEqual(scopeOf(entry.dependencies), scopeOf(dependencies)) ? entry : undefined;
};

/**
 * Publishes the effective wizard state for every consumer (UI, validation, Review, submit).
 *
 * Raw/effective split: fields that opt into resolution keep only raw user intent — keyed by
 * field id, so fields sharing a state key never read each other's intent — and their
 * published value is derived here, once, from the current external data and dependencies.
 * Deriving at read time is what keeps an automatic selection from going stale: when the
 * candidate list, project or dependencies change, the next read resolves against them
 * without a repair dispatch.
 *
 * Resolvers run against the raw merged state, never against this snapshot, so a resolver's
 * own published value can never feed back into its dependency inputs.
 *
 * Candidate data is scoped to the inputs it was loaded under: each external-data entry
 * records the dependency snapshot of its load, and an entry from other inputs — e.g. the
 * previous project's list, still present while the new load is pending — is withheld rather
 * than resolved against.
 *
 * @param rawState - Raw merged form state (field hooks + reducer values, pre-resolution)
 * @param activeFields - Fields active for the raw state
 * @param fieldIntents - Private intent map keyed by field id
 * @param externalDataMap - External data loaded by ExternalDataLoader, keyed by field id
 * @param initialData - Saved edit/YAML initial data
 * @returns The state with resolver fields' effective values published at their state keys
 */
export const resolveWizardFieldState = (
  rawState: WizardFormData['state'],
  activeFields: WizardField<unknown>[],
  fieldIntents: Record<string, unknown>,
  externalDataMap: ExternalDataMap,
  initialData?: InitialWizardFormData,
): WizardFormData['state'] => {
  const resolverFields = activeFields.filter(hasResolveEffectiveValue);
  if (resolverFields.length === 0) {
    return rawState;
  }

  const resolvedState: WizardFormData['state'] = { ...rawState };
  for (const field of resolverFields) {
    const stateKey = getStateKey(field);
    const dependencies = getFieldDependencies(field, rawState, initialData);
    const effectiveValue = field.reducerFunctions.resolveEffectiveValue?.({
      storedIntent: fieldIntents[field.id],
      existingFieldData: initialData?.[stateKey],
      dependencies,
      externalData: getScopedExternalData(field, externalDataMap[field.id], dependencies),
    });

    if (effectiveValue === undefined) {
      // "No settled value": drop the key rather than reuse the raw value stored there —
      // the state key is shared between methods and may hold another field's data
      delete resolvedState[stateKey];
    } else {
      resolvedState[stateKey] = effectiveValue;
    }
  }
  return resolvedState;
};

/**
 * Determines where in the form state a field's data is stored.
 *
 * The stateKey allows multiple platform-specific fields to share the same form slot.
 * For example, kserve and llmd-serving both manage the "modelServer" form field
 * but with different implementations:
 * - kserve field: { id: 'kserve/modelServer', stateKey: 'modelServer' }
 * - llmd field: { id: 'llmd/modelServer', stateKey: 'modelServer' }
 *
 * Both store their data at state.modelServer, and only the active field is used
 * based on the isActive() predicate.
 *
 * @param field The wizard field to get the form id for
 * @returns The stateKey if explicitly set, otherwise falls back to the field's id
 *
 * @example
 * // Platform-specific field sharing a form slot
 * const kserveField = {
 *   id: 'kserve/modelServer',
 *   stateKey: 'modelServer',  // Shares slot with other platform fields
 *   // ...
 * };
 * getStateKey(kserveField); // Returns 'modelServer'
 *
 * @example
 * // Standard field without shared slot
 * const standardField = {
 *   id: 'externalRoute',
 *   // stateKey not set
 * };
 * getStateKey(standardField); // Returns 'externalRoute'
 */
export const getStateKey = (field: WizardField<unknown>): string => {
  return field.stateKey ?? field.id;
};

/**
 * Early read-time resolution for consumers that run before the reducer publishes its
 * snapshot: the field hooks whose activation or visibility follows a resolved selection
 * (external route, token auth, deployment strategy). Selector fields resolve from the same
 * raw inputs the reducer uses, so this never feeds a resolver's own output back to it — but
 * the raw state it is given must cover every selector's activation and dependency inputs
 * (method, model type, format, project, hardware profile).
 */
const effectiveModelServerSchema = modelServerSelectFieldSchema.partial({ selection: true });

export const useResolvedModelServer = (
  rawState: Partial<WizardFormData['state']>,
  fieldIntents: Record<string, unknown>,
  externalDataMap: ExternalDataMap,
  initialData?: InitialWizardFormData,
): WizardFormData['state']['modelServer'] => {
  const fields = useWizardFields();
  return React.useMemo(() => {
    const selectors = fields.filter(
      (field) =>
        hasResolveEffectiveValue(field) &&
        getStateKey(field) === 'modelServer' &&
        field.isActive(rawState),
    );
    // These selectors depend only on model-deployment inputs, not the advanced hooks
    // that need their selection. The full state is assembled after those hooks run.
    return selectors.reduce<WizardFormData['state']['modelServer']>((value, field) => {
      const { resolveEffectiveValue, resolveEffectiveDependencies } = field.reducerFunctions;
      if (!resolveEffectiveDependencies) {
        return value;
      }
      const dependencies = resolveEffectiveDependencies(rawState, initialData);
      // The feature contract uses an erased field type. Narrow the shared model-server value
      // using its public schema instead of assuming every extension returns that shape.
      const effective = resolveEffectiveValue?.({
        storedIntent: fieldIntents[field.id],
        existingFieldData: initialData?.modelServer,
        dependencies,
        externalData: getScopedExternalData(field, externalDataMap[field.id], dependencies),
      });
      if (typeof effective !== 'object' || effective === null || !('data' in effective)) {
        return undefined;
      }
      const parsed = effectiveModelServerSchema.safeParse(effective.data);
      return parsed.success ? { data: parsed.data } : undefined;
    }, rawState.modelServer);
  }, [rawState, fields, fieldIntents, externalDataMap, initialData]);
};
