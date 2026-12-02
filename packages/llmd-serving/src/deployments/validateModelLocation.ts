import { z } from 'zod';

const modelLocationSchema = z.object({
  model: z.object({ uri: z.string(), name: z.string().optional() }).optional(),
  baseRefs: z.array(z.object({ name: z.string().optional() })).optional(),
});

export const validateLLMdModelLocation = ({ spec }: { spec?: unknown }): Error | undefined => {
  const result = modelLocationSchema.safeParse(spec);
  if (!result.success) {
    const details = result.error.issues
      .map((issue) => `${['spec', ...issue.path].join('.')}: ${issue.message}`)
      .join('; ');
    return new Error(`Invalid Kubernetes resource YAML: ${details}`);
  }
  return undefined;
};
