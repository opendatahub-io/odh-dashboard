import { z } from 'zod';
import type {
  ResourcesValidationResult,
  UncheckedAssemblyResources,
} from '@odh-dashboard/model-serving/extension-points/deployment-wizard';
import type { LLMdDeployment, LLMInferenceServiceKind } from '../types';

// Mirrors LLMInferenceServiceKind (../types) for the properties the wizard reads. Objects pass
// through unknown properties, so anything else added in YAML is kept and not checked.
const quantity = z.union([z.string(), z.number()]);
const resourceList = z
  .object({
    cpu: quantity.optional(),
    // Kubernetes accepts a number, but the wizard reads memory as a string (e.g. `1Gi`)
    memory: z.union([z.string(), z.number().transform(String)]).optional(),
  })
  .catchall(quantity);

const containerSchema = z
  .object({
    name: z.string(),
    image: z.string().optional(),
    args: z.array(z.string()).optional(),
    // EnvironmentVariable: a value, a valueFrom, or neither (an empty value), never both
    env: z
      .array(
        z.union(
          [
            z
              .object({
                name: z.string(),
                value: z.union([z.string(), z.number()]),
                valueFrom: z.undefined(),
              })
              .passthrough(),
            z
              .object({ name: z.string(), valueFrom: z.record(z.unknown()), value: z.undefined() })
              .passthrough(),
            z
              .object({ name: z.string(), value: z.undefined(), valueFrom: z.undefined() })
              .passthrough(),
          ],
          {
            errorMap: () => ({
              message: 'Expected a name, and a value or a valueFrom but not both',
            }),
          },
        ),
      )
      .optional(),
    resources: z
      .object({
        requests: resourceList.optional(),
        limits: resourceList.optional(),
        claims: z.array(z.object({ name: z.string() }).passthrough()).optional(),
      })
      .passthrough()
      .optional(),
  })
  .passthrough();

const llmInferenceServiceSchema: z.ZodType<LLMInferenceServiceKind, z.ZodTypeDef, unknown> = z
  .object({
    apiVersion: z.string(),
    kind: z.literal('LLMInferenceService'),
    metadata: z
      .object({
        name: z.string(),
        namespace: z.string(),
        annotations: z.record(z.string()).optional(),
        labels: z.record(z.string()).optional(),
      })
      .passthrough(),
    spec: z
      .object({
        baseRefs: z.array(z.object({ name: z.string().optional() }).passthrough()).optional(),
        model: z.object({ uri: z.string(), name: z.string().optional() }).passthrough(),
        replicas: z.number().optional(),
        router: z
          .object({
            gateway: z
              .object({
                refs: z
                  .array(
                    z
                      .object({ name: z.string().optional(), namespace: z.string().optional() })
                      .passthrough(),
                  )
                  .optional(),
              })
              .passthrough()
              .optional(),
            route: z.object({}).passthrough().optional(),
            scheduler: z.object({}).passthrough().optional(),
          })
          .passthrough()
          .optional(),
        template: z
          .object({
            serviceAccountName: z.string().optional(),
            containers: z.array(containerSchema).optional(),
            imagePullSecrets: z.array(z.object({ name: z.string() }).passthrough()).optional(),
            resourceClaims: z.array(z.object({ name: z.string() }).passthrough()).optional(),
          })
          .passthrough()
          .optional(),
      })
      .passthrough(),
  })
  .passthrough();

/** `['spec', 'template', 'containers', 0, 'args']` → `spec.template.containers[0].args` */
const formatPath = (path: (string | number)[]): string =>
  path.reduce<string>(
    (acc, part) => (typeof part === 'number' ? `${acc}[${part}]` : acc ? `${acc}.${part}` : part),
    '',
  );

/**
 * Parses the LLMInferenceService from unchecked input (the YAML editor), so the extract functions
 * and form assembly only ever see the shape they rely on. Only the model is editable in YAML today.
 */
export const validateResources = ({
  model,
}: UncheckedAssemblyResources): ResourcesValidationResult<LLMdDeployment> => {
  const result = llmInferenceServiceSchema.safeParse(model);
  return result.success
    ? { success: true, resources: { model: result.data } }
    : {
        success: false,
        errors: result.error.issues.map((issue) =>
          issue.path.length > 0 ? `${formatPath(issue.path)}: ${issue.message}` : issue.message,
        ),
      };
};
