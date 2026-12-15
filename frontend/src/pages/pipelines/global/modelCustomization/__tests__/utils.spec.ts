import type { SecretKind } from '@odh-dashboard/k8s-core';
import { createSecret } from '@odh-dashboard/k8s-core/api/secrets';
import { mockK8sNameDescriptionFieldData } from '@odh-dashboard/k8s-core/__mocks__/mockK8sNameDescriptionFieldData';
import { mockOciConnectionType } from '@odh-dashboard/k8s-core/__mocks__/mockConnectionType';
import { FineTuneTaxonomyType } from '#~/concepts/pipelines/content/modelCustomizationForm/modelCustomizationFormSchema/types';
import type { FineTuneTaxonomyFormData } from '#~/concepts/pipelines/content/modelCustomizationForm/modelCustomizationFormSchema/validationUtils';
import {
  createConnectionSecret,
  createTaxonomySecret,
} from '#~/pages/pipelines/global/modelCustomization/utils';

jest.mock('@odh-dashboard/k8s-core/api/secrets', () => ({
  createSecret: jest.fn(),
}));

const mockCreateSecret = jest.mocked(createSecret);

const taxonomyData: FineTuneTaxonomyFormData = {
  url: 'git@github.com:example/taxonomy.git',
  secret: { type: FineTuneTaxonomyType.SSH_KEY, sshKey: 'ssh-key' },
};

const nameDescData = mockK8sNameDescriptionFieldData({
  name: 'Push secret',
  k8sName: { value: 'oci-secret' },
});

const createdSecret = (name: string): SecretKind => ({
  apiVersion: 'v1',
  kind: 'Secret',
  metadata: { name, namespace: 'project-a' },
});

beforeEach(() => {
  jest.clearAllMocks();
});

describe('createTaxonomySecret', () => {
  it('hands the created taxonomy secret to the caller', async () => {
    const secret = createdSecret('taxonomy-secret');
    mockCreateSecret.mockResolvedValue(secret);
    const onCreated = jest.fn();

    const result = await createTaxonomySecret(
      taxonomyData,
      'project-a',
      false,
      'taxonomy-secret',
      onCreated,
    );

    expect(result).toBe(secret);
    expect(onCreated).toHaveBeenCalledTimes(1);
    expect(onCreated).toHaveBeenCalledWith(secret);
  });

  it('does not hand over the secret a dry run only validated', async () => {
    mockCreateSecret.mockResolvedValue(createdSecret('taxonomy-secret'));
    const onCreated = jest.fn();

    await createTaxonomySecret(taxonomyData, 'project-a', true, 'taxonomy-secret', onCreated);

    expect(mockCreateSecret).toHaveBeenCalledWith(expect.anything(), { dryRun: true });
    expect(onCreated).not.toHaveBeenCalled();
  });

  it('reports nothing when the taxonomy secret cannot be created', async () => {
    mockCreateSecret.mockRejectedValue(new Error('forbidden'));
    const onCreated = jest.fn();

    await expect(
      createTaxonomySecret(taxonomyData, 'project-a', false, 'taxonomy-secret', onCreated),
    ).rejects.toThrow('Error creating secret');
    expect(onCreated).not.toHaveBeenCalled();
  });
});

describe('createConnectionSecret', () => {
  it('hands the created connection secret to the caller', async () => {
    const secret = createdSecret('oci-secret');
    mockCreateSecret.mockResolvedValue(secret);
    const onCreated = jest.fn();

    const result = await createConnectionSecret(
      'project-a',
      nameDescData,
      {},
      mockOciConnectionType(),
      false,
      onCreated,
    );

    expect(result).toBe(secret);
    expect(mockCreateSecret).toHaveBeenCalledWith(
      expect.objectContaining({ metadata: expect.objectContaining({ name: 'oci-secret' }) }),
      { dryRun: false },
    );
    expect(onCreated).toHaveBeenCalledTimes(1);
    expect(onCreated).toHaveBeenCalledWith(secret);
  });

  it('does not hand over the secret a dry run only validated', async () => {
    mockCreateSecret.mockResolvedValue(createdSecret('oci-secret'));
    const onCreated = jest.fn();

    await createConnectionSecret(
      'project-a',
      nameDescData,
      {},
      mockOciConnectionType(),
      true,
      onCreated,
    );

    expect(onCreated).not.toHaveBeenCalled();
  });

  it('reports nothing when the connection secret cannot be created', async () => {
    mockCreateSecret.mockRejectedValue(new Error('OCI push failed'));
    const onCreated = jest.fn();

    await expect(
      createConnectionSecret(
        'project-a',
        nameDescData,
        {},
        mockOciConnectionType(),
        false,
        onCreated,
      ),
    ).rejects.toThrow('OCI push failed');
    expect(onCreated).not.toHaveBeenCalled();
  });
});
