import { z } from 'zod';
import { getModelLocationUri, hasNamedModelConfigReference } from './model';
import type { LLMInferenceServiceKind } from '../types';

const modelLocationSchema = z.object({
  model: z.object({ uri: z.string(), name: z.string().optional() }).optional(),
  baseRefs: z.array(z.object({ name: z.string().optional() })).optional(),
});

export const assertLLMdModelLocationShape = ({ spec }: { spec?: unknown }): void => {
  const result = modelLocationSchema.safeParse(spec);
  if (!result.success) {
    const details = result.error.issues
      .map((issue) => `${['spec', ...issue.path].join('.')}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid Kubernetes resource YAML: ${details}`);
  }
};

export const assertLLMdModelSource = (
  model: LLMInferenceServiceKind,
  hasConnection: boolean,
): void => {
  if (
    !getModelLocationUri(model)?.trim() &&
    !hasConnection &&
    !hasNamedModelConfigReference(model.spec.baseRefs)
  ) {
    throw new Error(
      'Provide a model URI, a connection, or a configuration reference that supplies the model location.',
    );
  }
};
