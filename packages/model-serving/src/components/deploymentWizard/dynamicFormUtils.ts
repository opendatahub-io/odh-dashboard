import React from 'react';
import { useResolvedExtensions } from '@odh-dashboard/plugin-core';
import type { RecursivePartial } from '@odh-dashboard/foundation';
import type { ExternalDataMap } from './ExternalDataLoader';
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

export const useActiveFields = (
  formData: RecursivePartial<WizardFormData['state']>,
): WizardField<unknown>[] => {
  const [extensions] = useResolvedExtensions(isWizardFieldExtension);

  return React.useMemo(() => {
    return extensions
      .filter((ext) => ext.properties.field.isActive(formData))
      .map((ext) => ext.properties.field);
  }, [extensions, formData]);
};

export const getFieldDependencies = (
  field: WizardField<unknown>,
  formData: WizardFormData['state'],
  initialData?: InitialWizardFormData,
): Record<string, unknown> => {
  return field.reducerFunctions.resolveDependencies?.(formData, initialData) ?? {};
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
    let effectiveValue: unknown;
    try {
      effectiveValue = field.reducerFunctions.resolveEffectiveValue?.({
        storedIntent: fieldIntents[field.id],
        existingFieldData: initialData?.[stateKey],
        dependencies: getFieldDependencies(field, rawState, initialData),
        externalData: externalDataMap[field.id],
      });
    } catch (error) {
      // eslint-disable-next-line no-console
      console.error(`Error resolving effective value for ${field.id}:`, error);
      effectiveValue = undefined;
    }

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
