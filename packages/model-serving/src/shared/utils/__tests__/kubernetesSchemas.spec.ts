import type { z } from 'zod';
import {
  containerEnvVarSchema,
  containerResourcesSchema,
  containerSchema,
  namedReferenceSchema,
  namespacedMetadataSchema,
  nodeSelectorSchema,
  tolerationSchema,
} from '../kubernetesSchemas';

/** The issues as `path: message`, or none when the value passes */
const issuesOf = (schema: z.ZodTypeAny, value: unknown): string[] => {
  const result = schema.safeParse(value);
  return result.success
    ? []
    : result.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`);
};

describe('namedReferenceSchema', () => {
  it('should require a name and keep other properties', () => {
    const reference = { name: 'gpu', resourceClaimTemplateName: 'gpu-template' };
    expect(namedReferenceSchema.parse(reference)).toStrictEqual(reference);
    expect(issuesOf(namedReferenceSchema, {})).toStrictEqual(['name: Required']);
  });
});

describe('namespacedMetadataSchema', () => {
  it('should accept the metadata of a resource from the cluster unchanged', () => {
    const metadata = {
      name: 'model',
      namespace: 'project',
      annotations: { 'openshift.io/display-name': 'Model' },
      labels: { 'opendatahub.io/dashboard': 'true' },
      creationTimestamp: '2026-01-01T00:00:00Z',
      finalizers: ['example.com/cleanup'],
      generation: 2,
      ownerReferences: [{ apiVersion: 'v1', kind: 'ConfigMap', name: 'owner', uid: '1' }],
      resourceVersion: '123',
      uid: 'abc',
      selfLink: '/not/modeled',
    };
    expect(namespacedMetadataSchema.parse(metadata)).toStrictEqual(metadata);
  });

  it('should leave out a null creationTimestamp, which Kubernetes reads as unset', () => {
    expect(
      namespacedMetadataSchema.parse({
        name: 'model',
        namespace: 'project',
        creationTimestamp: null,
        notModeled: true,
      }),
    ).toStrictEqual({ name: 'model', namespace: 'project', notModeled: true });
  });

  it('should report a creationTimestamp that is neither a string nor null', () => {
    expect(
      issuesOf(namespacedMetadataSchema, {
        name: 'model',
        namespace: 'project',
        creationTimestamp: 0,
      }),
    ).toStrictEqual(['creationTimestamp: Expected string, received number']);
  });

  it('should require a name and a namespace', () => {
    expect(issuesOf(namespacedMetadataSchema, {})).toStrictEqual([
      'name: Required',
      'namespace: Required',
    ]);
  });

  it('should report metadata that does not match by its path', () => {
    expect(
      issuesOf(namespacedMetadataSchema, {
        name: 'model',
        namespace: 'project',
        labels: { app: 1 },
        annotations: null,
        finalizers: 'not-a-list',
        ownerReferences: [{ kind: 'ConfigMap', name: 'owner', uid: '1' }],
      }),
    ).toStrictEqual([
      'annotations: Expected object, received null',
      'labels.app: Expected string, received number',
      'finalizers: Expected array, received string',
      'ownerReferences.0.apiVersion: Required',
    ]);
  });
});

describe('containerResourcesSchema', () => {
  it('should read a numeric memory quantity as a string and keep other quantities', () => {
    expect(
      containerResourcesSchema.parse({
        requests: { cpu: 1, memory: 1073741824, 'nvidia.com/gpu': 1 },
        limits: { cpu: '2', memory: '2Gi' },
        claims: [{ name: 'gpu' }],
      }),
    ).toStrictEqual({
      requests: { cpu: 1, memory: '1073741824', 'nvidia.com/gpu': 1 },
      limits: { cpu: '2', memory: '2Gi' },
      claims: [{ name: 'gpu' }],
    });
  });

  it('should report a quantity that is not a string or a number', () => {
    expect(issuesOf(containerResourcesSchema, { limits: { cpu: true } })).toStrictEqual([
      'limits.cpu: Invalid input',
    ]);
  });
});

describe('containerEnvVarSchema', () => {
  it.each([
    { name: 'A' },
    { name: 'A', value: 'a' },
    { name: 'A', value: 1 },
    { name: 'A', valueFrom: { secretKeyRef: { name: 'secret', key: 'key' } } },
  ])('should accept %j', (envVar) => {
    expect(containerEnvVarSchema.parse(envVar)).toStrictEqual(envVar);
  });

  it('should leave out an empty value next to a valueFrom, which Kubernetes allows', () => {
    const valueFrom = { secretKeyRef: { name: 'secret', key: 'key' } };
    expect(
      containerEnvVarSchema.parse({ name: 'A', value: '', valueFrom, notModeled: true }),
    ).toStrictEqual({ name: 'A', valueFrom, notModeled: true });
  });

  it('should keep an empty value that has no valueFrom', () => {
    expect(containerEnvVarSchema.parse({ name: 'A', value: '' })).toStrictEqual({
      name: 'A',
      value: '',
    });
  });

  it.each([
    { value: 'a' },
    { name: 'A', value: 'a', valueFrom: {} },
    { name: 'A', value: '', valueFrom: 'not-an-object' },
    // What YAML reads from an unquoted `true` and from an empty `value:`
    { name: 'A', value: true },
    { name: 'A', value: null },
  ])('should report %j', (envVar) => {
    expect(issuesOf(containerEnvVarSchema, envVar)).toStrictEqual([
      ': Expected a name, with either a value (a string or a number) or a valueFrom',
    ]);
  });
});

describe('containerSchema', () => {
  it('should require only a name and keep properties that are not modeled', () => {
    const container = { name: 'main', ports: [{ containerPort: 8000 }] };
    expect(containerSchema.parse(container)).toStrictEqual(container);
    expect(issuesOf(containerSchema, { image: 'image' })).toStrictEqual(['name: Required']);
  });

  it('should report args, env and resources that do not match by their path', () => {
    expect(
      issuesOf(containerSchema, {
        name: 'main',
        args: ['--port', 8080],
        env: [{ name: 'A', value: true }],
        resources: { requests: 'lots' },
      }),
    ).toStrictEqual([
      'args.1: Expected string, received number',
      'env.0: Expected a name, with either a value (a string or a number) or a valueFrom',
      'resources.requests: Expected object, received string',
    ]);
  });
});

describe('tolerationSchema', () => {
  it('should accept a toleration without a key, which Kubernetes allows', () => {
    const toleration = { operator: 'Exists', effect: 'NoSchedule' };
    expect(tolerationSchema.parse(toleration)).toStrictEqual(toleration);
  });

  it('should report properties of the wrong type', () => {
    expect(issuesOf(tolerationSchema, { key: 1, tolerationSeconds: '60' })).toStrictEqual([
      'key: Expected string, received number',
      'tolerationSeconds: Expected number, received string',
    ]);
  });
});

describe('nodeSelectorSchema', () => {
  it('should accept string values and report the others', () => {
    expect(nodeSelectorSchema.parse({ zone: 'a' })).toStrictEqual({ zone: 'a' });
    expect(issuesOf(nodeSelectorSchema, { zone: 'a', gpu: true })).toStrictEqual([
      'gpu: Expected string, received boolean',
    ]);
  });
});
