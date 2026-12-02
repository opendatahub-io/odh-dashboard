import { mockLLMInferenceServiceK8sResource } from '../../__mocks__/mockLLMInferenceServiceK8sResource';
import { validateResources } from '../validateResources';

describe('validateResources', () => {
  it('should return a dashboard LLMInferenceService unchanged', () => {
    const model = mockLLMInferenceServiceK8sResource({});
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

  it('should report gateway refs that are not a list', () => {
    const model = mockLLMInferenceServiceK8sResource({});
    const invalid = { ...model, spec: { ...model.spec, router: { gateway: { refs: 'invalid' } } } };
    expect(validateResources({ model: invalid })).toStrictEqual({
      success: false,
      errors: ['spec.router.gateway.refs: Expected array, received string'],
    });
  });

  it('should report an empty gateway ref list item', () => {
    const model = mockLLMInferenceServiceK8sResource({});
    const invalid = { ...model, spec: { ...model.spec, router: { gateway: { refs: [null] } } } };
    expect(validateResources({ model: invalid })).toStrictEqual({
      success: false,
      errors: ['spec.router.gateway.refs[0]: Expected object, received null'],
    });
  });

  it('should report container args that are not strings', () => {
    const model = mockLLMInferenceServiceK8sResource({});
    const invalid = {
      ...model,
      spec: { ...model.spec, template: { containers: [{ name: 'main', args: ['--port', 8080] }] } },
    };
    expect(validateResources({ model: invalid })).toStrictEqual({
      success: false,
      errors: ['spec.template.containers[0].args[1]: Expected string, received number'],
    });
  });

  it('should report an environment variable with both a value and a valueFrom', () => {
    const model = mockLLMInferenceServiceK8sResource({});
    const invalid = {
      ...model,
      spec: {
        ...model.spec,
        template: {
          containers: [
            { name: 'main', env: [{ name: 'A', value: 'a', valueFrom: { secretKeyRef: {} } }] },
          ],
        },
      },
    };
    expect(validateResources({ model: invalid })).toStrictEqual({
      success: false,
      errors: [
        'spec.template.containers[0].env[0]: Expected a name, and a value or a valueFrom but not both',
      ],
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

  it('should report a missing model URI', () => {
    const model = mockLLMInferenceServiceK8sResource({});
    const invalid = { ...model, spec: { ...model.spec, model: {} } };
    expect(validateResources({ model: invalid })).toStrictEqual({
      success: false,
      errors: ['spec.model.uri: Required'],
    });
  });

  it('should report input that is not a resource', () => {
    expect(validateResources({ model: 'not a resource' })).toStrictEqual({
      success: false,
      errors: ['Expected object, received string'],
    });
  });
});
