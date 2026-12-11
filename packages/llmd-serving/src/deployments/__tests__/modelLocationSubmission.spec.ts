import { k8sCreateResource, k8sUpdateResource } from '@openshift/dynamic-plugin-sdk-utils';
import { MetadataAnnotation } from '@odh-dashboard/k8s-core';
import type { HardwareProfileConfig } from '@odh-dashboard/hardware-profiles/shared';
import {
  ModelLocationType,
  type WizardFormData,
} from '@odh-dashboard/model-serving/shared/types/form-data';
import { assembleLLMdDeployment, deployLLMdDeployment } from '../deploy';
import { mockLLMInferenceServiceK8sResource } from '../../__mocks__/mockLLMInferenceServiceK8sResource';
import type { LLMInferenceServiceKind } from '../../types';

jest.mock('@openshift/dynamic-plugin-sdk-utils', () => ({
  ...jest.requireActual('@openshift/dynamic-plugin-sdk-utils'),
  k8sCreateResource: jest.fn(),
  k8sUpdateResource: jest.fn(),
}));

const createResource = jest.mocked(k8sCreateResource);
const updateResource = jest.mocked(k8sUpdateResource);
const form = (uri = 'hf://org/model'): WizardFormData =>
  ({
    state: {
      project: { projectName: 'test-project' },
      k8sNameDesc: { data: { name: 'My model', description: '', k8sName: { value: 'my-model' } } },
      hardwareProfileConfig: { formData: { useExistingSettings: true } as HardwareProfileConfig },
      modelLocationData: {
        data: {
          type: uri.startsWith('pvc:') ? ModelLocationType.PVC : ModelLocationType.NEW,
          fieldValues: { URI: uri },
          additionalFields: {},
        },
      },
      createConnectionData: { data: {} },
      numReplicas: { data: 1 },
      runtimeArgs: { data: undefined },
      environmentVariables: { data: undefined },
      modelAvailability: { data: undefined },
      tokenAuthentication: { data: [] },
      huggingFaceApiKey: { data: { token: '' } },
      modelServer: { data: undefined },
      deploymentMethod: { method: 'llm-inference-service-llmd' },
    },
  } as unknown as WizardFormData);

describe('LLM inference service preview and submission', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    createResource.mockImplementation(async ({ resource }) => resource);
    updateResource.mockImplementation(async ({ resource }) => resource);
  });

  it.each(['hf://org/model', 'https://example.com/model', 'pvc://models/weights'])(
    'should submit the URI and namespace shown by assembly for %s',
    async (uri) => {
      const wizard = form(uri);
      const preview = assembleLLMdDeployment(wizard).model;
      expect(preview.spec.model?.uri).toBe(uri);
      const snapshot = structuredClone(preview);
      const deployment = await deployLLMdDeployment(
        wizard.state,
        {},
        'test-project',
        undefined,
        preview,
      );
      expect(createResource).toHaveBeenCalledWith(expect.objectContaining({ resource: snapshot }));
      expect(deployment.model.spec.model?.uri).toBe(uri);
      expect(deployment.model.metadata.namespace).toBe(preview.metadata.namespace);
      expect(preview).toEqual(snapshot);
    },
  );

  it.each([
    ['original-connection', 'hf://facebook/opt-350m'],
    ['different-connection', ''],
  ])(
    'should submit the correct deployed URI when selecting %s',
    async (connection, expectedUri) => {
      const wizard = form();
      const existingDeployment = {
        modelServingPlatformId: 'llmd-serving' as const,
        model: mockLLMInferenceServiceK8sResource({
          modelUri: 'hf://facebook/opt-350m',
          secretName: 'original-connection',
        }),
      };
      wizard.state.modelLocationData.data = {
        type: ModelLocationType.EXISTING,
        connection,
        fieldValues: { URI: 'hf://facebook/opt-125m' },
        additionalFields: {},
      };
      const preview = assembleLLMdDeployment(
        wizard,
        existingDeployment,
        undefined,
        connection,
      ).model;
      expect(preview.spec.model?.uri).toBe(expectedUri);

      await deployLLMdDeployment(wizard.state, {}, 'test-project', existingDeployment, preview);

      expect(updateResource).toHaveBeenCalledWith(
        expect.objectContaining({
          resource: expect.objectContaining({
            metadata: expect.objectContaining({
              annotations: expect.objectContaining({
                [MetadataAnnotation.ConnectionName]: connection,
              }),
            }),
            spec: expect.objectContaining({ model: expect.objectContaining({ uri: expectedUri }) }),
          }),
        }),
      );
    },
  );

  it.each([false, true])(
    'should reject unresolved model locations before API writes (dryRun=%s)',
    async (dryRun) => {
      const wizard = form('');
      const preview = assembleLLMdDeployment(wizard).model;
      await expect(
        deployLLMdDeployment(
          wizard.state,
          {},
          'test-project',
          undefined,
          preview,
          undefined,
          undefined,
          dryRun,
        ),
      ).rejects.toThrow('model URI');
      expect(createResource).not.toHaveBeenCalled();
    },
  );

  it('should preserve a supported connection resolution reference during a dry run', async () => {
    const wizard = form('');
    wizard.state.modelLocationData.data = {
      type: ModelLocationType.EXISTING,
      connection: 'existing-connection',
      fieldValues: {},
      additionalFields: {},
    };
    const resource = mockLLMInferenceServiceK8sResource({ modelUri: '' });
    // Shared submission deliberately removes the connection annotation for dry-run validation.
    delete resource.metadata.annotations?.[MetadataAnnotation.ConnectionName];
    await expect(
      deployLLMdDeployment(
        wizard.state,
        {},
        'test-project',
        undefined,
        resource,
        undefined,
        undefined,
        true,
        'existing-connection',
      ),
    ).resolves.toBeDefined();
    expect(createResource).toHaveBeenCalledWith(
      expect.objectContaining({ queryOptions: { queryParams: { dryRun: 'All' } } }),
    );
  });

  it.each([true, false])(
    'should reject a model whose only source reference is an image pull Secret (dryRun=%s)',
    async (dryRun) => {
      const resource = mockLLMInferenceServiceK8sResource({ modelUri: '' });
      delete resource.metadata.annotations?.[MetadataAnnotation.ConnectionName];
      resource.spec.template = { imagePullSecrets: [{ name: 'registry-connection' }] };
      await expect(
        deployLLMdDeployment(
          form('').state,
          {},
          'test-project',
          undefined,
          resource,
          undefined,
          undefined,
          dryRun,
        ),
      ).rejects.toThrow('model URI');
      expect(createResource).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['spec.model.uri', { model: {} }],
    ['spec.model.uri', { model: { uri: 42 } }],
    ['spec.model', { model: null }],
    ['spec.baseRefs', { baseRefs: { name: 'model-preset' } }],
    ['spec.baseRefs.0', { baseRefs: [null] }],
    ['spec.baseRefs.0.name', { baseRefs: [{ name: 42 }] }],
  ])(
    'should reject malformed YAML location at %s before creating resources',
    async (path, spec) => {
      const resource = {
        ...mockLLMInferenceServiceK8sResource({}),
        spec,
      } as LLMInferenceServiceKind;
      await expect(
        deployLLMdDeployment(form('').state, {}, 'test-project', undefined, resource),
      ).rejects.toThrow(`Invalid Kubernetes resource YAML: ${path}:`);
      expect(createResource).not.toHaveBeenCalled();
    },
  );

  it.each([true, false])(
    'should submit an inherited model location without rewriting the YAML (dryRun=%s)',
    async (dryRun) => {
      const wizard = form('');
      const resource = assembleLLMdDeployment(wizard).model;
      delete resource.spec.model;
      resource.spec.baseRefs = [{ name: 'model-location-preset' }];
      const snapshot = structuredClone(resource);

      await expect(
        deployLLMdDeployment(
          wizard.state,
          {},
          'test-project',
          undefined,
          resource,
          undefined,
          undefined,
          dryRun,
        ),
      ).resolves.toMatchObject({ model: snapshot });

      expect(createResource).toHaveBeenCalledWith(expect.objectContaining({ resource: snapshot }));
    },
  );

  it('should reject a missing model location when the base reference has no name', async () => {
    const wizard = form('');
    const resource = assembleLLMdDeployment(wizard).model;
    resource.spec.baseRefs = [{ name: ' ' }];

    await expect(
      deployLLMdDeployment(wizard.state, {}, 'test-project', undefined, resource),
    ).rejects.toThrow('model URI');
    expect(createResource).not.toHaveBeenCalled();
  });

  it('should reject a missing model location before creating supporting resources', async () => {
    const wizard = form('');
    wizard.state.huggingFaceApiKey.data = { token: 'test-only-token' };
    const resource = assembleLLMdDeployment(wizard).model;
    delete resource.spec.model;
    await expect(
      deployLLMdDeployment(wizard.state, {}, 'test-project', undefined, resource),
    ).rejects.toThrow('model URI');
    expect(createResource).not.toHaveBeenCalled();
  });

  it('should preserve an explicit connection reference on a resource submitted from YAML', async () => {
    const wizard = form('');
    const resource: LLMInferenceServiceKind = mockLLMInferenceServiceK8sResource({
      modelUri: '',
      secretName: 'existing-connection',
    });
    await expect(
      deployLLMdDeployment(wizard.state, {}, 'test-project', undefined, resource),
    ).resolves.toBeDefined();
  });

  it('should validate a separately preserved YAML connection without adding its annotation to the dry run', async () => {
    const wizard = form('');
    const resource = mockLLMInferenceServiceK8sResource({ modelUri: '' });
    delete resource.metadata.annotations?.[MetadataAnnotation.ConnectionName];

    await expect(
      deployLLMdDeployment(
        wizard.state,
        {},
        'test-project',
        undefined,
        resource,
        undefined,
        undefined,
        true,
        'yaml-connection',
      ),
    ).resolves.toBeDefined();

    expect(createResource).toHaveBeenCalledWith(
      expect.objectContaining({
        queryOptions: { queryParams: { dryRun: 'All' } },
        resource: expect.objectContaining({
          metadata: expect.objectContaining({
            annotations: expect.not.objectContaining({
              [MetadataAnnotation.ConnectionName]: expect.anything(),
            }),
          }),
        }),
      }),
    );
  });

  it('should reject a supplemental connection name on submission when its annotation is missing', async () => {
    const wizard = form('');
    const resource = mockLLMInferenceServiceK8sResource({ modelUri: '' });
    delete resource.metadata.annotations?.[MetadataAnnotation.ConnectionName];

    await expect(
      deployLLMdDeployment(
        wizard.state,
        {},
        'test-project',
        undefined,
        resource,
        undefined,
        undefined,
        false,
        'unattached-connection',
      ),
    ).rejects.toThrow('model URI');
    expect(createResource).not.toHaveBeenCalled();
  });
});
