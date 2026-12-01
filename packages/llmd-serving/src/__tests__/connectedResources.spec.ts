import { MetadataAnnotation, type Connection } from '@odh-dashboard/k8s-core';
import { mockPVCK8sResource } from '@odh-dashboard/k8s-core/__mocks__/mockPVCK8sResource';
import { mockLLMInferenceServiceK8sResource } from '../__mocks__/mockLLMInferenceServiceK8sResource';
import { getConnectedLLMdResourceLabels } from '../connectedResources';

describe('getConnectedLLMdResourceLabels', () => {
  it('should return labels for LLMInferenceServices connected to the connection', () => {
    const connection: Connection = {
      apiVersion: 'v1',
      kind: 'Secret',
      metadata: {
        name: 'test-connection',
        namespace: 'test-project',
        labels: { 'opendatahub.io/dashboard': 'true' },
        annotations: {},
      },
      type: 'Opaque',
    };
    const connectedService = mockLLMInferenceServiceK8sResource({
      name: 'llmd-model',
      displayName: 'LLM-D model',
      additionalAnnotations: {
        [MetadataAnnotation.ConnectionName]: 'test-connection',
      },
    });
    const connectedServiceWithoutModel = mockLLMInferenceServiceK8sResource({
      name: 'llmd-without-model',
      displayName: 'LLM-D service without a model spec',
      additionalAnnotations: {
        [MetadataAnnotation.ConnectionName]: 'test-connection',
      },
    });
    delete connectedServiceWithoutModel.spec.model;
    const unconnectedService = mockLLMInferenceServiceK8sResource({
      name: 'other-llmd-model',
      displayName: 'Other LLM-D model',
      additionalAnnotations: {
        [MetadataAnnotation.ConnectionName]: 'other-connection',
      },
    });

    expect(
      getConnectedLLMdResourceLabels(connection, {
        llmInferenceServices: [connectedService, connectedServiceWithoutModel, unconnectedService],
      }),
    ).toEqual([
      { key: 'llmd:llmd-model', title: 'LLM-D model', kind: 'connected-models' },
      {
        key: 'llmd:llmd-without-model',
        title: 'LLM-D service without a model spec',
        kind: 'connected-models',
      },
    ]);
  });

  it('should return labels for LLMInferenceServices connected to the PVC', () => {
    const pvc = mockPVCK8sResource({ name: 'test-pvc' });
    const connectedService = mockLLMInferenceServiceK8sResource({
      name: 'llmd-model',
      displayName: 'LLM-D model',
      modelUri: 'pvc://test-pvc/models/model.bin',
    });
    const unconnectedService = mockLLMInferenceServiceK8sResource({
      name: 'other-llmd-model',
      displayName: 'Other LLM-D model',
      modelUri: 'pvc://other-pvc/models/model.bin',
    });

    expect(
      getConnectedLLMdResourceLabels(pvc, {
        llmInferenceServices: [connectedService, unconnectedService],
      }),
    ).toEqual([{ key: 'llmd:llmd-model', title: 'LLM-D model', kind: 'connected-models' }]);
  });
});
