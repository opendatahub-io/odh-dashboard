/* eslint-disable camelcase */
import * as React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MemoryRouter } from 'react-router-dom';
import type { SecretKind } from '@odh-dashboard/k8s-core';
import { deleteSecret } from '@odh-dashboard/k8s-core/api/secrets';
import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import { usePipelinesAPI } from '#~/concepts/pipelines/context';
import useRunFormData from '#~/concepts/pipelines/content/createRun/useRunFormData';
import { handleSubmit } from '#~/concepts/pipelines/content/createRun/submitUtils';
import {
  PipelineVersionToUse,
  RunFormData,
  RunTypeOption,
} from '#~/concepts/pipelines/content/createRun/types';
import {
  getDefaultMlflowFormData,
  isFilledRunFormData,
} from '#~/concepts/pipelines/content/createRun/utils';
import {
  createTaxonomySecret,
  createTeacherJudgeSecrets,
} from '#~/pages/pipelines/global/modelCustomization/utils';
import FineTunePageFooter from '#~/pages/pipelines/global/modelCustomization/FineTunePageFooter';
import {
  ModelCustomizationEndpointType,
  FineTuneTaxonomyType,
} from '#~/concepts/pipelines/content/modelCustomizationForm/modelCustomizationFormSchema/types';
import { InferenceServiceStorageType } from '#~/pages/modelServing/screens/types';
import type { ModelCustomizationFormData } from '#~/concepts/pipelines/content/modelCustomizationForm/modelCustomizationFormSchema/validationUtils';
import { buildMockExperimentKF, buildMockPipeline, buildMockPipelineVersion } from '#~/__mocks__';

jest.mock('@odh-dashboard/plugin-core/areas', () => ({
  ...jest.requireActual('@odh-dashboard/plugin-core/areas'),
  useIsAreaAvailable: jest.fn(),
}));

jest.mock('#~/concepts/pipelines/context', () => ({
  usePipelinesAPI: jest.fn(),
}));

jest.mock('#~/concepts/pipelines/content/createRun/useRunFormData', () => ({
  __esModule: true,
  default: jest.fn(),
}));

jest.mock('#~/concepts/pipelines/content/createRun/submitUtils', () => ({
  handleSubmit: jest.fn(),
}));

jest.mock('#~/pages/pipelines/global/modelCustomization/utils', () => ({
  ...jest.requireActual('#~/pages/pipelines/global/modelCustomization/utils'),
  createTeacherJudgeSecrets: jest.fn(),
  createTaxonomySecret: jest.fn(),
  // The pipeline parameters the form translates are not what this guard is about.
  translateIlabForm: jest.fn(() => ({})),
}));

jest.mock('#~/concepts/pipelines/content/createRun/utils', () => ({
  ...jest.requireActual('#~/concepts/pipelines/content/createRun/utils'),
  isFilledRunFormData: jest.fn(),
}));

jest.mock('@odh-dashboard/k8s-core/api/secrets', () => ({
  deleteSecret: jest.fn(),
}));

jest.mock('#~/utilities/useNotification', () => ({
  __esModule: true,
  default: jest.fn(() => ({ info: jest.fn(), error: jest.fn(), success: jest.fn() })),
}));

const mockUseIsAreaAvailable = jest.mocked(useIsAreaAvailable);
const mockUsePipelinesAPI = jest.mocked(usePipelinesAPI);
const mockUseRunFormData = jest.mocked(useRunFormData);
const mockHandleSubmit = jest.mocked(handleSubmit);
const mockCreateTeacherJudgeSecrets = jest.mocked(createTeacherJudgeSecrets);
const mockCreateTaxonomySecret = jest.mocked(createTaxonomySecret);
const mockDeleteSecret = jest.mocked(deleteSecret);
const mockIsFilledRunFormData = jest.mocked(isFilledRunFormData);

const pipeline = buildMockPipeline();
const ilabPipelineVersion = buildMockPipelineVersion({ pipeline_id: pipeline.pipeline_id });

const secret = (name: string): SecretKind => ({
  apiVersion: 'v1',
  kind: 'Secret',
  metadata: { name, namespace: 'project-a' },
});

const runFormData: RunFormData = {
  project: { apiVersion: 'v1', kind: 'Project', metadata: { name: 'project-a' } } as never,
  nameDesc: { name: 'lab-run', description: '' },
  pipeline,
  version: ilabPipelineVersion,
  versionToUse: PipelineVersionToUse.PROVIDED,
  experiment: buildMockExperimentKF({ display_name: 'Default', experiment_id: 'default' }),
  mlflow: getDefaultMlflowFormData(),
  runType: { type: RunTypeOption.ONE_TRIGGER },
  params: {},
};

const formData: ModelCustomizationFormData = {
  outputModel: {
    addToRegistryEnabled: false,
    connectionData: {
      type: InferenceServiceStorageType.EXISTING_STORAGE,
      connection: 'my-connection',
      uri: 'oci://example/model',
    },
  },
  baseModel: { sdgBaseModel: 'model' },
  taxonomy: {
    url: 'git@github.com:example/taxonomy.git',
    secret: { type: FineTuneTaxonomyType.SSH_KEY, sshKey: 'ssh-key' },
  },
  teacher: {
    endpointType: ModelCustomizationEndpointType.PUBLIC,
    apiToken: 'token',
    endpoint: 'https://teacher.example',
    modelName: 'teacher-model',
  },
  judge: {
    endpointType: ModelCustomizationEndpointType.PUBLIC,
    apiToken: 'token',
    endpoint: 'https://judge.example',
    modelName: 'judge-model',
  },
  trainingNode: 1,
  storageClass: 'standard',
  hardware: {
    podSpecOptions: {
      cpuCount: 2,
      memoryCount: '8Gi',
      gpuCount: 1,
      gpuIdentifier: 'nvidia',
      tolerations: [],
      nodeSelector: {},
    },
  },
  hyperparameters: {},
};

const onSuccess = jest.fn();
const onProjectChange = jest.fn();

const Harness: React.FC<{ showFooter: boolean }> = ({ showFooter }) => (
  <>
    <button type="button" onClick={onProjectChange} data-testid="simulate-project-change">
      change project
    </button>
    {showFooter && (
      <FineTunePageFooter
        canSubmit
        onSuccess={onSuccess}
        data={formData}
        ilabPipeline={pipeline}
        ilabPipelineVersion={ilabPipelineVersion}
      />
    )}
  </>
);

const renderFooter = () =>
  render(
    <MemoryRouter>
      <Harness showFooter />
    </MemoryRouter>,
  );

const flushPromises = async (): Promise<void> => {
  await act(async () => {
    await new Promise((resolve) => {
      setImmediate(resolve);
    });
  });
};

describe('FineTunePageFooter submit after unmount', () => {
  beforeEach(() => {
    mockUseIsAreaAvailable.mockImplementation(
      (area) =>
        ({
          status: area === SupportedArea.UNIFIED_PROJECT_SELECTOR,
        } as ReturnType<typeof useIsAreaAvailable>),
    );
    mockUsePipelinesAPI.mockReturnValue({
      api: { getPipelineRun: jest.fn() },
      namespace: 'project-a',
      metadataStoreServiceClient: { getArtifacts: jest.fn() },
    } as unknown as ReturnType<typeof usePipelinesAPI>);
    // The fine-tuning payload has no run group of its own, so the hook is stubbed to keep the
    // filled-form check from short-circuiting the submit before the stale-result guard.
    mockUseRunFormData.mockReturnValue([runFormData, jest.fn(), jest.fn()]);
    mockCreateTeacherJudgeSecrets.mockResolvedValue([
      secret('teacher-secret'),
      secret('judge-secret'),
    ]);
    mockCreateTaxonomySecret.mockResolvedValue(secret('taxonomy-secret'));
    mockDeleteSecret.mockResolvedValue(undefined as never);
    mockIsFilledRunFormData.mockReturnValue(true);
    mockHandleSubmit.mockResolvedValue({ run_id: 'run-1', display_name: 'lab-run' } as never);
  });

  it('starts the run when the secrets resolve while the page is mounted', async () => {
    const { unmount } = renderFooter();

    fireEvent.click(screen.getByTestId('model-customization-submit-button'));

    await waitFor(() => expect(mockHandleSubmit).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(onSuccess).toHaveBeenCalledWith('run-1', RunTypeOption.ONE_TRIGGER));

    unmount();
  });

  it('does not start the run when the dry run resolves after the footer unmounted', async () => {
    let resolveDryRun: (secrets: SecretKind[]) => void = () => undefined;
    mockCreateTeacherJudgeSecrets.mockReturnValueOnce(
      new Promise<SecretKind[]>((resolve) => {
        resolveDryRun = resolve;
      }),
    );

    const { rerender } = renderFooter();

    fireEvent.click(screen.getByTestId('model-customization-submit-button'));
    expect(mockCreateTeacherJudgeSecrets).toHaveBeenCalledWith(
      'project-a',
      expect.anything(),
      expect.anything(),
      true,
      undefined,
      undefined,
    );

    // The project change unmounts the page while the dry run is in flight.
    rerender(
      <MemoryRouter>
        <Harness showFooter={false} />
      </MemoryRouter>,
    );
    expect(screen.queryByTestId('model-customization-submit-button')).not.toBeInTheDocument();

    resolveDryRun([secret('teacher-secret'), secret('judge-secret')]);
    await flushPromises();
    await flushPromises();

    // The dry run is the only call made: the project change skips the real writes.
    expect(mockCreateTeacherJudgeSecrets).toHaveBeenCalledTimes(1);
    expect(mockHandleSubmit).not.toHaveBeenCalled();
    expect(onSuccess).not.toHaveBeenCalled();
  });

  it('deletes the created secrets when the page goes away before the run starts', async () => {
    let resolveRealSecrets: (secrets: SecretKind[]) => void = () => undefined;
    mockCreateTeacherJudgeSecrets.mockReturnValueOnce(
      Promise.resolve([secret('teacher-secret'), secret('judge-secret')]),
    );
    mockCreateTeacherJudgeSecrets.mockReturnValueOnce(
      new Promise<SecretKind[]>((resolve) => {
        resolveRealSecrets = resolve;
      }),
    );

    const { rerender } = renderFooter();

    fireEvent.click(screen.getByTestId('model-customization-submit-button'));

    // The real writes are in flight after the dry run resolved.
    await waitFor(() => expect(mockCreateTeacherJudgeSecrets).toHaveBeenCalledTimes(2));

    rerender(
      <MemoryRouter>
        <Harness showFooter={false} />
      </MemoryRouter>,
    );
    expect(screen.queryByTestId('model-customization-submit-button')).not.toBeInTheDocument();

    resolveRealSecrets([secret('teacher-secret'), secret('judge-secret')]);
    await flushPromises();
    await flushPromises();

    expect(mockHandleSubmit).not.toHaveBeenCalled();
    expect(onSuccess).not.toHaveBeenCalled();
    expect(mockDeleteSecret).toHaveBeenCalledTimes(3);
    expect(mockDeleteSecret).toHaveBeenCalledWith('project-a', 'teacher-secret');
    expect(mockDeleteSecret).toHaveBeenCalledWith('project-a', 'judge-secret');
    expect(mockDeleteSecret).toHaveBeenCalledWith('project-a', 'taxonomy-secret');
  });

  it('deletes the created secrets when the form turns out to be incomplete', async () => {
    mockIsFilledRunFormData.mockReturnValue(false);

    renderFooter();

    fireEvent.click(screen.getByTestId('model-customization-submit-button'));

    await waitFor(() => expect(mockDeleteSecret).toHaveBeenCalledTimes(3));

    expect(mockDeleteSecret).toHaveBeenCalledWith('project-a', 'teacher-secret');
    expect(mockDeleteSecret).toHaveBeenCalledWith('project-a', 'judge-secret');
    expect(mockDeleteSecret).toHaveBeenCalledWith('project-a', 'taxonomy-secret');
    expect(mockHandleSubmit).not.toHaveBeenCalled();
    expect(onSuccess).not.toHaveBeenCalled();
  });
});
