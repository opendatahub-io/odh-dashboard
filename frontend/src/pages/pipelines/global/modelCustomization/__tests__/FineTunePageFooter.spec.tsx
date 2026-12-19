/* eslint-disable camelcase */
import * as React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MemoryRouter } from 'react-router-dom';
import type { SecretKind } from '@odh-dashboard/k8s-core';
import { createSecret, deleteSecret } from '@odh-dashboard/k8s-core/api/secrets';
import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import {
  NotificationResponseStatus,
  NotificationWatcherContext,
} from '@odh-dashboard/ui-core/contexts/NotificationWatcherContext';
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
  createConnectionSecret,
  createTaxonomySecret,
  createTeacherJudgeSecrets,
} from '#~/pages/pipelines/global/modelCustomization/utils';
import FineTunePageFooter from '#~/pages/pipelines/global/modelCustomization/FineTunePageFooter';
import { FineTunedModelNewConnectionContext } from '#~/pages/pipelines/global/modelCustomization/fineTunedModelSection/FineTunedModelNewConnectionContext';
import useNotification from '#~/utilities/useNotification';
import {
  ModelCustomizationEndpointType,
  FineTuneTaxonomyType,
} from '#~/concepts/pipelines/content/modelCustomizationForm/modelCustomizationFormSchema/types';
import { InferenceServiceStorageType } from '#~/pages/modelServing/screens/types';
import type { ModelCustomizationFormData } from '#~/concepts/pipelines/content/modelCustomizationForm/modelCustomizationFormSchema/validationUtils';
import { RuntimeStateKF } from '#~/concepts/pipelines/kfTypes';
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
  createConnectionSecret: jest.fn(),
  // The pipeline parameters the form translates are not what this guard is about.
  translateIlabForm: jest.fn(() => ({})),
}));

jest.mock('#~/concepts/pipelines/content/createRun/utils', () => ({
  ...jest.requireActual('#~/concepts/pipelines/content/createRun/utils'),
  isFilledRunFormData: jest.fn(),
}));

jest.mock('@odh-dashboard/k8s-core/api/secrets', () => ({
  createSecret: jest.fn(),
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
const mockCreateConnectionSecret = jest.mocked(createConnectionSecret);
const mockCreateSecret = jest.mocked(createSecret);
const mockDeleteSecret = jest.mocked(deleteSecret);
const mockIsFilledRunFormData = jest.mocked(isFilledRunFormData);
const mockUseNotification = jest.mocked(useNotification);
const mockNotificationError = jest.fn();
const mockNotificationInfo = jest.fn();
const mockGetPipelineRun = jest.fn();
const mockListArtifactTasks = jest.fn();
const mockGetArtifactResource = jest.fn();

// The real allSettled implementation, used to prove a partially created pair still rolls back.
const actualCreateTeacherJudgeSecrets = jest.requireActual<
  typeof import('#~/pages/pipelines/global/modelCustomization/utils')
>('#~/pages/pipelines/global/modelCustomization/utils').createTeacherJudgeSecrets;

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

const newStorageFormData: ModelCustomizationFormData = {
  ...formData,
  outputModel: {
    ...formData.outputModel,
    connectionData: { type: InferenceServiceStorageType.NEW_STORAGE },
  },
};

// The footer collects what was written through this callback; the mocks honour the same contract.
const recordCreated = (
  secrets: SecretKind[],
  dryRun: boolean,
  onCreated?: (createdSecret: SecretKind) => void,
): SecretKind[] => {
  if (!dryRun) {
    secrets.forEach((createdSecret) => onCreated?.(createdSecret));
  }
  return secrets;
};

const teacherJudgeSecrets = [secret('teacher-secret'), secret('judge-secret')];

const newConnectionContextValue = {
  isValid: false,
  nameDescData: {
    name: 'connection-secret',
    description: '',
    k8sName: {
      value: 'connection-secret',
      state: {
        immutable: false,
        invalidCharacters: false,
        invalidLength: false,
        maxLength: 0,
        routeNameTooLong: false,
        touched: false,
      },
    },
  },
  setNameDescData: jest.fn(),
  onValidate: jest.fn(),
  connectionValues: {},
  setConnectionValues: jest.fn(),
};

const newConnectionReadyContextValue = { ...newConnectionContextValue, isValid: true };

const Harness: React.FC<{
  showFooter: boolean;
  data?: ModelCustomizationFormData;
  newConnection?: boolean;
}> = ({ showFooter, data = formData, newConnection = false }) => (
  <>
    <button type="button" onClick={onProjectChange} data-testid="simulate-project-change">
      change project
    </button>
    {showFooter && (
      <FineTunedModelNewConnectionContext.Provider
        value={newConnection ? newConnectionReadyContextValue : newConnectionContextValue}
      >
        <FineTunePageFooter
          canSubmit
          onSuccess={onSuccess}
          data={data}
          ilabPipeline={pipeline}
          ilabPipelineVersion={ilabPipelineVersion}
        />
      </FineTunedModelNewConnectionContext.Provider>
    )}
  </>
);

const renderHarness = (props: {
  showFooter: boolean;
  data?: ModelCustomizationFormData;
  newConnection?: boolean;
}) =>
  render(
    <MemoryRouter>
      <Harness {...props} />
    </MemoryRouter>,
  );

const renderFooter = () => renderHarness({ showFooter: true });

const flushPromises = async (): Promise<void> => {
  await act(async () => {
    await new Promise((resolve) => {
      setImmediate(resolve);
    });
  });
};

const setupMocks = () => {
  mockUseIsAreaAvailable.mockImplementation(
    (area) =>
      ({
        status: area === SupportedArea.UNIFIED_PROJECT_SELECTOR,
      } as ReturnType<typeof useIsAreaAvailable>),
  );
  mockGetPipelineRun.mockReset();
  mockListArtifactTasks.mockReset();
  mockGetArtifactResource.mockReset();
  mockUsePipelinesAPI.mockReturnValue({
    api: {
      getPipelineRun: mockGetPipelineRun,
      listArtifactTasks: mockListArtifactTasks,
      getArtifactResource: mockGetArtifactResource,
    },
    namespace: 'project-a',
  } as unknown as ReturnType<typeof usePipelinesAPI>);
  // The fine-tuning payload has no run group of its own, so the hook is stubbed to keep the
  // filled-form check from short-circuiting the submit before the stale-result guard.
  mockUseRunFormData.mockReturnValue([runFormData, jest.fn(), jest.fn()]);
  mockCreateTeacherJudgeSecrets.mockImplementation((...args) =>
    Promise.resolve(recordCreated(teacherJudgeSecrets, args[3], args[6])),
  );
  mockCreateTaxonomySecret.mockImplementation((...args) => {
    const taxonomySecret = secret('taxonomy-secret');
    recordCreated([taxonomySecret], args[2], args[4]);
    return Promise.resolve(taxonomySecret);
  });
  mockCreateConnectionSecret.mockImplementation((...args) => {
    const connectionSecret = secret('connection-secret');
    recordCreated([connectionSecret], args[4], args[5]);
    return Promise.resolve(connectionSecret);
  });
  mockCreateSecret.mockImplementation((data) => Promise.resolve(data));
  mockDeleteSecret.mockResolvedValue(undefined as never);
  mockIsFilledRunFormData.mockReturnValue(true);
  mockHandleSubmit.mockResolvedValue({ run_id: 'run-1', display_name: 'lab-run' } as never);
  mockUseNotification.mockReturnValue({
    info: mockNotificationInfo,
    error: mockNotificationError,
    success: jest.fn(),
  } as unknown as ReturnType<typeof useNotification>);
};

describe('FineTunePageFooter submit after unmount', () => {
  beforeEach(() => {
    setupMocks();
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
    let resolveRealSecrets: () => void = () => undefined;
    mockCreateTeacherJudgeSecrets.mockReturnValueOnce(
      Promise.resolve([secret('teacher-secret'), secret('judge-secret')]),
    );
    mockCreateTeacherJudgeSecrets.mockImplementationOnce(
      (...args) =>
        new Promise<SecretKind[]>((resolve) => {
          resolveRealSecrets = () => {
            resolve(recordCreated(teacherJudgeSecrets, args[3], args[6]));
          };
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

    resolveRealSecrets();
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

describe('FineTunePageFooter secret rollback', () => {
  beforeEach(() => {
    setupMocks();
  });

  it('deletes the teacher and judge secrets when the taxonomy secret fails', async () => {
    // The dry run succeeds so only the real taxonomy write fails.
    mockCreateTaxonomySecret
      .mockReturnValueOnce(Promise.resolve(secret('taxonomy-secret')))
      .mockRejectedValueOnce(new Error('taxonomy failed'));

    renderFooter();

    fireEvent.click(screen.getByTestId('model-customization-submit-button'));

    await waitFor(() => expect(mockDeleteSecret).toHaveBeenCalledTimes(2));

    expect(mockDeleteSecret).toHaveBeenCalledWith('project-a', 'teacher-secret');
    expect(mockDeleteSecret).toHaveBeenCalledWith('project-a', 'judge-secret');
    expect(await screen.findByText('taxonomy failed')).toBeInTheDocument();
    expect(mockHandleSubmit).not.toHaveBeenCalled();
  });

  it('deletes the teacher secret when the judge secret fails to be created', async () => {
    // The dry run resolves from the mock, the real submit runs the actual allSettled implementation.
    mockCreateTeacherJudgeSecrets.mockResolvedValueOnce([
      secret('teacher-secret'),
      secret('judge-secret'),
    ]);
    mockCreateTeacherJudgeSecrets.mockImplementation(actualCreateTeacherJudgeSecrets);
    mockCreateSecret.mockImplementation((data) =>
      data.metadata.name === 'judge-secret'
        ? Promise.reject(new Error('judge failed'))
        : Promise.resolve(data),
    );

    renderFooter();

    fireEvent.click(screen.getByTestId('model-customization-submit-button'));

    await waitFor(() => expect(mockDeleteSecret).toHaveBeenCalledTimes(1));

    expect(mockDeleteSecret).toHaveBeenCalledWith('project-a', 'teacher-secret');
    expect(await screen.findByText('judge failed')).toBeInTheDocument();
    expect(mockHandleSubmit).not.toHaveBeenCalled();
  });

  it('deletes the teacher, judge and taxonomy secrets when the connection secret fails', async () => {
    mockCreateConnectionSecret.mockImplementation((...args) =>
      args[4]
        ? Promise.resolve(secret('connection-secret'))
        : Promise.reject(new Error('connection failed')),
    );

    renderHarness({ showFooter: true, data: newStorageFormData, newConnection: true });

    fireEvent.click(screen.getByTestId('model-customization-submit-button'));

    await waitFor(() => expect(mockDeleteSecret).toHaveBeenCalledTimes(3));

    expect(mockDeleteSecret).toHaveBeenCalledWith('project-a', 'teacher-secret');
    expect(mockDeleteSecret).toHaveBeenCalledWith('project-a', 'judge-secret');
    expect(mockDeleteSecret).toHaveBeenCalledWith('project-a', 'taxonomy-secret');
    expect(await screen.findByText('connection failed')).toBeInTheDocument();
    expect(mockHandleSubmit).not.toHaveBeenCalled();
  });

  it('keeps deleting the other secrets and reports the ones it could not delete', async () => {
    const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    mockIsFilledRunFormData.mockReturnValue(false);
    mockDeleteSecret.mockImplementation((...args) =>
      args[1] === 'judge-secret'
        ? Promise.reject(new Error('forbidden'))
        : Promise.resolve(undefined as never),
    );

    try {
      renderFooter();

      fireEvent.click(screen.getByTestId('model-customization-submit-button'));

      await waitFor(() => expect(mockNotificationError).toHaveBeenCalledTimes(1));

      expect(mockDeleteSecret).toHaveBeenCalledTimes(3);
      expect(mockDeleteSecret).toHaveBeenCalledWith('project-a', 'teacher-secret');
      expect(mockDeleteSecret).toHaveBeenCalledWith('project-a', 'taxonomy-secret');

      // Only the rejected delete is reported, so a wrong index mapping fails here.
      expect(consoleErrorSpy).toHaveBeenCalledWith('Could not remove unused secrets', [
        'judge-secret',
      ]);
    } finally {
      consoleErrorSpy.mockRestore();
    }
  });

  it('deletes the new connection secret when the page goes away before the run starts', async () => {
    let releaseTaxonomy: () => void = () => undefined;
    mockCreateTaxonomySecret.mockReturnValueOnce(
      Promise.resolve(secret('dry-run-taxonomy-secret')),
    );
    mockCreateTaxonomySecret.mockImplementationOnce((...args) => {
      const taxonomySecret = secret('taxonomy-secret');
      return new Promise<SecretKind>((resolve) => {
        releaseTaxonomy = () => {
          recordCreated([taxonomySecret], args[2], args[4]);
          resolve(taxonomySecret);
        };
      });
    });

    const { rerender } = renderHarness({
      showFooter: true,
      data: newStorageFormData,
      newConnection: true,
    });

    fireEvent.click(screen.getByTestId('model-customization-submit-button'));

    // The real writes are in flight once the dry run resolved.
    await waitFor(() => expect(mockCreateTaxonomySecret).toHaveBeenCalledTimes(2));

    rerender(
      <MemoryRouter>
        <Harness showFooter={false} data={newStorageFormData} newConnection />
      </MemoryRouter>,
    );
    expect(screen.queryByTestId('model-customization-submit-button')).not.toBeInTheDocument();

    releaseTaxonomy();
    await flushPromises();
    await flushPromises();

    expect(mockHandleSubmit).not.toHaveBeenCalled();
    expect(mockDeleteSecret).toHaveBeenCalledTimes(4);
    expect(mockDeleteSecret).toHaveBeenCalledWith('project-a', 'connection-secret');
  });

  it('does not report the run when it is created after the footer unmounted', async () => {
    let releaseRun: () => void = () => undefined;
    mockHandleSubmit.mockImplementation(
      () =>
        new Promise<Awaited<ReturnType<typeof handleSubmit>>>((resolve) => {
          releaseRun = () => resolve({ run_id: 'run-1', display_name: 'lab-run' } as never);
        }),
    );

    const { rerender } = renderFooter();

    fireEvent.click(screen.getByTestId('model-customization-submit-button'));

    await waitFor(() => expect(mockHandleSubmit).toHaveBeenCalledTimes(1));

    rerender(
      <MemoryRouter>
        <Harness showFooter={false} />
      </MemoryRouter>,
    );
    expect(screen.queryByTestId('model-customization-submit-button')).not.toBeInTheDocument();

    releaseRun();
    await flushPromises();
    await flushPromises();

    expect(onSuccess).not.toHaveBeenCalled();
    expect(mockNotificationInfo).not.toHaveBeenCalled();
  });
});

const registeredModelArtifact = {
  artifact_id: 'model-1',
  name: 'model',
  metadata: {
    registeredModelName: 'ft-model',
    modelRegistryName: 'registry',
    modelVersionId: 'version-1',
    registeredModelId: 'registered-1',
  },
};

const renderWatchedFooter = (registerNotification: jest.Mock) =>
  render(
    <MemoryRouter>
      <NotificationWatcherContext.Provider
        value={{ registerNotification, unregisterNotification: jest.fn() }}
      >
        <Harness showFooter />
      </NotificationWatcherContext.Provider>
    </MemoryRouter>,
  );

const completionCallback = async (registerNotification: jest.Mock) => {
  fireEvent.click(screen.getByTestId('model-customization-submit-button'));
  await waitFor(() => expect(registerNotification).toHaveBeenCalledTimes(1));
  const registered: unknown = registerNotification.mock.calls[0]?.[0];
  if (
    typeof registered !== 'object' ||
    registered === null ||
    !('callback' in registered) ||
    typeof registered.callback !== 'function'
  ) {
    throw new Error('completion watcher was not registered');
  }
  return registered.callback(new AbortController().signal);
};

describe('FineTunePageFooter completion notice', () => {
  const mockRegisterNotification = jest.fn();

  beforeEach(() => {
    setupMocks();
    mockRegisterNotification.mockReset();
  });

  it('should open the model registry when the registered model artifact loads', async () => {
    mockGetPipelineRun.mockResolvedValue({ state: RuntimeStateKF.SUCCEEDED });
    mockListArtifactTasks.mockResolvedValue({
      artifact_tasks: [{ artifact_id: 'model-1' }],
    });
    mockGetArtifactResource.mockResolvedValue(registeredModelArtifact);

    renderWatchedFooter(mockRegisterNotification);

    const result = await completionCallback(mockRegisterNotification);

    expect(mockListArtifactTasks).toHaveBeenCalledWith(expect.anything(), {
      runIds: ['run-1'],
      pageSize: 100,
      pageToken: undefined,
    });
    expect(mockGetArtifactResource).toHaveBeenCalledWith(expect.anything(), 'model-1');
    expect(result.status).toBe(NotificationResponseStatus.SUCCESS);
    expect(result.actions?.[0]?.title).toBe('View in model registry');
  });

  it('should keep the run-details notice when an artifact request fails', async () => {
    const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    mockGetPipelineRun.mockResolvedValue({ state: RuntimeStateKF.SUCCEEDED });
    mockListArtifactTasks.mockResolvedValue({
      artifact_tasks: [{ artifact_id: 'model-1' }],
    });
    mockGetArtifactResource.mockRejectedValue(new Error('artifact unavailable'));

    try {
      renderWatchedFooter(mockRegisterNotification);

      const result = await completionCallback(mockRegisterNotification);

      expect(result.status).toBe(NotificationResponseStatus.SUCCESS);
      expect(result.actions?.[0]?.title).toBe('View run details');
    } finally {
      consoleErrorSpy.mockRestore();
    }
  });
});
