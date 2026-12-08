import type { Deployment } from '@odh-dashboard/model-serving/extension-points';
import { MODEL_CAPABILITIES_ANNOTATION } from '../../../../../shared/modelCapabilities';
import { applyModelCapabilities, extractModelCapabilities } from '../modelCapabilitiesApplyExtract';

const mockDeployment = (annotations?: Record<string, string>): Deployment => ({
  modelServingPlatformId: 'kserve',
  model: {
    apiVersion: 'serving.kserve.io/v1beta1',
    kind: 'InferenceService',
    metadata: {
      name: 'test-model',
      namespace: 'test-project',
      ...(annotations ? { annotations } : {}),
    },
  },
});

describe('applyModelCapabilities', () => {
  it('should store canonical and custom capabilities verbatim in the annotation', () => {
    const deployment = mockDeployment();
    const capabilities = ['vision', 'audio-transcription', '  Custom Capability  '];
    const result = applyModelCapabilities(deployment, capabilities);

    expect(result.model.metadata.annotations?.[MODEL_CAPABILITIES_ANNOTATION]).toBe(
      JSON.stringify(capabilities),
    );
  });

  it('should remove the annotation when field data is empty', () => {
    const deployment = mockDeployment({
      [MODEL_CAPABILITIES_ANNOTATION]: JSON.stringify(['Vision']),
    });
    const result = applyModelCapabilities(deployment, []);

    expect(result.model.metadata.annotations?.[MODEL_CAPABILITIES_ANNOTATION]).toBeUndefined();
  });

  it('should initialize annotations when missing', () => {
    const deployment = mockDeployment();
    const result = applyModelCapabilities(deployment, ['vision']);

    expect(result.model.metadata.annotations).toBeDefined();
    expect(result.model.metadata.annotations?.[MODEL_CAPABILITIES_ANNOTATION]).toBe(
      JSON.stringify(['vision']),
    );
  });

  it('should not mutate the original deployment', () => {
    const deployment = mockDeployment();
    applyModelCapabilities(deployment, ['vision']);

    expect(deployment.model.metadata.annotations).toBeUndefined();
  });
});

describe('extractModelCapabilities', () => {
  it('should read legacy and custom capabilities verbatim from the annotation', () => {
    const capabilities = ['Vision', 'Transcription', '  Custom Capability  '];
    const deployment = mockDeployment({
      [MODEL_CAPABILITIES_ANNOTATION]: JSON.stringify(capabilities),
    });

    expect(extractModelCapabilities(deployment)).toEqual(capabilities);
  });

  it('should return undefined when annotation is missing', () => {
    expect(extractModelCapabilities(mockDeployment())).toBeUndefined();
  });

  it('should return undefined for invalid JSON', () => {
    const deployment = mockDeployment({
      [MODEL_CAPABILITIES_ANNOTATION]: 'not-json',
    });

    expect(extractModelCapabilities(deployment)).toBeUndefined();
  });

  it('should return undefined when parsed value is not a string array', () => {
    const deployment = mockDeployment({
      [MODEL_CAPABILITIES_ANNOTATION]: JSON.stringify({ capability: 'Vision' }),
    });

    expect(extractModelCapabilities(deployment)).toBeUndefined();
  });

  it('should return undefined when array contains non-string values', () => {
    const deployment = mockDeployment({
      [MODEL_CAPABILITIES_ANNOTATION]: JSON.stringify(['Vision', 123]),
    });

    expect(extractModelCapabilities(deployment)).toBeUndefined();
  });
});
