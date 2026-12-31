import React from 'react';
import { modelServerSelectFieldSchema } from './ModelServerTemplateSelectField';
import { getStateKey, resolveWizardFieldValue, useWizardFields } from '../dynamicFormUtils';
import type { ExternalDataMap } from '../ExternalDataLoader';
import type { InitialWizardFormData, WizardFormData } from '../../../shared/types/form-data';

const effectiveModelServerSchema = modelServerSelectFieldSchema.partial({ selection: true });

/** Resolve the selection before the external-route, token and strategy hooks need it. */
export const useResolvedModelServer = (
  inputs: Partial<WizardFormData['state']>,
  fieldIntents: Record<string, unknown>,
  externalDataMap: ExternalDataMap,
  initialData?: InitialWizardFormData,
): { fieldId: string; value: WizardFormData['state']['modelServer'] } | undefined => {
  const fields = useWizardFields();
  return React.useMemo(() => {
    const field = fields.findLast(
      (candidate) =>
        getStateKey(candidate) === 'modelServer' &&
        candidate.reducerFunctions.resolveEffectiveValue &&
        candidate.reducerFunctions.resolveEffectiveDependencies &&
        candidate.isActive(inputs),
    );
    if (!field) {
      return undefined;
    }
    const dependencies =
      field.reducerFunctions.resolveEffectiveDependencies?.(inputs, initialData) ?? {};
    const effective = resolveWizardFieldValue(
      field,
      dependencies,
      fieldIntents,
      externalDataMap,
      initialData,
    );
    // Validate the erased extension output once, then publish the same value to the wizard.
    const parsed = effectiveModelServerSchema.safeParse(
      typeof effective === 'object' && effective !== null && 'data' in effective
        ? effective.data
        : undefined,
    );
    return { fieldId: field.id, value: parsed.success ? { data: parsed.data } : undefined };
  }, [inputs, fields, fieldIntents, externalDataMap, initialData]);
};
