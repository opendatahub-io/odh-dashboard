import { omit } from 'lodash-es';
import { z } from 'zod';

// Schemas for the Kubernetes shapes serving resources have in common, for a platform's
// `validateResources` to build its resource schema from. They mirror K8sResourceCommon and the
// types in `@odh-dashboard/k8s-core` for the properties the wizard reads. Objects pass through
// unknown properties, so anything else added in YAML is kept and not checked.

/** A reference by name, e.g. an image pull secret or a resource claim */
export const namedReferenceSchema = z.object({ name: z.string() }).passthrough();

const ownerReferenceSchema = z
  .object({
    apiVersion: z.string(),
    kind: z.string(),
    name: z.string(),
    uid: z.string(),
    controller: z.boolean().optional(),
    blockOwnerDeletion: z.boolean().optional(),
  })
  .passthrough();

// Kubernetes reads a null creationTimestamp as unset, and a resource that was written out before
// it was created has one (e.g. by `kubectl create --dry-run -o yaml`). It says nothing, so it's
// left out without a message. Needs to be done before zod to not surface this recoverable error
const withoutNullCreationTimestamp = (metadata: unknown): unknown =>
  typeof metadata === 'object' &&
  metadata !== null &&
  'creationTimestamp' in metadata &&
  metadata.creationTimestamp === null
    ? omit(metadata, 'creationTimestamp')
    : metadata;

/** K8sResourceCommon's metadata, of a resource that has a name and a namespace */
export const namespacedMetadataSchema = z.preprocess(
  withoutNullCreationTimestamp,
  z
    .object({
      name: z.string(),
      namespace: z.string(),
      annotations: z.record(z.string()).optional(),
      labels: z.record(z.string()).optional(),
      clusterName: z.string().optional(),
      creationTimestamp: z.string().optional(),
      deletionGracePeriodSeconds: z.number().optional(),
      deletionTimestamp: z.string().optional(),
      finalizers: z.array(z.string()).optional(),
      generateName: z.string().optional(),
      generation: z.number().optional(),
      managedFields: z.array(z.unknown()).optional(),
      ownerReferences: z.array(ownerReferenceSchema).optional(),
      resourceVersion: z.string().optional(),
      uid: z.string().optional(),
    })
    .passthrough(),
);

const quantitySchema = z.union([z.string(), z.number()]);

const resourceListSchema = z
  .object({
    cpu: quantitySchema.optional(),
    // Kubernetes accepts a number, but the wizard reads memory as a string (e.g. `1Gi`)
    memory: z.union([z.string(), z.number().transform(String)]).optional(),
  })
  .catchall(quantitySchema);

/** ContainerResources */
export const containerResourcesSchema = z
  .object({
    requests: resourceListSchema.optional(),
    limits: resourceListSchema.optional(),
    claims: z.array(namedReferenceSchema).optional(),
  })
  .passthrough();

// Kubernetes allows an empty value next to a valueFrom, and only uses the valueFrom. It says
// nothing, so it's left out without a message instead of failing the environment variable
// `unknown` used because this is raw-unsafe yaml. Needs to be done before zod to not surface this
// recoverable error
const withoutEmptyValueNextToValueFrom = (envVar: unknown): unknown =>
  typeof envVar === 'object' &&
  envVar !== null &&
  'value' in envVar &&
  envVar.value === '' &&
  'valueFrom' in envVar &&
  typeof envVar.valueFrom === 'object' &&
  envVar.valueFrom !== null
    ? omit(envVar, 'value')
    : envVar;

/**
 * EnvironmentVariable: a value, a valueFrom, or neither (an empty value), never both. YAML reads
 * an unquoted `true` or an empty `value:` as something other than a string.
 */
export const containerEnvVarSchema = z.preprocess(
  withoutEmptyValueNextToValueFrom,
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
      z.object({ name: z.string(), value: z.undefined(), valueFrom: z.undefined() }).passthrough(),
    ],
    {
      errorMap: () => ({
        message: 'Expected a name, with either a value (a string or a number) or a valueFrom',
      }),
    },
  ),
);

/** PodContainer, of which only the name is required */
export const containerSchema = z
  .object({
    name: z.string(),
    image: z.string().optional(),
    args: z.array(z.string()).optional(),
    env: z.array(containerEnvVarSchema).optional(),
    resources: containerResourcesSchema.optional(),
  })
  .passthrough();

/** Toleration, except that the key is optional: Kubernetes allows a toleration without one */
export const tolerationSchema = z
  .object({
    key: z.string().optional(),
    operator: z.string().optional(),
    value: z.string().optional(),
    effect: z.string().optional(),
    tolerationSeconds: z.number().optional(),
  })
  .passthrough();

/** NodeSelector */
export const nodeSelectorSchema = z.record(z.string());
