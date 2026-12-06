import { z } from 'zod';
import type {
  ResourcesValidationResult,
  UncheckedAssemblyResources,
} from '@odh-dashboard/model-serving/extension-points/deployment-wizard';
import {
  containerSchema,
  namedReferenceSchema,
  namespacedMetadataSchema,
  nodeSelectorSchema,
  tolerationSchema,
} from '@odh-dashboard/model-serving/shared/utils/kubernetesSchemas';
import { parseDroppingInvalid } from '@odh-dashboard/model-serving/shared/utils/parseDroppingInvalid';
import type { LLMdDeployment, LLMInferenceServiceKind } from '../types';

// Mirrors LLMInferenceServiceKind (../types) for the properties the wizard reads. Objects pass
// through unknown properties, so anything else added in YAML is kept and not checked.
const llmInferenceServiceSchema: z.ZodType<LLMInferenceServiceKind, z.ZodTypeDef, unknown> = z
  .object({
    apiVersion: z.string(),
    kind: z.literal('LLMInferenceService'),
    metadata: namespacedMetadataSchema,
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
            imagePullSecrets: z.array(namedReferenceSchema).optional(),
            resourceClaims: z.array(namedReferenceSchema).optional(),
            // Not on LLMInferenceServiceKind: the hardware profile reads these two by path (see
            // LLMD_INFERENCE_SERVICE_HARDWARE_PROFILE_PATHS)
            tolerations: z.array(tolerationSchema).optional(),
            nodeSelector: nodeSelectorSchema.optional(),
          })
          .passthrough()
          .optional(),
      })
      .passthrough(),
  })
  .passthrough();

/**
 * Parses the LLMInferenceService from unchecked input (the YAML editor), so the extract functions
 * and form assembly only ever see the shape they rely on. Properties that fail the schema are
 * dropped and listed, next to what's wrong with them as written (the YAML isn't submitted without
 * them); it only fails when the resource can't do without them (e.g. the model URI). Only the
 * model is editable in YAML today.
 */
export const validateResources = ({
  model,
}: UncheckedAssemblyResources): ResourcesValidationResult<LLMdDeployment> => {
  const result = parseDroppingInvalid(llmInferenceServiceSchema, model);
  return result.success
    ? {
        success: true,
        resources: { model: result.data },
        ...(result.dropped.length > 0 && { dropped: result.dropped, errors: result.errors }),
      }
    : result;
};
