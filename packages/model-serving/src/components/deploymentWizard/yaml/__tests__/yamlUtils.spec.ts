import { stringify } from 'yaml';
import {
  convertYamlToResources,
  getImmutableIdentityError,
  isYamlDirty,
  getKindReferenceFromYaml,
  getKindReferenceKey,
} from '../yamlUtils';

const resource = {
  apiVersion: 'v1',
  kind: 'ConfigMap',
  metadata: { name: 'test-resource', namespace: 'test-ns' },
  spec: {},
};

describe('convertYamlToResources', () => {
  it.each([
    resource,
    { ...resource, apiVersion: 'apps/v1', kind: 'Deployment', spec: { replicas: 2 } },
    {
      ...resource,
      apiVersion: 'serving.kserve.io/v1alpha2',
      kind: 'LLMInferenceService',
      spec: { model: { uri: 'hf://test/model' } },
    },
  ])('should accept $apiVersion/$kind resources', (model) => {
    expect(convertYamlToResources(stringify(model))).toStrictEqual({ resources: { model } });
  });

  it('should preserve resource-specific fields and additional metadata', () => {
    const model = {
      ...resource,
      metadata: {
        ...resource.metadata,
        annotations: { 'example.com/custom': 'value' },
        labels: { app: 'test' },
        finalizers: ['example.com/cleanup'],
        resourceVersion: '123',
      },
      data: { setting: 'value' },
      status: { custom: true },
    };

    expect(convertYamlToResources(stringify(model))).toStrictEqual({ resources: { model } });
  });

  it.each([{ model: { uri: 42 } }, { replicas: 2, args: ['--foo'], extras: null }])(
    'should leave spec contents validation to extensions: %j',
    (spec) => {
      const model = { ...resource, kind: 'LLMInferenceService', spec };
      expect(convertYamlToResources(stringify(model))).toStrictEqual({ resources: { model } });
    },
  );

  it.each([
    { annotations: null },
    { annotations: { custom: 42 } },
    { labels: [] },
    { labels: { custom: false } },
    { finalizers: 'not-a-list', ownerReferences: [null] },
  ])('should leave the other metadata validation to extensions: %j', (metadata) => {
    const model = { ...resource, metadata: { ...resource.metadata, ...metadata } };
    expect(convertYamlToResources(stringify(model))).toStrictEqual({ resources: { model } });
  });

  it('should apply the default namespace when the YAML omits it', () => {
    const model = { ...resource, metadata: { name: resource.metadata.name } };

    expect(convertYamlToResources(stringify(model), { defaultNamespace: 'project-ns' })).toEqual({
      resources: {
        model: { ...resource, metadata: { ...resource.metadata, namespace: 'project-ns' } },
      },
    });
  });

  it('should reject a namespace that differs from the selected project', () => {
    const result = convertYamlToResources(stringify(resource), {
      defaultNamespace: 'project-ns',
    });

    expect(result.resources.model).toBeUndefined();
    expect(result.error).toEqual(new Error('metadata.namespace must be project-ns'));
  });

  it.each([undefined, '', ' \n\t'])('should reject empty YAML: %j', (yaml) => {
    expect(convertYamlToResources(yaml)).toStrictEqual({
      resources: { model: undefined },
      error: new Error('YAML cannot be empty'),
    });
  });

  it.each(['null', '# comment only', '42', 'true', 'text', '[]', '- kind: ConfigMap'])(
    'should reject YAML without a resource object: %s',
    (yaml) => {
      const result = convertYamlToResources(yaml);
      expect(result.resources.model).toBeUndefined();
      expect(result.error?.message).toContain('Invalid Kubernetes resource YAML: resource:');
    },
  );

  it.each([
    ['apiVersion', { ...resource, apiVersion: undefined }],
    ['apiVersion', { ...resource, apiVersion: '' }],
    ['apiVersion', { ...resource, apiVersion: 1 }],
    ['kind', { ...resource, kind: undefined }],
    ['kind', { ...resource, kind: '' }],
    ['kind', { ...resource, kind: 1 }],
    ['metadata', { ...resource, metadata: undefined }],
    ['metadata', { ...resource, metadata: null }],
    ['metadata', { ...resource, metadata: 'invalid' }],
    ['metadata', { ...resource, metadata: [] }],
    ['metadata.name', { ...resource, metadata: { namespace: 'test-ns' } }],
    ['metadata.name', { ...resource, metadata: { ...resource.metadata, name: '' } }],
    ['metadata.name', { ...resource, metadata: { ...resource.metadata, name: 42 } }],
    ['metadata.namespace', { ...resource, metadata: { name: 'test-resource' } }],
    ['metadata.namespace', { ...resource, metadata: { ...resource.metadata, namespace: '' } }],
    ['metadata.namespace', { ...resource, metadata: { ...resource.metadata, namespace: false } }],
    ['spec', { ...resource, spec: undefined }],
    ['spec', { ...resource, spec: null }],
    ['spec', { ...resource, spec: 'not-a-spec' }],
    ['spec', { ...resource, spec: 42 }],
    ['spec', { ...resource, spec: [] }],
  ])('should report invalid %s and return no model', (path, model) => {
    const result = convertYamlToResources(stringify(model));
    expect(result.resources.model).toBeUndefined();
    expect(result.error?.message).toContain(`Invalid Kubernetes resource YAML: ${path}:`);
  });

  it.each(['invalid: yaml:', `${stringify(resource)}---\n${stringify(resource)}`])(
    'should return an error for malformed YAML or multiple documents: %s',
    (yaml) => {
      const result = convertYamlToResources(yaml);
      expect(result.resources.model).toBeUndefined();
      expect(result.error).toBeInstanceOf(Error);
    },
  );
});

describe('isYamlDirty', () => {
  const atEntry = stringify({ ...resource, spec: { replicas: 1 } });

  it('should not be dirty when the editor yaml is unchanged', () => {
    expect(isYamlDirty(atEntry, atEntry)).toBe(false);
  });

  it('should not be dirty for comment, whitespace or key-order changes', () => {
    const reformatted = `# my notes\nspec:\n    replicas: 1   # one\nmetadata: { namespace: test-ns, name: test-resource }\nkind: ConfigMap\napiVersion: v1\n`;
    expect(isYamlDirty(reformatted, atEntry)).toBe(false);
  });

  it('should be dirty when a value changes', () => {
    expect(isYamlDirty(stringify({ ...resource, spec: { replicas: 2 } }), atEntry)).toBe(true);
  });

  it('should be dirty when a value changes type', () => {
    expect(isYamlDirty(stringify({ ...resource, spec: { replicas: '1' } }), atEntry)).toBe(true);
  });

  it('should be dirty without a snapshot', () => {
    expect(isYamlDirty(atEntry, undefined)).toBe(true);
  });

  it('should be dirty when the editor yaml cannot be parsed', () => {
    expect(isYamlDirty('spec: [unclosed', atEntry)).toBe(true);
  });

  it('should be dirty when the editor is cleared', () => {
    expect(isYamlDirty('', atEntry)).toBe(true);
  });
});

describe('getKindReferenceFromYaml', () => {
  it('should derive group, version, apiVersion, and kind from grouped resources', () => {
    expect(
      getKindReferenceFromYaml(
        stringify({
          ...resource,
          apiVersion: 'serving.kserve.io/v1beta1',
          kind: 'InferenceService',
        }),
      ),
    ).toEqual({
      apiVersion: 'serving.kserve.io/v1beta1',
      group: 'serving.kserve.io',
      version: 'v1beta1',
      kind: 'InferenceService',
    });
  });

  it('should derive core group kinds with an empty group', () => {
    expect(getKindReferenceFromYaml(stringify(resource))).toEqual({
      apiVersion: 'v1',
      group: '',
      version: 'v1',
      kind: 'ConfigMap',
    });
  });

  it.each([undefined, '', 'kind: MissingApiVersion', 'invalid: yaml:'])(
    'should return null when the YAML cannot produce a valid kind reference: %j',
    (yaml) => {
      expect(getKindReferenceFromYaml(yaml)).toBeNull();
    },
  );
});

describe('getKindReferenceKey', () => {
  it('should create a stable identity key for grouped resources', () => {
    expect(
      getKindReferenceKey({
        apiVersion: 'serving.kserve.io/v1beta1',
        group: 'serving.kserve.io',
        version: 'v1beta1',
        kind: 'InferenceService',
      }),
    ).toBe('serving.kserve.io::v1beta1::InferenceService');
  });

  it('should create a stable identity key for core resources', () => {
    expect(
      getKindReferenceKey({
        apiVersion: 'v1',
        group: '',
        version: 'v1',
        kind: 'ConfigMap',
      }),
    ).toBe('::v1::ConfigMap');
  });

  it('should return null when the kind reference is absent', () => {
    expect(getKindReferenceKey(null)).toBeNull();
  });
});

describe('getImmutableIdentityError', () => {
  const original = {
    apiVersion: 'serving.kserve.io/v1alpha2',
    kind: 'LLMInferenceService',
    metadata: {
      name: 'test-resource',
      namespace: 'test-ns',
    },
  };

  it('should return undefined when immutable identity fields are unchanged', () => {
    expect(
      getImmutableIdentityError(original, {
        ...original,
        spec: {},
      }),
    ).toBeUndefined();
  });

  it('should report immutable identity changes for existing deployments', () => {
    expect(
      getImmutableIdentityError(original, {
        apiVersion: 'serving.kserve.io/v1beta1',
        kind: 'InferenceService',
        metadata: {
          name: 'other-name',
          namespace: 'other-ns',
        },
        spec: {},
      }),
    ).toEqual(
      new Error(
        'YAML cannot change apiVersion, kind, metadata.name, metadata.namespace when editing an existing deployment.',
      ),
    );
  });

  it('should report namespace changes when creating a deployment', () => {
    expect(
      getImmutableIdentityError(
        undefined,
        {
          apiVersion: 'serving.kserve.io/v1alpha2',
          kind: 'LLMInferenceService',
          metadata: {
            name: 'test-resource',
            namespace: 'other-ns',
          },
          spec: {},
        },
        'test-ns',
      ),
    ).toEqual(new Error('YAML cannot change metadata.namespace when creating a deployment.'));
  });
});
