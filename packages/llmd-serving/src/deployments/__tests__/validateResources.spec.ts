import { mockLLMInferenceServiceK8sResource } from '../../__mocks__/mockLLMInferenceServiceK8sResource';
import { validateResources } from '../validateResources';

describe('validateResources', () => {
  it('should return a dashboard LLMInferenceService unchanged', () => {
    const model = mockLLMInferenceServiceK8sResource({});
    expect(validateResources({ model })).toStrictEqual({ success: true, resources: { model } });
  });

  it('should accept an LLMInferenceService inheriting its model location from a named config', () => {
    const model = mockLLMInferenceServiceK8sResource({});
    model.spec = { baseRefs: [{ name: 'shared-model-config' }] };

    expect(validateResources({ model })).toStrictEqual({ success: true, resources: { model } });
  });

  it('should return an LLMInferenceService using every modeled property unchanged', () => {
    const model = mockLLMInferenceServiceK8sResource({
      isMaaS: true,
      isLLMd: true,
      gatewayRefs: [{ name: 'gateway', namespace: 'gateway-ns' }],
      baseRefs: [{ name: 'base' }],
      secretName: 'secret',
      additionalAnnotations: { 'custom/annotation': 'value' },
      resourceClaims: [{ name: 'gpu', resourceClaimTemplateName: 'gpu-template' }],
      isExistingResource: true,
    });
    expect(validateResources({ model })).toStrictEqual({ success: true, resources: { model } });
  });

  it('should keep properties the wizard does not model', () => {
    const model = mockLLMInferenceServiceK8sResource({});
    const withExtras = {
      ...model,
      spec: {
        ...model.spec,
        parallelism: { tensor: 2 },
        router: { route: { http: {} } },
        template: { containers: [{ name: 'main', ports: [{ containerPort: 8000 }] }] },
      },
    };
    expect(validateResources({ model: withExtras })).toStrictEqual({
      success: true,
      resources: { model: withExtras },
    });
  });

  it('should leave out a null creationTimestamp without reporting it', () => {
    const model = mockLLMInferenceServiceK8sResource({});
    const metadata = { name: model.metadata.name, namespace: model.metadata.namespace };
    expect(
      validateResources({
        model: { ...model, metadata: { ...metadata, creationTimestamp: null } },
      }),
    ).toStrictEqual({ success: true, resources: { model: { ...model, metadata } } });
  });

  it('should drop labels and annotations that are not strings, keeping the others', () => {
    const model = mockLLMInferenceServiceK8sResource({});
    const withMetadata = (metadata: Record<string, unknown>) => ({
      ...model,
      metadata: { name: model.metadata.name, namespace: model.metadata.namespace, ...metadata },
    });
    // What YAML reads from an unquoted `true` or number
    expect(
      validateResources({
        model: withMetadata({
          labels: { 'app.kubernetes.io/part-of': true, app: 1, team: 'serving' },
          annotations: { 'example.com/retries': 3, 'example.com/owner': 'me' },
        }),
      }),
    ).toStrictEqual({
      success: true,
      resources: {
        model: withMetadata({
          labels: { team: 'serving' },
          annotations: { 'example.com/owner': 'me' },
        }),
      },
      dropped: [
        'metadata.annotations.example.com/retries will be dropped: Expected string, received number',
        'metadata.labels.app.kubernetes.io/part-of will be dropped: Expected string, received boolean',
        'metadata.labels.app will be dropped: Expected string, received number',
      ],
      errors: [
        'metadata.annotations.example.com/retries: Expected string, received number',
        'metadata.labels.app.kubernetes.io/part-of: Expected string, received boolean',
        'metadata.labels.app: Expected string, received number',
      ],
    });
  });

  it('should drop other metadata that does not match, but not the name or namespace', () => {
    const model = mockLLMInferenceServiceK8sResource({});
    const withMetadata = (metadata: Record<string, unknown>) => ({
      ...model,
      metadata: { name: model.metadata.name, namespace: model.metadata.namespace, ...metadata },
    });
    expect(
      validateResources({
        model: withMetadata({
          labels: null,
          finalizers: 'not-a-list',
          ownerReferences: [{ kind: 'Deployment' }],
          generation: 2,
        }),
      }),
    ).toStrictEqual({
      success: true,
      resources: { model: withMetadata({ ownerReferences: [], generation: 2 }) },
      dropped: [
        'metadata.labels will be dropped: Expected object, received null',
        'metadata.finalizers will be dropped: Expected array, received string',
        'metadata.ownerReferences[0] will be dropped: apiVersion: Required',
      ],
      errors: [
        'metadata.labels: Expected object, received null',
        'metadata.finalizers: Expected array, received string',
        'metadata.ownerReferences[0].apiVersion: Required',
        'metadata.ownerReferences[0].name: Required',
        'metadata.ownerReferences[0].uid: Required',
      ],
    });
    expect(validateResources({ model: withMetadata({ namespace: 7 }) })).toStrictEqual({
      success: false,
      errors: ['metadata.namespace: Expected string, received number'],
    });
  });

  it('should drop gateway refs that are not a list', () => {
    const model = mockLLMInferenceServiceK8sResource({});
    const invalid = { ...model, spec: { ...model.spec, router: { gateway: { refs: 'invalid' } } } };
    expect(validateResources({ model: invalid })).toStrictEqual({
      success: true,
      resources: { model: { ...model, spec: { ...model.spec, router: { gateway: {} } } } },
      dropped: ['spec.router.gateway.refs will be dropped: Expected array, received string'],
      errors: ['spec.router.gateway.refs: Expected array, received string'],
    });
  });

  it('should drop an empty gateway ref list item', () => {
    const model = mockLLMInferenceServiceK8sResource({});
    const invalid = { ...model, spec: { ...model.spec, router: { gateway: { refs: [null] } } } };
    expect(validateResources({ model: invalid })).toStrictEqual({
      success: true,
      resources: {
        model: { ...model, spec: { ...model.spec, router: { gateway: { refs: [] } } } },
      },
      dropped: ['spec.router.gateway.refs[0] will be dropped: Expected object, received null'],
      errors: ['spec.router.gateway.refs[0]: Expected object, received null'],
    });
  });

  it('should drop container args that are not strings', () => {
    const model = mockLLMInferenceServiceK8sResource({});
    const withArgs = (args: unknown[]) => ({
      ...model,
      spec: { ...model.spec, template: { containers: [{ name: 'main', args }] } },
    });
    expect(validateResources({ model: withArgs(['--port', 8080]) })).toStrictEqual({
      success: true,
      resources: { model: withArgs(['--port']) },
      dropped: [
        'spec.template.containers[0].args[1] will be dropped: Expected string, received number',
      ],
      errors: ['spec.template.containers[0].args[1]: Expected string, received number'],
    });
  });

  it('should drop an environment variable with both a value and a valueFrom', () => {
    const model = mockLLMInferenceServiceK8sResource({});
    const withEnv = (env: unknown[]) => ({
      ...model,
      spec: { ...model.spec, template: { containers: [{ name: 'main', env }] } },
    });
    expect(
      validateResources({
        model: withEnv([{ name: 'A', value: 'a', valueFrom: { secretKeyRef: {} } }]),
      }),
    ).toStrictEqual({
      success: true,
      resources: { model: withEnv([]) },
      dropped: [
        'spec.template.containers[0].env[0] will be dropped: Expected a name, with either a value (a string or a number) or a valueFrom',
      ],
      errors: [
        'spec.template.containers[0].env[0]: Expected a name, with either a value (a string or a number) or a valueFrom',
      ],
    });
  });

  it('should leave out an empty value next to a valueFrom without listing it as dropped', () => {
    const model = mockLLMInferenceServiceK8sResource({});
    const withEnv = (env: unknown[]) => ({
      ...model,
      spec: { ...model.spec, template: { containers: [{ name: 'main', env }] } },
    });
    const valueFrom = { secretKeyRef: { name: 'a', key: 'a' } };
    expect(
      validateResources({ model: withEnv([{ name: 'ADDITIONAL_ARGS', value: '', valueFrom }]) }),
    ).toStrictEqual({
      success: true,
      resources: { model: withEnv([{ name: 'ADDITIONAL_ARGS', valueFrom }]) },
    });
  });

  it('should drop an environment variable whose value is not a string or a number', () => {
    const model = mockLLMInferenceServiceK8sResource({});
    const withEnv = (env: unknown[]) => ({
      ...model,
      spec: { ...model.spec, template: { containers: [{ name: 'main', env }] } },
    });
    // What YAML reads from an unquoted `true` and from an empty `value:`
    expect(
      validateResources({
        model: withEnv([
          { name: 'A', value: true },
          { name: 'B', value: 'b' },
          { name: 'C', value: null },
        ]),
      }),
    ).toStrictEqual({
      success: true,
      resources: { model: withEnv([{ name: 'B', value: 'b' }]) },
      dropped: [
        'spec.template.containers[0].env[0] will be dropped: Expected a name, with either a value (a string or a number) or a valueFrom',
        'spec.template.containers[0].env[2] will be dropped: Expected a name, with either a value (a string or a number) or a valueFrom',
      ],
      errors: [
        'spec.template.containers[0].env[0]: Expected a name, with either a value (a string or a number) or a valueFrom',
        'spec.template.containers[0].env[2]: Expected a name, with either a value (a string or a number) or a valueFrom',
      ],
    });
  });

  it('should drop tolerations and node selector values the hardware profile cannot read', () => {
    const model = mockLLMInferenceServiceK8sResource({});
    const withTemplate = (template: Record<string, unknown>) => ({
      ...model,
      spec: { ...model.spec, template },
    });
    expect(
      validateResources({
        model: withTemplate({ tolerations: 'gpu', nodeSelector: { gpu: true, zone: 'a' } }),
      }),
    ).toStrictEqual({
      success: true,
      resources: { model: withTemplate({ nodeSelector: { zone: 'a' } }) },
      dropped: [
        'spec.template.tolerations will be dropped: Expected array, received string',
        'spec.template.nodeSelector.gpu will be dropped: Expected string, received boolean',
      ],
      errors: [
        'spec.template.tolerations: Expected array, received string',
        'spec.template.nodeSelector.gpu: Expected string, received boolean',
      ],
    });
  });

  it('should accept a toleration without a key, which Kubernetes allows', () => {
    const model = mockLLMInferenceServiceK8sResource({});
    const withTolerations = {
      ...model,
      spec: {
        ...model.spec,
        template: {
          tolerations: [{ operator: 'Exists' }, { key: 'gpu', effect: 'NoSchedule' }],
          nodeSelector: { zone: 'a' },
        },
      },
    };
    expect(validateResources({ model: withTolerations })).toStrictEqual({
      success: true,
      resources: { model: withTolerations },
    });
  });

  it('should accept an environment variable with only a name, which Kubernetes allows', () => {
    const model = mockLLMInferenceServiceK8sResource({});
    const withEmptyEnv = {
      ...model,
      spec: { ...model.spec, template: { containers: [{ name: 'main', env: [{ name: 'A' }] }] } },
    };
    expect(validateResources({ model: withEmptyEnv })).toStrictEqual({
      success: true,
      resources: { model: withEmptyEnv },
    });
  });

  it('should accept a numeric memory quantity as the string the wizard reads', () => {
    const model = mockLLMInferenceServiceK8sResource({});
    const withMemory = (memory: string | number) => ({
      ...model,
      spec: {
        ...model.spec,
        template: { containers: [{ name: 'main', resources: { limits: { memory } } }] },
      },
    });
    expect(validateResources({ model: withMemory(1073741824) })).toStrictEqual({
      success: true,
      resources: { model: withMemory('1073741824') },
    });
  });

  it.each([
    [{}, 'Required'],
    [{ uri: 42 }, 'Expected string, received number'],
  ])('should report an invalid URI in a supplied model section %j', (modelSpec, error) => {
    const model = mockLLMInferenceServiceK8sResource({});
    delete model.spec.model;
    const invalid = { ...model, spec: { ...model.spec, model: modelSpec } };
    expect(validateResources({ model: invalid })).toStrictEqual({
      success: true,
      resources: { model },
      dropped: [`spec.model will be dropped: uri: ${error}`],
      errors: [`spec.model.uri: ${error}`],
    });
  });

  it('should report the wrong kind instead of dropping it', () => {
    const model = mockLLMInferenceServiceK8sResource({});
    expect(validateResources({ model: { ...model, kind: 'InferenceService' } })).toStrictEqual({
      success: false,
      errors: ['kind: Invalid literal value, expected "LLMInferenceService"'],
    });
  });

  it('should report input that is not a resource', () => {
    expect(validateResources({ model: 'not a resource' })).toStrictEqual({
      success: false,
      errors: ['Expected object, received string'],
    });
  });
});
