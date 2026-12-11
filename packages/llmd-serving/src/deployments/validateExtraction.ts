import { isPVCUri } from '@odh-dashboard/model-serving/shared';
import {
  getModelLocationConnectionName,
  getModelLocationUri,
  hasNamedModelConfigReference,
} from './model';
import type { LLMdDeployment } from '../types';

/**
 * Validates an LLMD deployment for configurations that don't map to
 * a specific extract function but can't be represented in the wizard form.
 *
 * @returns Array of error messages describing unsupported configurations
 */
export const validateExtraction = (deployment: LLMdDeployment): string[] => {
  const errors: string[] = [];

  const { template } = deployment.model.spec;

  if (template?.containers && template.containers.length > 1) {
    errors.push(
      `Multiple containers (${template.containers.length}) are configured. The wizard form only supports a single main container.`,
    );
  }

  const uri = getModelLocationUri(deployment.model);
  if (!(uri && isPVCUri(uri)) && !getModelLocationConnectionName(deployment.model)) {
    if (uri?.trim()) {
      errors.push('A direct model URI without a connection can be edited in YAML.');
    } else if (hasNamedModelConfigReference(deployment.model.spec.baseRefs)) {
      errors.push('A model location inherited from a configuration can be edited in YAML.');
    } else {
      errors.push('No model location could be read from this deployment.');
    }
  }

  return errors;
};
