/* eslint-disable camelcase */
import { zodResolver } from '@hookform/resolvers/zod';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import { FormProvider, useForm, useFormContext } from 'react-hook-form';
import { useNavigate, useParams } from 'react-router';
import { mockConnectionTypeConfigMapObj } from '@odh-dashboard/k8s-core/__mocks__/mockConnectionType';
import S3FileExplorer from '@odh-dashboard/internal/concepts/fileExplorer/S3FileExplorer/S3FileExplorer';
import type { ExplorerFiles } from '@odh-dashboard/internal/concepts/fileExplorer/types';
import { TrackingProvider } from '~/__tests__/unit/testUtils/TrackingProvider';
import AutomlConfigure from '~/app/components/configure/AutomlConfigure';
import { useS3GetFileSchemaQuery } from '~/app/hooks/useS3GetFileSchemaQuery';
import { useS3GetFileRowCountQuery } from '~/app/hooks/useS3GetFileRowCountQuery';
import { createConfigureSchema } from '~/app/schemas/configure.schema';
import { formatMetricName } from '~/app/utilities/utils';
import {
  AUTOML_TRAINING_UPLOAD_MAX_BYTES,
  AUTOML_TRAINING_UPLOAD_TOO_MANY_FILES_DETAIL,
} from '~/app/utilities/automlTrainingDataFile';

const trackEvent = jest.fn();

const mockNotificationError = jest.fn();

const mockS3MutateAsync = jest.fn().mockResolvedValue({ uploaded: true, key: 'uploaded-key.csv' });
const mockCreateSecretMutateAsync = jest.fn();
const mockSecretRefresh = jest.fn();
const mockAutomlConnectionTypes = [
  mockConnectionTypeConfigMapObj({
    name: 's3',
    fields: [
      {
        type: 'short-text',
        name: 'Access key',
        envVar: 'AWS_ACCESS_KEY_ID',
        required: true,
        properties: {},
      },
      {
        type: 'hidden',
        name: 'Secret key',
        envVar: 'AWS_SECRET_ACCESS_KEY',
        required: true,
        properties: {},
      },
      {
        type: 'short-text',
        name: 'Endpoint',
        envVar: 'AWS_S3_ENDPOINT',
        required: true,
        properties: {},
      },
      {
        type: 'short-text',
        name: 'Bucket',
        envVar: 'AWS_S3_BUCKET',
        required: true,
        properties: {},
      },
    ],
  }),
];

jest.mock('react-router', () => ({
  ...jest.requireActual('react-router'),
  useNavigate: jest.fn(),
  useParams: jest.fn(),
}));

jest.mock('~/app/hooks/useS3GetFileSchemaQuery');
jest.mock('~/app/hooks/useS3GetFileRowCountQuery');

jest.mock('~/app/hooks/useNotification', () => ({
  useNotification: () => ({
    error: mockNotificationError,
    success: jest.fn(),
    warning: jest.fn(),
  }),
}));

jest.mock('@odh-dashboard/autox-core/ui/hooks', () => ({
  ...jest.requireActual('@odh-dashboard/autox-core/ui/hooks'),
  useCreateSecretMutation: jest.fn(() => ({ mutateAsync: mockCreateSecretMutateAsync })),
  useS3FileUploadMutation: jest.fn(() => ({
    mutateAsync: mockS3MutateAsync,
    isPending: false,
    reset: jest.fn(),
    variables: undefined,
  })),
}));

function getMockS3MutateAsync(): jest.Mock {
  return mockS3MutateAsync;
}

// Mock S3FileExplorer component
jest.mock('@odh-dashboard/internal/concepts/fileExplorer/S3FileExplorer/S3FileExplorer', () => ({
  __esModule: true,
  default: jest.fn(
    ({
      id,
      isOpen,
      onSelectFiles,
      onClose,
    }: {
      id: string;
      isOpen: boolean;
      onSelectFiles: (files: ExplorerFiles) => void;
      onClose: () => void;
    }) =>
      isOpen ? (
        <div data-testid="file-explorer-modal">
          <button
            data-testid={`file-explorer-select-${id.endsWith('-test') ? 'test-' : ''}file`}
            onClick={() => {
              const isTestData = id.endsWith('-test');
              const file = isTestData
                ? { path: '/test.csv', name: 'test.csv', type: 'csv' }
                : { path: '/data.csv', name: 'data.csv', type: 'csv' };
              onSelectFiles([file]);
              onClose();
            }}
          >
            Select File
          </button>
        </div>
      ) : null,
  ),
}));

// Mock SecretSelector — maps UUID to label like the real selector
jest.mock('@odh-dashboard/autox-core/ui/components/feature', () => {
  const MOCK_UUID_TO_DISPLAY_LABEL: Record<string, string> = {
    'secret-1': 'Test Secret 1',
    'secret-2': 'Test Secret 2',
    'secret-3': 'Invalid Secret',
  };

  const actual = jest.requireActual('@odh-dashboard/autox-core/ui/components/feature');

  return {
    ...actual,
    SecretSelector: ({
      onChange,
      onRefreshReady,
      value,
      dataTestId,
    }: {
      onChange: (
        secret:
          | {
              uuid: string;
              name: string;
              data: Record<string, string>;
              type?: string;
              invalid?: boolean;
            }
          | undefined,
      ) => void;
      value?: string;
      dataTestId?: string;
      onRefreshReady?: (refresh: () => Promise<unknown>) => void;
    }) => {
      jest.requireActual('react').useEffect(() => {
        onRefreshReady?.(mockSecretRefresh);
      }, [onRefreshReady]);

      return (
        <div data-testid={dataTestId}>
          <button
            data-testid={`${dataTestId}-select-secret-1`}
            onClick={() =>
              onChange({
                uuid: 'secret-1',
                name: 'Test Secret 1',
                data: { AWS_S3_BUCKET: 'test-bucket-1', AWS_DEFAULT_REGION: 'us-east-1' },
                type: 's3',
                invalid: false,
              })
            }
          >
            Select Secret 1
          </button>
          <button
            data-testid={`${dataTestId}-select-secret-2`}
            onClick={() =>
              onChange({
                uuid: 'secret-2',
                name: 'Test Secret 2',
                data: { AWS_S3_BUCKET: 'test-bucket-2', AWS_DEFAULT_REGION: 'us-east-1' },
                type: 's3',
                invalid: false,
              })
            }
          >
            Select Secret 2
          </button>
          <button
            data-testid={`${dataTestId}-select-invalid-secret`}
            onClick={() =>
              onChange({
                uuid: 'secret-3',
                name: 'Invalid Secret',
                data: {},
                type: 's3',
                invalid: true,
              })
            }
          >
            Select Invalid Secret
          </button>
          {value && (
            <div data-testid={`${dataTestId}-value`}>
              {MOCK_UUID_TO_DISPLAY_LABEL[value] ?? value}
            </div>
          )}
        </div>
      );
    },
  };
});

jest.mock('@odh-dashboard/internal/utilities/useWatchConnectionTypes', () => ({
  useWatchConnectionTypes: () => [mockAutomlConnectionTypes],
}));

// Mock DashboardPopupIconButton (match ConfigureFormGroup tests)
jest.mock('mod-arch-shared', () => ({
  DashboardPopupIconButton: ({ icon, ...props }: { icon: React.ReactNode }) => (
    <button type="button" {...props}>
      {icon}
    </button>
  ),
}));

const mockuseS3GetFileSchemaQuery = jest.mocked(useS3GetFileSchemaQuery);
const mockResetSchemaCache = jest.fn();
const mockUseNavigate = jest.mocked(useNavigate);
const mockUseParams = jest.mocked(useParams);

const MOCK_COLUMNS = [
  {
    name: 'approval_status',
    type: 'string' as const,
    task_type: 'binary' as const,
    unique_count: 2,
    values: ['approved', 'denied'],
  },
  {
    name: 'credit_score',
    type: 'integer' as const,
    task_type: 'regression' as const,
    unique_count: 3,
  },
  { name: 'income', type: 'double' as const, task_type: 'regression' as const, unique_count: 50 },
  {
    name: 'loan_amount',
    type: 'double' as const,
    task_type: 'regression' as const,
    unique_count: 40,
  },
  {
    name: 'risk_category',
    type: 'string' as const,
    task_type: 'multiclass' as const,
    unique_count: 3,
    values: ['low', 'medium', 'high'],
  },
];

const configureSchema = createConfigureSchema();

const showOtherPredictionTypes = () => {
  fireEvent.click(screen.getByTestId('prediction-type-show-other-toggle'));
};

const selectPredictionType = (type: string) => {
  const radio = screen.queryByTestId(`task-type-radio-${type}`);
  if (!radio) {
    showOtherPredictionTypes();
  }
  fireEvent.click(screen.getByTestId(`task-type-radio-${type}`));
};

const expectPredictionTypeSelected = (type: string) => {
  expect(screen.getByTestId(`task-type-card-${type}`)).toHaveClass('pf-m-selected');
};

const expectPredictionTypeEnabled = (type: string) => {
  expect(screen.getByTestId(`task-type-radio-${type}`)).not.toBeDisabled();
};

const expectPredictionTypeNotRecommended = (type: string) => {
  expect(screen.getByTestId(`task-type-badge-not-recommended-${type}`)).toBeInTheDocument();
};

const expectPredictionTypeRecommended = (type: string) => {
  expect(screen.getByTestId(`task-type-badge-recommended-${type}`)).toBeInTheDocument();
};

const FormWrapper: React.FC<{
  children: React.ReactNode;
  defaultValues?: Partial<typeof configureSchema.defaults>;
}> = ({ children, defaultValues }) => {
  const form = useForm({
    mode: 'onChange',
    resolver: zodResolver(configureSchema.full),
    defaultValues: { ...configureSchema.defaults, ...defaultValues },
  });
  return <FormProvider {...form}>{children}</FormProvider>;
};

// Create a QueryClient for tests
const createTestQueryClient = () =>
  new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
      },
    },
  });

// Wrapper component that provides QueryClient and Form context
const renderWithQueryClient = (
  component: React.ReactElement,
  defaultValues?: Partial<typeof configureSchema.defaults>,
) => {
  const queryClient = createTestQueryClient();
  return render(component, {
    wrapper: ({ children }) => (
      <QueryClientProvider client={queryClient}>
        <TrackingProvider trackEvent={trackEvent}>
          <FormWrapper defaultValues={defaultValues}>{children}</FormWrapper>
        </TrackingProvider>
      </QueryClientProvider>
    ),
  });
};

const renderComponent = (defaultValues?: Partial<typeof configureSchema.defaults>) =>
  renderWithQueryClient(<AutomlConfigure />, defaultValues);

const openConnectionModal = () => {
  fireEvent.click(screen.getByRole('button', { name: 'Add new connection' }));
};

const fillConnectionModal = async () => {
  const user = userEvent.setup();
  await user.type(screen.getByRole('textbox', { name: 'Connection name' }), 'my-connection');
  for (const envVar of [
    'AWS_ACCESS_KEY_ID',
    'AWS_SECRET_ACCESS_KEY',
    'AWS_S3_ENDPOINT',
    'AWS_S3_BUCKET',
  ]) {
    const field = screen.getByTestId(`field ${envVar}`);
    const input = field.matches('input') ? field : field.querySelector('input');
    if (!input) {
      throw new Error(`Expected connection input for ${envVar}`);
    }
    await user.type(input, `value-${envVar}`);
  }
  return user;
};

const renderWithInitialValues = (
  initialValues: Partial<typeof configureSchema.defaults> & {
    initialInputDataSecret?: Parameters<typeof AutomlConfigure>[0]['initialInputDataSecret'];
  },
  defaultValues?: Partial<typeof configureSchema.defaults>,
) => {
  const { initialInputDataSecret, ...schemaValues } = initialValues;
  return renderWithQueryClient(
    <AutomlConfigure initialInputDataSecret={initialInputDataSecret} />,
    { ...schemaValues, ...defaultValues },
  );
};

/**
 * Minimal FileList for jsdom. Supports indexed access, `item`, and `for...of`; not every browser FileList edge case.
 */
function createFileList(fileArr: File[]): FileList {
  const arr = [...fileArr];
  const list = Object.assign(arr, {
    length: arr.length,
    item(index: number): File | null {
      return arr[index] ?? null;
    },
    *[Symbol.iterator]() {
      for (let i = 0; i < arr.length; i++) {
        yield arr[i];
      }
    },
  });
  return list as unknown as FileList;
}

/** Partial `DataTransfer` for tests — jsdom has no real API; react-dropzone reads `types`/`files` on drop. */
function mockDataTransferForDrop(files: File[]) {
  return {
    files: createFileList(files),
    types: ['Files'],
    dropEffect: 'copy',
    effectAllowed: 'all',
  };
}

/**
 * Simulates drag-and-drop onto PatternFly `MultipleFileUpload` (react-dropzone root).
 * Requires training-data upload mode to be open so the training upload zone is mounted.
 *
 * Uses `dataTransfer.files` without `items` so file-selector reads via `dt.files`.
 */
function dropFilesOnTrainingDataUploadZone(files: File[]): void {
  fireEvent.drop(screen.getByTestId('training-data-upload-zone'), {
    dataTransfer: mockDataTransferForDrop(files),
  });
}

function readReconciledFormValues(output: Node): unknown {
  const text = output.textContent;
  if (text === null) {
    throw new Error('Expected reconciled form values to contain JSON text');
  }
  return JSON.parse(text);
}

describe('AutomlConfigure', () => {
  it.each(['binary', 'timeseries'] as const)(
    'should reconcile removed columns after a same-key %s schema refresh',
    async (taskType) => {
      let columns = ['old_target', 'old_time', 'old_id', 'old_covariate', 'safe'].map((name) => ({
        name,
        type: 'string' as const,
        task_type: 'binary' as const,
      }));
      mockuseS3GetFileSchemaQuery.mockImplementation(
        (_namespace, _secret, _bucket, key) =>
          ({
            data: key ? columns : [],
            isFetching: false,
            isPaused: false,
            resetSchemaCache: mockResetSchemaCache,
          }) as unknown as ReturnType<typeof useS3GetFileSchemaQuery>,
      );
      function Values() {
        const form = useFormContext();
        return <output data-testid="reconciled-form-values">{JSON.stringify(form.watch())}</output>;
      }
      const view = () => (
        <>
          <AutomlConfigure
            initialInputDataSecret={{
              uuid: 's',
              name: 'secret',
              data: { AWS_S3_BUCKET: 'bucket' },
              type: 's3',
              invalid: false,
            }}
          />
          <Values />
        </>
      );
      const { rerender } = renderWithQueryClient(view(), {
        train_data_secret_name: 'secret',
        train_data_bucket_name: 'bucket',
        train_data_file_key: 'train.csv',
        task_type: taskType,
        target_column: 'old_target',
        timestamp_column: 'old_time',
        id_column: 'old_id',
        known_covariates_names: ['old_covariate', 'safe'],
      });
      expect(readReconciledFormValues(screen.getByTestId('reconciled-form-values'))).toMatchObject({
        target_column: 'old_target',
      });
      if (taskType === 'timeseries') {
        expect(
          readReconciledFormValues(screen.getByTestId('reconciled-form-values')),
        ).toMatchObject({
          task_type: 'timeseries',
          timestamp_column: 'old_time',
          id_column: 'old_id',
          known_covariates_names: ['old_covariate', 'safe'],
        });
      }
      columns = ['safe', 'new_target', 'new_column'].map((name) => ({
        name,
        type: 'string' as const,
        task_type: 'binary' as const,
      }));
      rerender(view());
      await waitFor(() =>
        expect(
          readReconciledFormValues(screen.getByTestId('reconciled-form-values')),
        ).toMatchObject({
          train_data_file_key: 'train.csv',
          target_column: '',
          task_type: '',
          timestamp_column: '',
          id_column: '',
          known_covariates_names: ['safe'],
        }),
      );
    },
  );

  it.each([
    { dataset: 'training', paused: false },
    { dataset: 'test', paused: false },
    { dataset: 'training', paused: true },
    { dataset: 'test', paused: true },
  ])(
    'should expose a $dataset status while collapsed without the other file (paused: $paused)',
    ({ dataset, paused }) => {
      mockuseS3GetFileSchemaQuery.mockImplementation(
        (_namespace, _secret, _bucket, key) =>
          ({
            data: key ? MOCK_COLUMNS : [],
            isFetching: false,
            isPaused: Boolean(key) && paused,
            error: key && !paused ? new Error('Sample failed') : null,
            resetSchemaCache: mockResetSchemaCache,
          }) as unknown as ReturnType<typeof useS3GetFileSchemaQuery>,
      );
      renderWithQueryClient(
        <AutomlConfigure
          initialInputDataSecret={{
            uuid: 's',
            name: 'secret',
            data: { AWS_S3_BUCKET: 'bucket' },
            type: 's3',
            invalid: false,
          }}
        />,
        {
          train_data_secret_name: 'secret',
          train_data_bucket_name: 'bucket',
          dataset_split_mode: 'separate',
          train_data_file_key: dataset === 'training' ? 'train.csv' : '',
          test_data_file_key: dataset === 'test' ? 'test.csv' : '',
        },
      );
      const toggle = screen.getByTestId(`${dataset}-data-accordion-toggle`);
      if (toggle.getAttribute('aria-expanded') === 'true') {
        fireEvent.click(toggle);
      }
      expect(within(toggle).getByRole('status')).toHaveTextContent(
        paused ? 'Waiting for connection' : 'Sampling failed — open section to retry',
      );
      expect(within(toggle).getByRole('status')).toBeVisible();
    },
  );
  beforeEach(() => {
    jest.clearAllMocks();
    mockNotificationError.mockClear();
    jest.mocked(useS3GetFileRowCountQuery).mockReturnValue({
      data: { etag: 'object-v1', rowCount: 144, schemaRevision: undefined },
      isFetching: false,
      error: null,
    } as ReturnType<typeof useS3GetFileRowCountQuery>);
    mockuseS3GetFileSchemaQuery.mockImplementation(
      (_namespace, _secret, _bucket, key) =>
        ({
          data: key ? MOCK_COLUMNS : [],
          isLoading: false,
          isFetching: false,
          resetSchemaCache: mockResetSchemaCache,
        }) as unknown as ReturnType<typeof useS3GetFileSchemaQuery>,
    );
    mockUseNavigate.mockReturnValue(jest.fn());
    mockUseParams.mockReturnValue({ namespace: 'test-namespace' });
    // Reset the S3 upload mock to default resolved value
    mockS3MutateAsync.mockResolvedValue({ uploaded: true, key: 'uploaded-key.csv' });
    mockCreateSecretMutateAsync.mockResolvedValue(undefined);
    mockSecretRefresh.mockResolvedValue([]);
  });

  const renderSamplingFailure = (file: string, accordion: RegExp) => {
    const trainingRefetch = jest.fn();
    const testRefetch = jest.fn();
    mockuseS3GetFileSchemaQuery.mockImplementation(
      (_namespace, _secret, _bucket, key) =>
        ({
          refetch: key === 'train.csv' ? trainingRefetch : testRefetch,
          data: key === file ? [] : MOCK_COLUMNS,
          error: key === file ? new Error('Sample failed') : null,
          isLoading: false,
          isFetching: false,
          resetSchemaCache: mockResetSchemaCache,
        }) as unknown as ReturnType<typeof useS3GetFileSchemaQuery>,
    );
    renderWithInitialValues({
      initialInputDataSecret: {
        uuid: 'secret-1',
        name: 'Test Secret 1',
        data: { AWS_S3_BUCKET: 'test-bucket-1' },
        type: 's3',
        invalid: false,
      },
      dataset_split_mode: 'separate',
      train_data_secret_name: 'Test Secret 1',
      train_data_bucket_name: 'test-bucket-1',
      train_data_file_key: 'train.csv',
      test_data_file_key: 'test.csv',
    });
    fireEvent.click(screen.getByRole('button', { name: accordion }));
    return { trainingRefetch, testRefetch };
  };

  it.each([
    { file: 'train.csv', accordion: /1\. Training data/ },
    { file: 'test.csv', accordion: /2\. Test data/ },
  ])('should retry sampling $file while preserving its selection', ({ file, accordion }) => {
    const { trainingRefetch, testRefetch } = renderSamplingFailure(file, accordion);
    expect(screen.getByText('Unable to sample document data')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'View details' })).not.toBeInTheDocument();
    expect(screen.getByTestId('dataset-sampling-error')).toHaveTextContent(
      'An error occurred while sampling data from this document. Try again, or upload a different document.',
    );
    fireEvent.click(screen.getByTestId('dataset-sampling-retry'));
    expect(file === 'train.csv' ? trainingRefetch : testRefetch).toHaveBeenCalledTimes(1);
    expect(file === 'train.csv' ? testRefetch : trainingRefetch).not.toHaveBeenCalled();
    expect(mockuseS3GetFileSchemaQuery).toHaveBeenCalledWith(
      'test-namespace',
      'Test Secret 1',
      'test-bucket-1',
      file,
    );
    expect(screen.getByRole('button', { name: accordion })).toHaveTextContent(file);
  });

  it('should report automatic-mode training sampling failures as submission-blocking', async () => {
    const onDatasetSamplingBlockedChange = jest.fn();
    const refetch = jest.fn().mockResolvedValue({ isSuccess: false });
    mockuseS3GetFileSchemaQuery.mockImplementation(
      (_namespace, _secret, _bucket, key) =>
        ({
          data: key === 'train.csv' ? [] : MOCK_COLUMNS,
          error: key === 'train.csv' ? new Error('Sample failed') : null,
          isLoading: false,
          isFetching: false,
          refetch,
          resetSchemaCache: mockResetSchemaCache,
        }) as unknown as ReturnType<typeof useS3GetFileSchemaQuery>,
    );

    renderWithQueryClient(
      <AutomlConfigure
        initialInputDataSecret={{
          uuid: 'secret-1',
          name: 'Test Secret 1',
          data: { AWS_S3_BUCKET: 'test-bucket-1' },
          type: 's3',
          invalid: false,
        }}
        onDatasetSamplingBlockedChange={onDatasetSamplingBlockedChange}
      />,
      {
        dataset_split_mode: 'auto',
        train_data_secret_name: 'Test Secret 1',
        train_data_bucket_name: 'test-bucket-1',
        train_data_file_key: 'train.csv',
      },
    );

    await waitFor(() => expect(onDatasetSamplingBlockedChange).toHaveBeenCalledWith(true));
    fireEvent.click(screen.getByTestId('dataset-sampling-retry'));
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it.each(['unchanged', 'separate', 'round trip', 'connection', 'namespace'])(
    'should recount after a sampling retry only for the active automatic selection: %s',
    async (change) => {
      let finishRetry!: (result: { isSuccess: boolean }) => void;
      const refetch = jest.fn(
        () =>
          new Promise<{ isSuccess: boolean }>((resolve) => {
            finishRetry = resolve;
          }),
      );
      const recount = jest.fn();
      jest
        .mocked(useS3GetFileRowCountQuery)
        .mockReturnValue({ refetch: recount } as unknown as ReturnType<
          typeof useS3GetFileRowCountQuery
        >);
      mockuseS3GetFileSchemaQuery.mockReturnValue({
        data: [],
        error: new Error('Sample failed'),
        refetch,
        isFetching: false,
        resetSchemaCache: mockResetSchemaCache,
      } as unknown as ReturnType<typeof useS3GetFileSchemaQuery>);
      const { rerender } = renderWithInitialValues({
        initialInputDataSecret: {
          uuid: 'secret-1',
          name: 'Test Secret 1',
          data: { AWS_S3_BUCKET: 'test-bucket-1' },
          type: 's3',
          invalid: false,
        },
        dataset_split_mode: 'auto',
        train_data_secret_name: 'Test Secret 1',
        train_data_bucket_name: 'test-bucket-1',
        train_data_file_key: 'train.csv',
      });
      fireEvent.click(screen.getByTestId('dataset-sampling-retry'));
      if (change === 'separate' || change === 'round trip') {
        fireEvent.click(screen.getByTestId('dataset-split-separate'));
        if (change === 'round trip') {
          fireEvent.click(screen.getByTestId('dataset-split-auto'));
        }
      } else if (change === 'connection') {
        fireEvent.click(screen.getByTestId('aws-secret-selector-select-secret-2'));
      } else if (change === 'namespace') {
        mockUseParams.mockReturnValue({ namespace: 'other-namespace' });
        rerender(<AutomlConfigure />);
      }
      await act(async () => finishRetry({ isSuccess: true }));
      expect(recount).toHaveBeenCalledTimes(change === 'unchanged' ? 1 : 0);
    },
  );

  it('should explain paused automatic-mode sampling and hide the cached success message', async () => {
    const onDatasetSamplingBlockedChange = jest.fn();
    mockuseS3GetFileSchemaQuery.mockReturnValue({
      data: MOCK_COLUMNS,
      sample: {
        etag: 'object-v1',
        columns: MOCK_COLUMNS,
        sampleRows: [['value']],
        sampleSize: 1,
        parseWarnings: 0,
      },
      isLoading: false,
      isFetching: false,
      isPaused: true,
      resetSchemaCache: mockResetSchemaCache,
    } as unknown as ReturnType<typeof useS3GetFileSchemaQuery>);
    renderWithQueryClient(
      <AutomlConfigure onDatasetSamplingBlockedChange={onDatasetSamplingBlockedChange} />,
      {
        dataset_split_mode: 'auto',
        train_data_secret_name: 'secret',
        train_data_bucket_name: 'bucket',
        train_data_file_key: 'train.csv',
      },
    );
    expect(screen.getByRole('status')).toHaveTextContent(
      'Waiting for connection to sample training data',
    );
    expect(screen.queryByTestId('training-data-load-success')).not.toBeInTheDocument();
    await waitFor(() => expect(onDatasetSamplingBlockedChange).toHaveBeenCalledWith(true));
  });

  describe('initial state - no secret selected', () => {
    it('should track a successfully created connection through the shared modal', async () => {
      renderComponent();
      openConnectionModal();
      await fillConnectionModal();
      await userEvent.setup().click(screen.getByRole('button', { name: 'Add connection' }));

      await waitFor(() =>
        expect(trackEvent).toHaveBeenCalledWith('AutoML S3 Connection Created', {
          outcome: 'submit',
          success: true,
        }),
      );
      expect(trackEvent).toHaveBeenCalledTimes(1);
    });

    it('should show the mapped create error and track a failed connection creation', async () => {
      mockCreateSecretMutateAsync.mockRejectedValueOnce(new Error('create backend detail'));
      renderComponent();
      openConnectionModal();
      await fillConnectionModal();
      await userEvent.setup().click(screen.getByRole('button', { name: 'Add connection' }));

      expect(await screen.findByText('create backend detail')).toBeInTheDocument();
      expect(trackEvent).toHaveBeenCalledWith('AutoML S3 Connection Created', {
        outcome: 'submit',
        success: false,
        error: 'actionFailed',
      });
      expect(trackEvent).toHaveBeenCalledTimes(1);
    });

    it('should show the mapped submit error after connection creation succeeds', async () => {
      mockSecretRefresh.mockRejectedValueOnce(new Error('submit backend detail'));
      renderComponent();
      openConnectionModal();
      await fillConnectionModal();
      await userEvent.setup().click(screen.getByRole('button', { name: 'Add connection' }));

      expect(await screen.findByText('submit backend detail')).toBeInTheDocument();
    });

    it('should clear a missing connection warning when navigating to another project', async () => {
      mockSecretRefresh.mockResolvedValueOnce([]);
      const { rerender } = renderComponent();
      openConnectionModal();
      await fillConnectionModal();
      await userEvent.setup().click(screen.getByRole('button', { name: 'Add connection' }));
      expect(await screen.findByText('Connection added')).toBeInTheDocument();
      rerender(<AutomlConfigure />);
      expect(screen.getByText('Connection added')).toBeInTheDocument();

      mockUseParams.mockReturnValue({ namespace: 'other-namespace' });
      rerender(<AutomlConfigure />);
      expect(screen.queryByText('Connection added')).not.toBeInTheDocument();
      expect(
        screen.queryByText(/The connection was created but could not be loaded/),
      ).not.toBeInTheDocument();
    });

    it.each([false, true])(
      'should ignore connection refresh results after navigation (round trip: %s)',
      async (roundTrip) => {
        let finishRefresh: (secrets: unknown[]) => void = () => {
          throw new Error('Refresh has not started');
        };
        mockSecretRefresh.mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              finishRefresh = resolve;
            }),
        );
        const { rerender } = renderComponent();
        openConnectionModal();
        await fillConnectionModal();
        await userEvent.setup().click(screen.getByRole('button', { name: 'Add connection' }));
        await waitFor(() => expect(mockSecretRefresh).toHaveBeenCalled());
        mockUseParams.mockReturnValue({ namespace: 'other-namespace' });
        rerender(<AutomlConfigure />);
        if (roundTrip) {
          mockUseParams.mockReturnValue({ namespace: 'test-namespace' });
          rerender(<AutomlConfigure />);
        }
        await act(async () =>
          finishRefresh([
            {
              uuid: 'old-secret',
              name: 'my-connection',
              type: 's3',
              data: {
                AWS_ACCESS_KEY_ID: 'key',
                AWS_SECRET_ACCESS_KEY: 'secret',
                AWS_S3_ENDPOINT: 'endpoint',
                AWS_S3_BUCKET: 'old-bucket',
              },
            },
          ]),
        );
        expect(screen.queryByTestId('aws-secret-selector-value')).not.toBeInTheDocument();
        expect(mockuseS3GetFileSchemaQuery).not.toHaveBeenCalledWith(
          'other-namespace',
          'my-connection',
          expect.anything(),
          expect.anything(),
        );
      },
    );

    it.each([false, true])(
      'should ignore connection creation after project navigation (round trip: %s)',
      async (roundTrip) => {
        let finishCreation: () => void = () => {
          throw new Error('Creation has not started');
        };
        mockCreateSecretMutateAsync.mockImplementationOnce(
          () =>
            new Promise<void>((resolve) => {
              finishCreation = resolve;
            }),
        );
        const { rerender } = renderComponent();
        openConnectionModal();
        await fillConnectionModal();
        await userEvent.setup().click(screen.getByRole('button', { name: 'Add connection' }));
        await waitFor(() => expect(mockCreateSecretMutateAsync).toHaveBeenCalled());
        mockUseParams.mockReturnValue({ namespace: 'other-namespace' });
        rerender(<AutomlConfigure />);
        if (roundTrip) {
          mockUseParams.mockReturnValue({ namespace: 'test-namespace' });
          rerender(<AutomlConfigure />);
        }
        openConnectionModal();
        await act(async () => finishCreation());
        expect(screen.getByRole('dialog', { name: /^Add a connection/ })).toBeInTheDocument();
        expect(mockSecretRefresh).not.toHaveBeenCalled();
        expect(screen.queryByTestId('aws-secret-selector-value')).not.toBeInTheDocument();
      },
    );

    it('should track cancellation through the shared modal', async () => {
      renderComponent();
      openConnectionModal();
      await userEvent.setup().click(screen.getByRole('button', { name: 'Cancel' }));

      expect(trackEvent).toHaveBeenCalledWith('AutoML S3 Connection Created', {
        outcome: 'cancel',
      });
      expect(trackEvent).toHaveBeenCalledTimes(1);
    });

    it('should NOT show training data source toggle when no secret is selected', () => {
      renderComponent();

      expect(screen.queryByRole('button', { name: 'Upload new file' })).not.toBeInTheDocument();
    });

    it('should display an empty state when no secret is selected', () => {
      renderComponent();

      const dataSplitting = screen.getByText('Data splitting');
      const documentsHeading = screen.getByRole('heading', { name: 'Documents' });
      expect(
        dataSplitting.compareDocumentPosition(documentsHeading) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      expect(screen.getByText('1. Choose a connection')).toBeInTheDocument();
      expect(
        screen.getByText(
          'Select or upload the CSV file used to train your model. Choose from an existing connection, create a new connection, or upload a file.',
        ),
      ).toBeInTheDocument();

      expect(
        screen.getByText('Select a file from your S3 connection or upload a file to get started'),
      ).toBeInTheDocument();
      expect(
        screen.getByText(
          'In order to configure details and run an experiment, select a file or upload one in the Documents section.',
        ),
      ).toBeInTheDocument();
    });

    it('should NOT display the "Browse bucket" button when no secret is selected', () => {
      renderComponent();

      expect(screen.queryByRole('button', { name: 'Browse bucket' })).not.toBeInTheDocument();
    });
  });

  describe('secret selection', () => {
    it('should show training data source toggle when a secret is selected', () => {
      renderComponent();

      fireEvent.click(screen.getByTestId('aws-secret-selector-select-secret-1'));

      expect(screen.getByRole('button', { name: 'Upload new file' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Select file from bucket' })).toBeInTheDocument();
    });

    it('should display the "Browse bucket" button when a secret is selected', () => {
      renderComponent();

      const selectButton = screen.getByTestId('aws-secret-selector-select-secret-1');
      fireEvent.click(selectButton);

      expect(screen.getByRole('button', { name: 'Browse bucket' })).toBeInTheDocument();
    });

    it('should show selected-files UI when "Select file from bucket" is selected (default)', () => {
      renderComponent();
      fireEvent.click(screen.getByTestId('aws-secret-selector-select-secret-1'));

      expect(screen.getByRole('heading', { name: 'Select file from bucket' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Browse bucket' })).toBeInTheDocument();
      expect(
        screen.queryByText(/Drop a file here or browse to select a file/),
      ).not.toBeInTheDocument();
    });

    it('should show upload dropzone when "Upload new file" is selected', () => {
      renderComponent();
      fireEvent.click(screen.getByTestId('aws-secret-selector-select-secret-1'));
      fireEvent.click(screen.getByRole('button', { name: 'Upload new file' }));

      expect(
        screen.queryByRole('heading', { name: 'Select file from bucket' }),
      ).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Browse bucket' })).not.toBeInTheDocument();
      expect(screen.getByText(/Drop a file here or browse to select a file/)).toBeInTheDocument();
    });

    it('should not upload an oversized file and should show a notification', () => {
      renderComponent();
      fireEvent.click(screen.getByTestId('aws-secret-selector-select-secret-1'));
      fireEvent.click(screen.getByRole('button', { name: 'Upload new file' }));

      const fileInput = screen.getByTestId('automl-upload-file-input');

      const largeFile = new File(['x'], 'big.csv', { type: 'text/csv' });
      Object.defineProperty(largeFile, 'size', { value: AUTOML_TRAINING_UPLOAD_MAX_BYTES + 1 });

      getMockS3MutateAsync().mockClear();
      fireEvent.change(fileInput, { target: { files: [largeFile] } });

      expect(getMockS3MutateAsync()).not.toHaveBeenCalled();
      expect(mockNotificationError).toHaveBeenCalledWith(
        'File too large',
        'File size must be 32 MiB or less.',
      );
    });

    it('should not upload a disallowed file type and should show a notification', () => {
      renderComponent();
      fireEvent.click(screen.getByTestId('aws-secret-selector-select-secret-1'));
      fireEvent.click(screen.getByRole('button', { name: 'Upload new file' }));

      const fileInput = screen.getByTestId('automl-upload-file-input');

      const badFile = new File(['x'], 'run.exe', { type: 'application/octet-stream' });
      getMockS3MutateAsync().mockClear();
      fireEvent.change(fileInput, { target: { files: [badFile] } });

      expect(getMockS3MutateAsync()).not.toHaveBeenCalled();
      expect(mockNotificationError).toHaveBeenCalledWith(
        'Invalid file type',
        'File type must be CSV.',
      );
    });

    it.each(['drop', 'replacement'])(
      'should reject CSV MIME with a non-CSV key before a %s upload',
      async (path) => {
        renderComponent();
        fireEvent.click(screen.getByTestId('aws-secret-selector-select-secret-1'));
        fireEvent.click(screen.getByRole('button', { name: 'Upload new file' }));
        const file = new File(['name\nvalue'], 'report.txt', { type: 'text/csv' });
        if (path === 'drop') {
          dropFilesOnTrainingDataUploadZone([file]);
        } else {
          fireEvent.change(screen.getByTestId('automl-upload-file-input'), {
            target: { files: [file] },
          });
        }
        await waitFor(() =>
          expect(mockNotificationError).toHaveBeenCalledWith(
            'Invalid file type',
            'File type must be CSV.',
          ),
        );
        expect(mockS3MutateAsync).not.toHaveBeenCalled();
      },
    );

    it('should normalize Windows CSV metadata while retaining its name and content', async () => {
      renderComponent();
      fireEvent.click(screen.getByTestId('aws-secret-selector-select-secret-1'));
      fireEvent.click(screen.getByRole('button', { name: 'Upload new file' }));
      const file = new File(['name\nvalue'], 'report.CSV', {
        type: 'application/vnd.ms-excel',
        lastModified: 123,
      });
      dropFilesOnTrainingDataUploadZone([file]);
      await waitFor(() => expect(mockS3MutateAsync).toHaveBeenCalledTimes(1));
      const uploaded: File = mockS3MutateAsync.mock.calls[0][0].file;
      expect(mockS3MutateAsync.mock.calls[0][0].key).toBe('report.CSV');
      expect(uploaded.name).toBe('report.CSV');
      expect(uploaded.type).toBe('text/csv');
      expect(uploaded.lastModified).toBe(123);
      const content = new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(reader.error);
        reader.readAsText(uploaded);
      });
      await expect(content).resolves.toBe('name\nvalue');
    });

    it('should return focus to Upload after removing an uploaded file', async () => {
      const user = userEvent.setup();
      renderComponent();
      await user.click(screen.getByTestId('aws-secret-selector-select-secret-1'));
      await user.click(screen.getByRole('button', { name: 'Upload new file' }));
      fireEvent.change(screen.getByTestId('automl-upload-file-input'), {
        target: { files: [new File(['name\nvalue'], 'report.csv', { type: 'text/csv' })] },
      });
      await waitFor(() =>
        expect(screen.getByTestId('uploaded-file-cell')).toHaveTextContent('uploaded-key.csv'),
      );
      await user.click(screen.getByRole('button', { name: 'Uploaded file actions' }));
      const remove = screen.getByRole('menuitem', { name: 'Remove' });
      remove.focus();
      await user.keyboard('{Enter}');
      await waitFor(() =>
        expect(
          within(screen.getByTestId('training-data-upload-zone')).getByRole('button', {
            name: 'Upload',
          }),
        ).toHaveFocus(),
      );
    });

    describe('MultipleFileUpload drag-and-drop', () => {
      it.each(['connection', 'namespace'])(
        'should not start an upload if the %s changes while extracting dropped files',
        async (change) => {
          const { rerender } = renderComponent();
          fireEvent.click(screen.getByTestId('aws-secret-selector-select-secret-1'));
          fireEvent.click(screen.getByRole('button', { name: 'Upload new file' }));

          dropFilesOnTrainingDataUploadZone([
            new File(['training rows'], 'stale.csv', { type: 'text/csv' }),
          ]);
          if (change === 'connection') {
            fireEvent.click(screen.getByTestId('aws-secret-selector-select-secret-2'));
          } else {
            mockUseParams.mockReturnValue({ namespace: 'other-namespace' });
            rerender(<AutomlConfigure />);
          }
          // Flush Dropzone's asynchronous file extraction after the connection reset.
          await act(async () => undefined);

          expect(mockS3MutateAsync).not.toHaveBeenCalled();
          expect(screen.queryByText('stale.csv')).not.toBeInTheDocument();
          expect(mockNotificationError).not.toHaveBeenCalled();
        },
      );

      it('should show a notification when a disallowed file type is dropped', async () => {
        renderComponent();
        fireEvent.click(screen.getByTestId('aws-secret-selector-select-secret-1'));
        fireEvent.click(screen.getByRole('button', { name: 'Upload new file' }));

        const badFile = new File(['x'], 'run.exe', { type: 'application/octet-stream' });
        getMockS3MutateAsync().mockClear();
        dropFilesOnTrainingDataUploadZone([badFile]);

        expect(getMockS3MutateAsync()).not.toHaveBeenCalled();
        await waitFor(() => {
          expect(mockNotificationError).toHaveBeenCalledWith(
            'Invalid file type',
            'File type must be CSV.',
          );
        });
      });

      it('should show a notification when an oversized file is dropped', async () => {
        renderComponent();
        fireEvent.click(screen.getByTestId('aws-secret-selector-select-secret-1'));
        fireEvent.click(screen.getByRole('button', { name: 'Upload new file' }));

        const largeFile = new File(['x'], 'big.csv', { type: 'text/csv' });
        Object.defineProperty(largeFile, 'size', { value: AUTOML_TRAINING_UPLOAD_MAX_BYTES + 1 });
        getMockS3MutateAsync().mockClear();
        dropFilesOnTrainingDataUploadZone([largeFile]);

        expect(getMockS3MutateAsync()).not.toHaveBeenCalled();
        await waitFor(() => {
          expect(mockNotificationError).toHaveBeenCalledWith(
            'File too large',
            'File size must be 32 MiB or less.',
          );
        });
      });

      it('should show a notification when more than one file is dropped', async () => {
        renderComponent();
        fireEvent.click(screen.getByTestId('aws-secret-selector-select-secret-1'));
        fireEvent.click(screen.getByRole('button', { name: 'Upload new file' }));

        const fileA = new File(['a'], 'a.csv', { type: 'text/csv' });
        const fileB = new File(['b'], 'b.csv', { type: 'text/csv' });
        getMockS3MutateAsync().mockClear();
        dropFilesOnTrainingDataUploadZone([fileA, fileB]);

        expect(getMockS3MutateAsync()).not.toHaveBeenCalled();
        await waitFor(() => {
          expect(mockNotificationError).toHaveBeenCalledWith(
            'Too many files',
            AUTOML_TRAINING_UPLOAD_TOO_MANY_FILES_DETAIL,
          );
        });
      });

      it('should upload an allowed file dropped on the zone', async () => {
        renderComponent();
        fireEvent.click(screen.getByTestId('aws-secret-selector-select-secret-1'));
        fireEvent.click(screen.getByRole('button', { name: 'Upload new file' }));

        const goodFile = new File(['hello'], 'training.csv', { type: 'text/csv' });
        getMockS3MutateAsync().mockClear();
        dropFilesOnTrainingDataUploadZone([goodFile]);

        await waitFor(() => {
          expect(getMockS3MutateAsync()).toHaveBeenCalledWith(
            expect.objectContaining({
              namespace: 'test-namespace',
              secretName: 'Test Secret 1',
              bucket: 'test-bucket-1',
              key: 'training.csv',
              file: goodFile,
            }),
          );
        });
        expect(mockNotificationError).not.toHaveBeenCalled();
      });
    });

    it('should upload an allowed file from the native file input', async () => {
      renderComponent();
      fireEvent.click(screen.getByTestId('aws-secret-selector-select-secret-1'));
      fireEvent.click(screen.getByRole('button', { name: 'Upload new file' }));

      const fileInput = screen.getByTestId('automl-upload-file-input');

      const goodFile = new File(['hello'], 'training.csv', { type: 'text/csv' });
      getMockS3MutateAsync().mockClear();
      fireEvent.change(fileInput, { target: { files: [goodFile] } });

      await waitFor(() => {
        expect(getMockS3MutateAsync()).toHaveBeenCalledWith(
          expect.objectContaining({
            namespace: 'test-namespace',
            secretName: 'Test Secret 1',
            bucket: 'test-bucket-1',
            key: 'training.csv',
            file: goodFile,
          }),
        );
      });
      expect(mockNotificationError).not.toHaveBeenCalled();
    });

    it('should show human-readable error for max collision attempts (409)', async () => {
      renderComponent();
      fireEvent.click(screen.getByTestId('aws-secret-selector-select-secret-1'));
      fireEvent.click(screen.getByRole('button', { name: 'Upload new file' }));

      const fileInput = screen.getByTestId('automl-upload-file-input');

      const file = new File(['hello'], 'collision.csv', { type: 'text/csv' });
      getMockS3MutateAsync().mockClear();
      getMockS3MutateAsync().mockRejectedValue(
        new Error('unable to find unique filename after 10 attempts'),
      );

      fireEvent.change(fileInput, { target: { files: [file] } });

      await waitFor(() => {
        expect(mockNotificationError).toHaveBeenCalledWith(
          'Failed to upload file',
          'A file with this name already exists and no unique name could be generated. Please rename your file or delete existing files with similar names.',
        );
      });
    });

    it('should show the newly selected secret name when switching secrets', () => {
      renderComponent();

      fireEvent.click(screen.getByTestId('aws-secret-selector-select-secret-1'));
      expect(screen.getByTestId('aws-secret-selector-value')).toHaveTextContent('Test Secret 1');

      fireEvent.click(screen.getByTestId('aws-secret-selector-select-secret-2'));
      expect(screen.getByTestId('aws-secret-selector-value')).toHaveTextContent('Test Secret 2');
    });

    it('should extract bucket name from secret data when a secret is selected', () => {
      renderComponent();

      // Select first secret with bucket data
      const selectButton1 = screen.getByTestId('aws-secret-selector-select-secret-1');
      fireEvent.click(selectButton1);

      expect(screen.getByTestId('aws-secret-selector-value')).toHaveTextContent('Test Secret 1');
      expect(screen.getByRole('button', { name: 'Browse bucket' })).toBeInTheDocument();

      // Select second secret with different bucket data
      const selectButton2 = screen.getByTestId('aws-secret-selector-select-secret-2');
      fireEvent.click(selectButton2);

      expect(screen.getByTestId('aws-secret-selector-value')).toHaveTextContent('Test Secret 2');
      expect(screen.getByRole('button', { name: 'Browse bucket' })).toBeInTheDocument();
    });

    it('should display the "Configure details" fields when a file is selected', () => {
      renderComponent();

      // Initially should show empty state
      expect(
        screen.getByText('Select a file from your S3 connection or upload a file to get started'),
      ).toBeInTheDocument();

      // Select a secret
      const selectButton = screen.getByTestId('aws-secret-selector-select-secret-1');
      fireEvent.click(selectButton);

      // Empty state should still be shown (no file selected yet)
      expect(
        screen.getByText('Select a file from your S3 connection or upload a file to get started'),
      ).toBeInTheDocument();

      // Select a file via the file explorer
      fireEvent.click(screen.getByRole('button', { name: 'Browse bucket' }));
      fireEvent.click(screen.getByTestId('file-explorer-select-file'));

      // Empty state should be hidden
      expect(
        screen.queryByText('Select a file from your S3 connection or upload a file to get started'),
      ).not.toBeInTheDocument();

      // Target column and prediction type helper should be visible once a file is selected
      expect(screen.getByTestId('target_column-select')).toBeInTheDocument();
      expect(screen.getByText('Prediction type')).toBeInTheDocument();
      expect(
        screen.getByText(
          'To view prediction type options, first complete the Target column field.',
        ),
      ).toBeInTheDocument();
      expect(screen.queryByTestId('task-type-card-binary')).not.toBeInTheDocument();
      expect(screen.queryByText('Top models to consider')).not.toBeInTheDocument();

      // Select a target column — auto-selects binary prediction type and shows top models
      fireEvent.click(screen.getByTestId('target_column-select'));
      fireEvent.click(screen.getByRole('option', { name: /approval_status/ }));

      expect(screen.getByText('Binary classification')).toBeInTheDocument();
      expect(screen.getByText('Top models to consider')).toBeInTheDocument();
    });
  });

  describe('selected training data file table', () => {
    beforeEach(() => {
      mockuseS3GetFileSchemaQuery.mockImplementation(
        (_namespace, _secret, _bucket, key) =>
          ({
            data: key ? MOCK_COLUMNS : [],
            sample: key
              ? {
                  etag: 'object-v1',
                  columns: MOCK_COLUMNS,
                  sampleRows: [MOCK_COLUMNS.map(() => 'value')],
                  sampleSize: 1,
                  parseWarnings: 0,
                }
              : undefined,
            isLoading: false,
            isFetching: false,
            resetSchemaCache: mockResetSchemaCache,
          }) as unknown as ReturnType<typeof useS3GetFileSchemaQuery>,
      );
    });

    it('should hide a matching cached count when reactivating automatic mode offline', () => {
      const countState = {
        data: { rowCount: 144, etag: 'object-v1' },
        isFetching: false,
        isPaused: false,
        error: null,
      };
      jest
        .mocked(useS3GetFileRowCountQuery)
        .mockImplementation(() => countState as ReturnType<typeof useS3GetFileRowCountQuery>);
      renderComponent();
      fireEvent.click(screen.getByTestId('aws-secret-selector-select-secret-1'));
      fireEvent.click(screen.getByTestId('browse-bucket-button'));
      fireEvent.click(screen.getByTestId('file-explorer-select-file'));
      expect(screen.getByTestId('training-data-load-success')).toBeVisible();
      fireEvent.click(screen.getByTestId('dataset-split-separate'));
      countState.isPaused = true;
      fireEvent.click(screen.getByTestId('dataset-split-auto'));
      expect(screen.queryByTestId('training-data-load-success')).not.toBeInTheDocument();
      expect(screen.queryByTestId('training-data-row-count-unverified')).not.toBeInTheDocument();
      expect(screen.getByText('Waiting for connection to count rows…')).toBeVisible();
      fireEvent.click(screen.getByTestId('dataset-split-separate'));
      countState.isPaused = false;
      fireEvent.click(screen.getByTestId('dataset-split-auto'));
      expect(screen.getByTestId('training-data-load-success')).toBeVisible();
    });

    it.each([undefined, 'object-v2'])(
      'should avoid a combined confirmation without matching object versions (%s)',
      (etag) => {
        jest.mocked(useS3GetFileRowCountQuery).mockReturnValue({
          data: { rowCount: 144, etag },
          isFetching: false,
          error: null,
        } as ReturnType<typeof useS3GetFileRowCountQuery>);
        renderComponent();
        fireEvent.click(screen.getByTestId('aws-secret-selector-select-secret-1'));
        fireEvent.click(screen.getByTestId('browse-bucket-button'));
        fireEvent.click(screen.getByTestId('file-explorer-select-file'));
        if (etag) {
          expect(screen.queryByTestId('training-data-load-success')).not.toBeInTheDocument();
          expect(screen.getByRole('button', { name: 'Refresh row count' })).toBeInTheDocument();
        } else {
          expect(screen.queryByTestId('training-data-load-success')).not.toBeInTheDocument();
          expect(screen.getByTestId('training-data-row-count-unverified')).toHaveTextContent(
            'Unverified row count: 144 data records.',
          );
          expect(screen.getByTestId('training-data-row-count-unverified')).toHaveTextContent(
            'cannot be verified against the preview',
          );
        }
      },
    );

    it('should NOT display the selected file table when no file is selected', () => {
      renderComponent();

      // Select a secret so the "Browse bucket" button appears
      fireEvent.click(screen.getByTestId('aws-secret-selector-select-secret-1'));

      expect(
        screen.queryByRole('grid', { name: 'Selected training data file' }),
      ).not.toBeInTheDocument();
    });

    it('should display the selected file table after selecting a file', () => {
      renderComponent();

      // Select a secret
      fireEvent.click(screen.getByTestId('aws-secret-selector-select-secret-1'));

      // Open file explorer and select a file
      fireEvent.click(screen.getByRole('button', { name: 'Browse bucket' }));
      fireEvent.click(screen.getByTestId('file-explorer-select-file'));

      // Verify the table appears with correct content
      const table = screen.getByRole('grid', { name: 'Selected training data file' });
      expect(table).toBeInTheDocument();
      expect(screen.getByText('data.csv')).toBeInTheDocument();
      expect(screen.getByText('csv')).toBeInTheDocument();
      expect(screen.getByTestId('training-data-load-success')).toHaveTextContent(
        `Successfully loaded 144 rows with ${MOCK_COLUMNS.length} columns`,
      );
      expect(screen.queryByTestId('training-data-sampling-warning')).not.toBeInTheDocument();
    });

    it.each([false, true])(
      'should warn about skipped sample records even when row counting fails: %s',
      (countFailed) => {
        mockuseS3GetFileSchemaQuery.mockReturnValue({
          data: MOCK_COLUMNS,
          sample: {
            etag: 'object-v1',
            columns: MOCK_COLUMNS,
            sampleRows: [MOCK_COLUMNS.map(() => 'value')],
            sampleSize: 1,
            parseWarnings: 2,
          },
          isLoading: false,
          isFetching: false,
          resetSchemaCache: mockResetSchemaCache,
        } as unknown as ReturnType<typeof useS3GetFileSchemaQuery>);
        if (countFailed) {
          jest.mocked(useS3GetFileRowCountQuery).mockReturnValue({
            data: undefined,
            isFetching: false,
            error: new Error('Count failed'),
          } as ReturnType<typeof useS3GetFileRowCountQuery>);
        }
        renderComponent();
        fireEvent.click(screen.getByTestId('aws-secret-selector-select-secret-1'));
        fireEvent.click(screen.getByTestId('browse-bucket-button'));
        fireEvent.click(screen.getByTestId('file-explorer-select-file'));

        expect(screen.getByTestId('training-data-sampling-warning')).toHaveTextContent(
          'Skipped 2 malformed records while sampling the schema.',
        );
        expect(screen.getByTestId('training-data-sampling-warning')).toHaveTextContent(
          'The whole-file record count may include these records. Review the file before continuing.',
        );
        if (!countFailed) {
          expect(screen.getByTestId('training-data-load-success')).toHaveTextContent(
            `File contains 144 data records. Schema inferred from 1 sampled row with ${MOCK_COLUMNS.length} columns.`,
          );
        }
        fireEvent.click(screen.getByRole('button', { name: 'Remove selection' }));
        expect(screen.queryByTestId('training-data-sampling-warning')).not.toBeInTheDocument();
      },
    );

    it.each(['automatic', 'separate'])(
      'should show data splitting help appropriate for %s mode',
      async (mode) => {
        renderComponent();
        if (mode === 'separate') {
          fireEvent.click(screen.getByTestId('dataset-split-separate'));
        }
        fireEvent.click(screen.getByRole('button', { name: 'More info for data splitting' }));
        const automaticCopy =
          'The system uses 80% of your data to train the model and 20% to test how well it learned.';
        const separateCopy =
          'The system uses your supplied training and test files instead of splitting a single file.';
        await waitFor(() =>
          expect(
            screen.getByText(mode === 'automatic' ? automaticCopy : separateCopy),
          ).toBeVisible(),
        );
        expect(
          screen.queryByText(mode === 'automatic' ? separateCopy : automaticCopy),
        ).not.toBeInTheDocument();
      },
    );

    it.each([
      { state: 'loading', isLoading: true, isFetching: false, error: null },
      { state: 'refetching', isLoading: false, isFetching: true, error: null },
      { state: 'failed', isLoading: false, isFetching: false, error: new Error('Schema failed') },
    ])('should hide the success message when the schema is $state', (queryState) => {
      const schemaQuery = {
        data: MOCK_COLUMNS,
        sample: {
          etag: 'object-v1',
          columns: MOCK_COLUMNS,
          sampleRows: [MOCK_COLUMNS.map(() => 'value')],
          sampleSize: 1,
          parseWarnings: 0,
        },
        ...queryState,
        resetSchemaCache: mockResetSchemaCache,
      };
      mockuseS3GetFileSchemaQuery.mockReturnValue(
        schemaQuery as unknown as ReturnType<typeof useS3GetFileSchemaQuery>,
      );
      const { rerender } = renderComponent();
      fireEvent.click(screen.getByTestId('aws-secret-selector-select-secret-1'));
      fireEvent.click(screen.getByTestId('browse-bucket-button'));
      fireEvent.click(screen.getByTestId('file-explorer-select-file'));

      expect(screen.queryByTestId('training-data-load-success')).not.toBeInTheDocument();
      mockuseS3GetFileSchemaQuery.mockReturnValue({
        ...schemaQuery,
        isLoading: false,
        isFetching: false,
        error: null,
      } as unknown as ReturnType<typeof useS3GetFileSchemaQuery>);
      rerender(<AutomlConfigure />);
      expect(screen.getByTestId('training-data-load-success')).toBeVisible();
    });

    it.each([
      { schemaEtag: undefined, countEtag: undefined },
      { schemaEtag: 'object-v1', countEtag: undefined },
      { schemaEtag: undefined, countEtag: 'object-v1' },
    ])(
      'should mark a count unverified and require a recount after a schema refresh without both ETags: %j',
      ({ schemaEtag, countEtag }) => {
        const schemaQuery = {
          data: MOCK_COLUMNS,
          sample: {
            etag: schemaEtag,
            columns: MOCK_COLUMNS,
            sampleRows: [MOCK_COLUMNS.map(() => 'value')],
            sampleSize: 1,
            parseWarnings: 0,
          },
          dataUpdatedAt: 100,
          schemaRevision: 100,
          isLoading: false,
          isFetching: false,
          resetSchemaCache: mockResetSchemaCache,
        };
        mockuseS3GetFileSchemaQuery.mockReturnValue(
          schemaQuery as unknown as ReturnType<typeof useS3GetFileSchemaQuery>,
        );
        jest.mocked(useS3GetFileRowCountQuery).mockReturnValue({
          data: { etag: countEtag, rowCount: 144, schemaRevision: 100 },
          isFetching: false,
          error: null,
        } as ReturnType<typeof useS3GetFileRowCountQuery>);
        const { rerender } = renderComponent();
        fireEvent.click(screen.getByTestId('aws-secret-selector-select-secret-1'));
        fireEvent.click(screen.getByTestId('browse-bucket-button'));
        fireEvent.click(screen.getByTestId('file-explorer-select-file'));
        expect(screen.queryByTestId('training-data-load-success')).not.toBeInTheDocument();
        expect(screen.getByTestId('training-data-row-count-unverified')).toHaveTextContent(
          'Unverified row count: 144 data records.',
        );

        mockuseS3GetFileSchemaQuery.mockReturnValue({
          ...schemaQuery,
          dataUpdatedAt: 100,
          schemaRevision: 200,
        } as unknown as ReturnType<typeof useS3GetFileSchemaQuery>);
        rerender(<AutomlConfigure />);
        expect(screen.queryByTestId('training-data-load-success')).not.toBeInTheDocument();
        expect(screen.queryByTestId('training-data-row-count-unverified')).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Refresh row count' })).toBeInTheDocument();
        expect(screen.queryByText(/144 data records/)).not.toBeInTheDocument();
      },
    );

    it('should hide an old row count after a schema-only refresh until the snapshots match', () => {
      const schemaQuery = {
        data: MOCK_COLUMNS,
        sample: {
          etag: 'object-v1',
          columns: MOCK_COLUMNS,
          sampleRows: [MOCK_COLUMNS.map(() => 'value')],
          sampleSize: 1,
          parseWarnings: 0,
        },
        dataUpdatedAt: 100,
        schemaRevision: 100,
        isLoading: false,
        isFetching: false,
        resetSchemaCache: mockResetSchemaCache,
      };
      mockuseS3GetFileSchemaQuery.mockReturnValue(
        schemaQuery as unknown as ReturnType<typeof useS3GetFileSchemaQuery>,
      );
      const refetch = jest.fn();
      const countQuery = {
        refetch,
        data: { etag: 'object-v1', rowCount: 144, schemaRevision: 100 },
        isFetching: false,
        error: null,
      };
      jest
        .mocked(useS3GetFileRowCountQuery)
        .mockReturnValue(countQuery as unknown as ReturnType<typeof useS3GetFileRowCountQuery>);
      const { rerender } = renderComponent();
      fireEvent.click(screen.getByTestId('aws-secret-selector-select-secret-1'));
      fireEvent.click(screen.getByTestId('browse-bucket-button'));
      fireEvent.click(screen.getByTestId('file-explorer-select-file'));
      expect(screen.getByTestId('training-data-load-success')).toHaveTextContent('144 rows');
      mockuseS3GetFileSchemaQuery.mockReturnValue({
        ...schemaQuery,
        dataUpdatedAt: 100,
        schemaRevision: 200,
        sample: { ...schemaQuery.sample, etag: 'object-v2' },
      } as unknown as ReturnType<typeof useS3GetFileSchemaQuery>);
      rerender(<AutomlConfigure />);
      expect(screen.queryByTestId('training-data-load-success')).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Refresh row count' }));
      expect(refetch).toHaveBeenCalledTimes(1);
      jest
        .mocked(useS3GetFileRowCountQuery)
        .mockReturnValue({ ...countQuery, isFetching: true } as unknown as ReturnType<
          typeof useS3GetFileRowCountQuery
        >);
      rerender(<AutomlConfigure />);
      expect(screen.getByRole('button', { name: 'Refresh row count' })).toBeDisabled();
      fireEvent.click(screen.getByRole('button', { name: 'Refresh row count' }));
      expect(refetch).toHaveBeenCalledTimes(1);
      jest.mocked(useS3GetFileRowCountQuery).mockReturnValue({
        ...countQuery,
        data: { etag: 'object-v2', rowCount: 250, schemaRevision: 200 },
      } as unknown as ReturnType<typeof useS3GetFileRowCountQuery>);
      rerender(<AutomlConfigure />);
      expect(screen.getByTestId('training-data-load-success')).toHaveTextContent('250 rows');
      expect(screen.queryByRole('button', { name: 'Refresh row count' })).not.toBeInTheDocument();
    });

    it('should close the explorer and preview on scope changes without reopening them on return', () => {
      const explorer = jest.mocked(S3FileExplorer);
      const originalImplementation = explorer.getMockImplementation();
      if (!originalImplementation) {
        throw new Error('Missing explorer mock');
      }
      explorer.mockImplementation(({ isOpen, renderFilePreview }) =>
        isOpen ? (
          <div data-testid="file-explorer-modal">
            {renderFilePreview?.({ name: 'data.csv', path: '/data.csv', type: 'csv' })}
          </div>
        ) : null,
      );
      const schemaQuery = {
        data: MOCK_COLUMNS,
        sample: {
          etag: 'object-v1',
          columns: MOCK_COLUMNS,
          sampleRows: [MOCK_COLUMNS.map(() => 'value')],
          sampleSize: 1,
          parseWarnings: 0,
        },
        isLoading: false,
        isFetching: false,
        resetSchemaCache: mockResetSchemaCache,
      };
      mockuseS3GetFileSchemaQuery.mockReturnValue(
        schemaQuery as unknown as ReturnType<typeof useS3GetFileSchemaQuery>,
      );
      try {
        const { rerender } = renderComponent();
        fireEvent.click(screen.getByTestId('aws-secret-selector-select-secret-1'));
        fireEvent.click(screen.getByTestId('browse-bucket-button'));
        fireEvent.click(screen.getByRole('button', { name: 'View file' }));
        expect(screen.getByRole('dialog', { name: 'Preview data.csv' })).toBeInTheDocument();
        rerender(<AutomlConfigure />);
        expect(screen.getByRole('dialog', { name: 'Preview data.csv' })).toBeInTheDocument();
        expect(screen.getByTestId('file-explorer-modal')).toBeInTheDocument();
        mockUseParams.mockReturnValue({ namespace: 'other-namespace' });
        rerender(<AutomlConfigure />);
        expect(screen.queryByRole('dialog', { name: 'Preview data.csv' })).not.toBeInTheDocument();
        expect(screen.queryByTestId('file-explorer-modal')).not.toBeInTheDocument();
        mockUseParams.mockReturnValue({ namespace: 'test-namespace' });
        rerender(<AutomlConfigure />);
        fireEvent.click(screen.getByTestId('aws-secret-selector-select-secret-1'));
        expect(screen.queryByRole('dialog', { name: 'Preview data.csv' })).not.toBeInTheDocument();
        expect(screen.queryByTestId('file-explorer-modal')).not.toBeInTheDocument();
      } finally {
        explorer.mockImplementation(originalImplementation);
      }
    });

    it.each([
      { state: 'counting', data: undefined, isFetching: true, error: null },
      { state: 'failed', data: undefined, isFetching: false, error: new Error('Count failed') },
    ])('should hide the success message when row counting is $state', (queryState) => {
      jest
        .mocked(useS3GetFileRowCountQuery)
        .mockReturnValue(queryState as unknown as ReturnType<typeof useS3GetFileRowCountQuery>);
      renderComponent();
      fireEvent.click(screen.getByTestId('aws-secret-selector-select-secret-1'));
      fireEvent.click(screen.getByTestId('browse-bucket-button'));
      fireEvent.click(screen.getByTestId('file-explorer-select-file'));

      expect(screen.queryByTestId('training-data-load-success')).not.toBeInTheDocument();
      if (queryState.error) {
        expect(screen.getByText(/Unable to count rows\. Count failed/)).toBeInTheDocument();
      }
    });

    it('should retry the row count for the selected file and disable retry while pending', () => {
      const refetch = jest.fn();
      const failedQuery = {
        data: undefined,
        error: new Error('Count failed'),
        isFetching: false,
        refetch,
      };
      jest
        .mocked(useS3GetFileRowCountQuery)
        .mockReturnValue(failedQuery as unknown as ReturnType<typeof useS3GetFileRowCountQuery>);
      const { rerender } = renderComponent();
      fireEvent.click(screen.getByTestId('aws-secret-selector-select-secret-1'));
      fireEvent.click(screen.getByTestId('browse-bucket-button'));
      fireEvent.click(screen.getByTestId('file-explorer-select-file'));

      fireEvent.click(screen.getByRole('button', { name: 'Retry row count' }));
      expect(refetch).toHaveBeenCalledTimes(1);
      expect(screen.getByRole('grid', { name: 'Selected training data file' })).toHaveTextContent(
        'data.csv',
      );

      jest.mocked(useS3GetFileRowCountQuery).mockReturnValue({
        ...failedQuery,
        isFetching: true,
      } as unknown as ReturnType<typeof useS3GetFileRowCountQuery>);
      rerender(<AutomlConfigure />);
      expect(screen.getByRole('button', { name: 'Retry row count' })).toBeDisabled();
      fireEvent.click(screen.getByRole('button', { name: 'Retry row count' }));
      expect(refetch).toHaveBeenCalledTimes(1);
    });

    it('should preserve a saved connection on mount and clear it on namespace navigation', () => {
      const { rerender } = renderWithInitialValues({
        dataset_split_mode: 'separate',
        initialInputDataSecret: {
          uuid: 'secret-1',
          name: 'Test Secret 1',
          data: { AWS_S3_BUCKET: 'test-bucket-1' },
          type: 's3',
          invalid: false,
        },
        train_data_secret_name: 'Test Secret 1',
        train_data_bucket_name: 'test-bucket-1',
        train_data_file_key: 'train.csv',
        test_data_bucket_name: 'test-bucket-1',
        test_data_file_key: 'test.csv',
      });
      expect(screen.getByTestId('training-data-aws-secret-selector-value')).toHaveTextContent(
        'Test Secret 1',
      );
      expect(mockuseS3GetFileSchemaQuery).toHaveBeenCalledWith(
        'test-namespace',
        'Test Secret 1',
        'test-bucket-1',
        'train.csv',
      );

      expect(mockuseS3GetFileSchemaQuery).toHaveBeenCalledWith(
        'test-namespace',
        'Test Secret 1',
        'test-bucket-1',
        'test.csv',
      );
      expect(screen.getByTestId('test-data-accordion-toggle')).toHaveTextContent('test.csv');

      const explorerCallsBeforeNavigation = jest.mocked(S3FileExplorer).mock.calls.length;
      const schemaCallsBeforeNavigation = mockuseS3GetFileSchemaQuery.mock.calls.length;
      const rowCountQuery = jest.mocked(useS3GetFileRowCountQuery);
      const countCallsBeforeNavigation = rowCountQuery.mock.calls.length;
      mockUseParams.mockReturnValue({ namespace: 'other-namespace' });
      rerender(<AutomlConfigure />);
      expect(
        screen.getByText('The project changed. Choose a connection and files for this project.'),
      ).toBeInTheDocument();
      const explorerCallsAfterNavigation = jest
        .mocked(S3FileExplorer)
        .mock.calls.slice(explorerCallsBeforeNavigation);
      expect(explorerCallsAfterNavigation).not.toHaveLength(0);
      explorerCallsAfterNavigation.forEach(([props]) => {
        expect(props.namespace).toBe('other-namespace');
        expect(props.s3SecretName).not.toBe('Test Secret 1');
        expect(props.bucket).not.toBe('test-bucket-1');
      });
      const callsAfterNavigation = [
        ...mockuseS3GetFileSchemaQuery.mock.calls.slice(schemaCallsBeforeNavigation),
        ...rowCountQuery.mock.calls.slice(countCallsBeforeNavigation),
      ];
      expect(callsAfterNavigation.length).toBeGreaterThan(0);
      callsAfterNavigation.forEach(([project, secret, bucket, key]) => {
        expect(project).toBe('other-namespace');
        expect(secret).not.toBe('Test Secret 1');
        expect(bucket).not.toBe('test-bucket-1');
        expect(key).not.toBe('train.csv');
        expect(key).not.toBe('test.csv');
      });
      expect(
        screen.queryByTestId('training-data-aws-secret-selector-value'),
      ).not.toBeInTheDocument();
      expect(mockuseS3GetFileSchemaQuery).toHaveBeenLastCalledWith('other-namespace', '', '', '');
      expect(jest.mocked(useS3GetFileRowCountQuery)).toHaveBeenLastCalledWith(
        'other-namespace',
        '',
        '',
        '',
        false,
      );
      expect(screen.queryByText('train.csv')).not.toBeInTheDocument();
      expect(screen.queryByText('test.csv')).not.toBeInTheDocument();

      fireEvent.click(screen.getByTestId('training-data-aws-secret-selector-select-secret-2'));
      expect(screen.getByTestId('training-data-aws-secret-selector-value')).toHaveTextContent(
        'Test Secret 2',
      );
      expect(screen.getByTestId('test-data-accordion-toggle')).toHaveTextContent('Incomplete');
      expect(jest.mocked(useS3GetFileRowCountQuery)).toHaveBeenLastCalledWith(
        'other-namespace',
        'Test Secret 2',
        'test-bucket-2',
        '',
        false,
      );
    });

    it('should ignore a delayed explorer selection from a previous dataset scope', () => {
      const explorer = jest.mocked(S3FileExplorer);
      const { rerender } = renderComponent();
      fireEvent.click(screen.getByTestId('aws-secret-selector-select-secret-1'));
      fireEvent.click(screen.getByTestId('browse-bucket-button'));

      const staleOnSelectFiles = explorer.mock.calls.at(-1)?.[0]?.onSelectFiles;
      if (!staleOnSelectFiles) {
        throw new Error('Expected an open file explorer selection callback');
      }

      mockUseParams.mockReturnValue({ namespace: 'other-namespace' });
      rerender(<AutomlConfigure />);
      act(() => {
        staleOnSelectFiles([{ path: '/stale.csv', name: 'stale.csv', type: 'csv' }]);
      });

      fireEvent.click(screen.getByTestId('dataset-split-separate'));
      expect(screen.getByTestId('training-data-accordion-toggle')).toHaveTextContent('Incomplete');
      expect(screen.queryByText('stale.csv')).not.toBeInTheDocument();
    });

    it('should remove the selected file when the remove button is clicked', () => {
      renderComponent();

      // Select a secret and a file
      fireEvent.click(screen.getByTestId('aws-secret-selector-select-secret-1'));
      fireEvent.click(screen.getByRole('button', { name: 'Browse bucket' }));
      fireEvent.click(screen.getByTestId('file-explorer-select-file'));

      // Verify the table is shown
      expect(screen.getByRole('grid', { name: 'Selected training data file' })).toBeInTheDocument();

      // Click the remove button
      fireEvent.click(screen.getByRole('button', { name: 'Remove selection' }));

      // Table should be removed
      expect(
        screen.queryByRole('grid', { name: 'Selected training data file' }),
      ).not.toBeInTheDocument();
      expect(screen.queryByTestId('training-data-load-success')).not.toBeInTheDocument();
    });

    it.each(['training', 'test'] as const)(
      'should return keyboard focus to Browse bucket after removing the %s selection',
      async (dataset) => {
        renderComponent();
        fireEvent.click(screen.getByTestId('aws-secret-selector-select-secret-1'));
        if (dataset === 'test') {
          fireEvent.click(screen.getByTestId('dataset-split-separate'));
          fireEvent.click(screen.getByTestId('test-data-accordion-toggle'));
        }
        const browseId =
          dataset === 'training' ? 'browse-bucket-button' : 'test-data-browse-bucket-button';
        fireEvent.click(screen.getByTestId(browseId));
        fireEvent.click(
          screen.getByTestId(
            dataset === 'training' ? 'file-explorer-select-file' : 'file-explorer-select-test-file',
          ),
        );
        if (dataset === 'test') {
          fireEvent.click(screen.getByTestId('test-data-accordion-toggle'));
        }
        const remove = screen.getByRole('button', { name: 'Remove selection' });
        remove.focus();
        await userEvent.setup().keyboard('{Enter}');
        expect(
          screen.queryByRole('grid', { name: `Selected ${dataset} data file` }),
        ).not.toBeInTheDocument();
        expect(screen.getByTestId(browseId)).toHaveFocus();
      },
    );

    it('after S3 select then switch to upload, should only show the upload table (not both tables)', async () => {
      jest.mocked(useS3GetFileRowCountQuery).mockImplementation(
        (_namespace, _secret, _bucket, key) =>
          ({
            data: {
              etag: 'object-v1',
              rowCount: key === 'uploaded-key.csv' ? 250 : 144,
              schemaRevision: undefined,
            },
            isFetching: false,
            error: null,
          }) as ReturnType<typeof useS3GetFileRowCountQuery>,
      );
      const replacementColumns = MOCK_COLUMNS.slice(0, 2);
      mockuseS3GetFileSchemaQuery.mockImplementation(
        (_namespace, _secret, _bucket, key) =>
          ({
            data: key === 'uploaded-key.csv' ? replacementColumns : MOCK_COLUMNS,
            sample: {
              etag: 'object-v1',
              columns: key === 'uploaded-key.csv' ? replacementColumns : MOCK_COLUMNS,
              sampleRows: Array.from({ length: key === 'uploaded-key.csv' ? 100 : 1 }, () =>
                (key === 'uploaded-key.csv' ? replacementColumns : MOCK_COLUMNS).map(() => 'value'),
              ),
              sampleSize: key === 'uploaded-key.csv' ? 100 : 1,
              parseWarnings: 0,
            },
            isLoading: false,
            isFetching: false,
            resetSchemaCache: mockResetSchemaCache,
          }) as unknown as ReturnType<typeof useS3GetFileSchemaQuery>,
      );
      renderComponent();
      getMockS3MutateAsync().mockClear();

      fireEvent.click(screen.getByTestId('aws-secret-selector-select-secret-1'));
      fireEvent.click(screen.getByRole('button', { name: 'Browse bucket' }));
      fireEvent.click(screen.getByTestId('file-explorer-select-file'));

      expect(screen.getByTestId('training-data-load-success')).toHaveTextContent(
        `Successfully loaded 144 rows with ${MOCK_COLUMNS.length} columns`,
      );
      expect(screen.getByRole('grid', { name: 'Selected training data file' })).toBeInTheDocument();
      expect(
        screen.queryByRole('grid', { name: 'Training data file upload' }),
      ).not.toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'Upload new file' }));

      expect(
        screen.queryByRole('grid', { name: 'Selected training data file' }),
      ).not.toBeInTheDocument();

      const fileInput = screen.getByTestId('automl-upload-file-input');
      const goodFile = new File(['hello'], 'training.csv', { type: 'text/csv' });
      fireEvent.change(fileInput, { target: { files: [goodFile] } });

      await waitFor(() => {
        expect(getMockS3MutateAsync()).toHaveBeenCalled();
      });

      await waitFor(() => {
        expect(
          screen.queryByRole('grid', { name: 'Selected training data file' }),
        ).not.toBeInTheDocument();
        expect(screen.getByRole('grid', { name: 'Training data file upload' })).toBeInTheDocument();
      });

      expect(screen.getByText('uploaded-key.csv')).toBeInTheDocument();
      expect(screen.queryByText('data.csv')).not.toBeInTheDocument();
      expect(screen.getByTestId('training-data-load-success')).toHaveTextContent(
        `Successfully loaded 250 rows with ${replacementColumns.length} columns`,
      );
    });
  });

  describe('invalid secret selection', () => {
    it('should NOT display "Browse bucket" when selected secret is invalid', () => {
      renderComponent();

      // Select an invalid secret
      const selectInvalidButton = screen.getByTestId('aws-secret-selector-select-invalid-secret');
      fireEvent.click(selectInvalidButton);

      // Verify the "Browse bucket" button does not exist
      const browseButton = screen.queryByRole('button', { name: 'Browse bucket' });
      expect(browseButton).not.toBeInTheDocument();
    });

    it('should display an empty state when an invalid secret is selected', () => {
      renderComponent();

      const selectInvalidButton = screen.getByTestId('aws-secret-selector-select-invalid-secret');
      fireEvent.click(selectInvalidButton);

      expect(
        screen.getByText('Select a file from your S3 connection or upload a file to get started'),
      ).toBeInTheDocument();
      expect(
        screen.getByText(
          'In order to configure details and run an experiment, select a file or upload one in the Documents section.',
        ),
      ).toBeInTheDocument();
    });

    it('should enable "Browse bucket" button when selected secret is valid', () => {
      renderComponent();

      // Select a valid secret
      const selectButton = screen.getByTestId('aws-secret-selector-select-secret-1');
      fireEvent.click(selectButton);

      const browseButton = screen.getByRole('button', { name: 'Browse bucket' });
      expect(browseButton).toBeEnabled();
    });
  });

  describe('dataset split mode', () => {
    it('should default to automatic splitting and show the radios before selecting a connection', () => {
      renderComponent();

      expect(screen.getByTestId('dataset-split-auto')).toBeChecked();
      expect(screen.getByTestId('dataset-split-separate')).toBeInTheDocument();
      expect(screen.queryByTestId('training-data-accordion-toggle')).not.toBeInTheDocument();
      expect(screen.queryByTestId('test-data-accordion-toggle')).not.toBeInTheDocument();
    });

    it('should show both incomplete file accordions before a connection is selected', () => {
      renderComponent();
      fireEvent.click(screen.getByTestId('dataset-split-separate'));

      expect(screen.getByTestId('training-data-accordion-toggle')).toBeInTheDocument();
      expect(screen.getByTestId('test-data-accordion-toggle')).toBeInTheDocument();
      expect(screen.getByText('0 of 2 datasets selected')).toBeInTheDocument();
      expect(screen.getAllByText('Incomplete')).toHaveLength(2);
      expect(screen.queryByRole('button', { name: 'View details' })).not.toBeInTheDocument();
      expect(screen.queryByTestId('aws-secret-selector')).not.toBeInTheDocument();
      expect(screen.getByText('Complete the Documents section')).toBeInTheDocument();

      fireEvent.click(screen.getByTestId('training-data-accordion-toggle'));
      fireEvent.click(screen.getByTestId('training-data-aws-secret-selector-select-secret-1'));
      fireEvent.click(screen.getByTestId('browse-bucket-button'));
      fireEvent.click(screen.getByTestId('file-explorer-select-file'));
      expect(screen.getByText('1 of 2 datasets selected')).toBeInTheDocument();
      expect(screen.getByText('Complete the Documents section')).toBeInTheDocument();
    });

    it('should clear the test file when switching back to automatic splitting', () => {
      renderComponent();
      fireEvent.click(screen.getByTestId('aws-secret-selector-select-secret-1'));
      fireEvent.click(screen.getByTestId('browse-bucket-button'));
      fireEvent.click(screen.getByTestId('file-explorer-select-file'));
      fireEvent.click(screen.getByTestId('dataset-split-separate'));
      expect(screen.getByTestId('training-data-accordion-toggle')).toHaveTextContent('data.csv');
      fireEvent.click(screen.getByTestId('test-data-accordion-toggle'));
      fireEvent.click(screen.getByTestId('test-data-browse-bucket-button'));
      fireEvent.click(screen.getByTestId('file-explorer-select-test-file'));

      expect(screen.getByTestId('test-data-accordion-toggle')).toHaveTextContent('test.csv');

      fireEvent.click(screen.getByTestId('dataset-split-auto'));
      expect(screen.queryByTestId('test-data-accordion-toggle')).not.toBeInTheDocument();
      expect(screen.getByRole('grid', { name: 'Selected training data file' })).toHaveTextContent(
        'data.csv',
      );

      fireEvent.click(screen.getByTestId('dataset-split-separate'));
      expect(screen.getByTestId('test-data-accordion-toggle')).toHaveTextContent('Incomplete');
    });

    it.each([false, true])(
      'should show compatibility for both selected files (mismatch: %s)',
      (hasMismatch) => {
        let pausedFile: string | undefined;
        mockuseS3GetFileSchemaQuery.mockImplementation((_namespace, _secret, _bucket, key) => {
          const columns =
            hasMismatch && key === 'test.csv' ? MOCK_COLUMNS.slice(0, 1) : MOCK_COLUMNS;
          return {
            data: key ? columns : [],
            sample: key
              ? {
                  etag: 'object-v1',
                  columns,
                  sampleRows: [columns.map(() => 'value')],
                  sampleSize: 1,
                  parseWarnings: 0,
                }
              : undefined,
            isLoading: false,
            isFetching: false,
            isPaused: key === pausedFile,
            resetSchemaCache: mockResetSchemaCache,
          } as unknown as ReturnType<typeof useS3GetFileSchemaQuery>;
        });
        const { rerender } = renderComponent();
        fireEvent.click(screen.getByTestId('aws-secret-selector-select-secret-1'));
        fireEvent.click(screen.getByRole('button', { name: 'Browse bucket' }));
        fireEvent.click(screen.getByTestId('file-explorer-select-file'));
        fireEvent.click(screen.getByTestId('dataset-split-separate'));
        fireEvent.click(screen.getByTestId('test-data-accordion-toggle'));
        fireEvent.click(screen.getByTestId('test-data-browse-bucket-button'));
        fireEvent.click(screen.getByTestId('file-explorer-select-test-file'));

        expect(screen.getByText('2 of 2 datasets selected')).toBeInTheDocument();
        expect(screen.queryByText('Complete the Documents section')).not.toBeInTheDocument();
        expect(screen.getByTestId('target_column-select')).toBeEnabled();
        expect(mockuseS3GetFileSchemaQuery).toHaveBeenCalledWith(
          expect.anything(),
          expect.anything(),
          expect.anything(),
          'test.csv',
        );
        expect(
          screen.getByText(
            hasMismatch
              ? 'Compatibility check: incompatibilities found.'
              : 'Compatibility check passed',
            { exact: false },
          ),
        ).toBeInTheDocument();
        for (const file of ['data.csv', 'test.csv']) {
          pausedFile = file;
          rerender(<AutomlConfigure />);
          expect(
            within(
              screen.getByTestId(
                file === 'data.csv'
                  ? 'training-data-accordion-toggle'
                  : 'test-data-accordion-toggle',
              ),
            ).getByRole('status'),
          ).toHaveTextContent('Waiting for connection');
          expect(screen.queryByRole('button', { name: 'View details' })).not.toBeInTheDocument();
        }
        pausedFile = undefined;
        rerender(<AutomlConfigure />);
        fireEvent.click(screen.getByRole('button', { name: 'View details' }));
        expect(
          screen.getByRole('grid', { name: 'Training and test column comparison' }),
        ).toBeInTheDocument();
      },
    );

    it('should show the identical-file error when training changes to a collapsed test selection', async () => {
      renderWithInitialValues({
        dataset_split_mode: 'separate',
        train_data_secret_name: 'Test Secret 1',
        train_data_bucket_name: 'test-bucket-1',
        train_data_file_key: 'train.csv',
        test_data_file_key: 'data.csv',
      });
      expect(screen.getByTestId('test-data-accordion-toggle')).toHaveAttribute(
        'aria-expanded',
        'false',
      );
      fireEvent.click(screen.getByTestId('training-data-accordion-toggle'));
      fireEvent.click(screen.getByTestId('browse-bucket-button'));
      fireEvent.click(screen.getByTestId('file-explorer-select-file'));
      const error = await screen.findByText(
        'Test data must use a different file from training data',
      );
      expect(error).toBeVisible();
      expect(screen.queryByText(/Compatibility check passed/)).not.toBeInTheDocument();
      fireEvent.click(screen.getByTestId('training-data-accordion-toggle'));
      expect(error).toBeVisible();
    });

    it.each(['select', 'upload', 'remove'])(
      'should keep an identical-file error visible and refresh it after training-file %s',
      async (change) => {
        mockuseS3GetFileSchemaQuery.mockImplementation(
          (_namespace, _secret, _bucket, key) =>
            ({
              data: key ? MOCK_COLUMNS : [],
              sample: key
                ? {
                    columns: MOCK_COLUMNS,
                    sampleRows: [MOCK_COLUMNS.map(() => 'value')],
                    sampleSize: 1,
                    parseWarnings: 0,
                  }
                : undefined,
              isFetching: false,
              error: null,
              resetSchemaCache: mockResetSchemaCache,
            }) as unknown as ReturnType<typeof useS3GetFileSchemaQuery>,
        );
        renderWithInitialValues({
          display_name: 'test-run',
          task_type: 'regression',
          target_column: 'age',
          dataset_split_mode: 'separate',
          train_data_secret_name: 'Test Secret 1',
          train_data_bucket_name: 'test-bucket-1',
          train_data_file_key: 'test.csv',
        });
        fireEvent.click(screen.getByTestId('test-data-accordion-toggle'));
        fireEvent.click(screen.getByTestId('test-data-browse-bucket-button'));
        fireEvent.click(screen.getByTestId('file-explorer-select-test-file'));
        const message = 'Test data must use a different file from training data';
        expect(await screen.findByText(message)).toBeVisible();
        expect(screen.getByTestId('test-data-accordion-toggle')).toHaveAttribute(
          'aria-expanded',
          'true',
        );
        expect(screen.queryByText(/Compatibility check passed/)).not.toBeInTheDocument();
        fireEvent.click(screen.getByTestId('training-data-accordion-toggle'));
        if (change === 'select') {
          fireEvent.click(screen.getByTestId('browse-bucket-button'));
          fireEvent.click(screen.getByTestId('file-explorer-select-file'));
        } else if (change === 'upload') {
          fireEvent.click(
            within(screen.getByTestId('training-data-source-upload-toggle')).getByRole('button'),
          );
          mockS3MutateAsync.mockResolvedValueOnce({ uploaded: true, key: 'replacement.csv' });
          fireEvent.change(screen.getByTestId('automl-upload-file-input'), {
            target: { files: [new File(['rows'], 'replacement.csv', { type: 'text/csv' })] },
          });
        } else {
          fireEvent.click(screen.getByRole('button', { name: 'Remove selection' }));
        }
        await waitFor(() => expect(screen.queryByText(message)).not.toBeInTheDocument());
        if (change !== 'remove') {
          expect(
            await screen.findByText('Compatibility check passed', { exact: false }),
          ).toBeInTheDocument();
        }
      },
    );

    it.each([
      { dataset: 'training', mode: 'select' },
      { dataset: 'training', mode: 'upload' },
      { dataset: 'test', mode: 'select' },
      { dataset: 'test', mode: 'upload' },
    ])(
      'should collapse the $dataset section after a successful $mode and allow manual reopening',
      async ({ dataset, mode }) => {
        const isTraining = dataset === 'training';
        const fileKey = isTraining ? 'data.csv' : 'test.csv';
        const prefix = isTraining ? 'training-data' : 'test-data';
        let isFetchingSample = true;
        let isSamplePaused = false;
        let sampleError: Error | null = null;
        mockS3MutateAsync.mockResolvedValue({ uploaded: true, key: fileKey });
        mockuseS3GetFileSchemaQuery.mockImplementation(
          (_namespace, _secret, _bucket, key) =>
            ({
              data: key ? MOCK_COLUMNS : [],
              isLoading: false,
              isFetching: key === fileKey && isFetchingSample,
              isPaused: key === fileKey && isSamplePaused,
              error: key === fileKey ? sampleError : null,
              resetSchemaCache: mockResetSchemaCache,
              refetch: jest.fn(),
            }) as unknown as ReturnType<typeof useS3GetFileSchemaQuery>,
        );
        const { rerender } = renderComponent();
        fireEvent.click(screen.getByTestId('aws-secret-selector-select-secret-1'));
        fireEvent.click(screen.getByTestId('dataset-split-separate'));
        fireEvent.click(screen.getByTestId(`${prefix}-accordion-toggle`));
        if (mode === 'select') {
          fireEvent.click(
            screen.getByTestId(
              isTraining ? 'browse-bucket-button' : 'test-data-browse-bucket-button',
            ),
          );
          fireEvent.click(
            screen.getByTestId(
              isTraining ? 'file-explorer-select-file' : 'file-explorer-select-test-file',
            ),
          );
        } else {
          fireEvent.click(
            within(screen.getByTestId(`${prefix}-source-upload-toggle`)).getByRole('button'),
          );
          fireEvent.change(
            screen.getByTestId(
              isTraining ? 'automl-upload-file-input' : 'test-data-upload-file-input',
            ),
            {
              target: { files: [new File(['test rows'], fileKey, { type: 'text/csv' })] },
            },
          );
          await waitFor(() =>
            expect(screen.getByTestId(`${prefix}-accordion-toggle`)).toHaveTextContent(fileKey),
          );
        }
        const toggle = screen.getByTestId(`${prefix}-accordion-toggle`);
        expect(toggle).toHaveAttribute('aria-expanded', 'true');

        isFetchingSample = false;
        sampleError = new Error('Sample failed');
        rerender(<AutomlConfigure />);
        expect(toggle).toHaveAttribute('aria-expanded', 'true');
        expect(screen.getByText('Unable to sample document data')).toBeVisible();

        const panel = document.getElementById(toggle.getAttribute('aria-controls') ?? '');
        expect(panel).toContainElement(screen.getByTestId(`${prefix}-source-upload-toggle`));
        // Cover focus inside and outside each panel when asynchronous sampling completes.
        const focusedElement =
          mode === 'select'
            ? screen.getByTestId(
                isTraining ? 'browse-bucket-button' : 'test-data-browse-bucket-button',
              )
            : screen.getByTestId('dataset-split-auto');
        focusedElement.focus();
        expect(focusedElement).toHaveFocus();
        sampleError = null;
        isSamplePaused = true;
        rerender(<AutomlConfigure />);
        expect(toggle).toHaveAttribute('aria-expanded', 'true');
        isSamplePaused = false;
        rerender(<AutomlConfigure />);
        expect(toggle).toHaveAttribute('aria-expanded', 'false');
        expect(mode === 'select' ? toggle : focusedElement).toHaveFocus();

        fireEvent.click(toggle);
        expect(toggle).toHaveAttribute('aria-expanded', 'true');
        if (mode === 'select') {
          // Reselecting the existing file must not schedule a collapse on a later refetch.
          fireEvent.click(
            screen.getByTestId(
              isTraining ? 'browse-bucket-button' : 'test-data-browse-bucket-button',
            ),
          );
          fireEvent.click(
            screen.getByTestId(
              isTraining ? 'file-explorer-select-file' : 'file-explorer-select-test-file',
            ),
          );
          expect(toggle).toHaveAttribute('aria-expanded', 'true');
        }
        isFetchingSample = true;
        rerender(<AutomlConfigure />);
        isFetchingSample = false;
        rerender(<AutomlConfigure />);
        expect(toggle).toHaveAttribute('aria-expanded', 'true');
      },
    );

    it('should keep long filenames out of the tab order and show their tooltip on the toggle', async () => {
      const user = userEvent.setup();
      const trainingFile = `${'long-training-filename-'.repeat(10)}.csv`;
      const testFile = `${'long-test-filename-'.repeat(10)}.csv`;
      renderComponent({
        dataset_split_mode: 'separate',
        train_data_file_key: trainingFile,
        test_data_file_key: testFile,
      });
      const trainingToggle = screen.getByTestId('training-data-accordion-toggle');
      const testToggle = screen.getByTestId('test-data-accordion-toggle');
      expect(trainingToggle).toHaveAccessibleName(`1. Training data ${trainingFile}`);
      expect(testToggle).toHaveAccessibleName(`2. Test data ${testFile}`);
      act(() => trainingToggle.focus());
      expect(await screen.findByRole('tooltip')).toHaveTextContent(trainingFile);
      await user.tab();
      expect(testToggle).toHaveFocus();
      await waitFor(() => {
        expect(screen.queryByRole('tooltip', { name: trainingFile })).not.toBeInTheDocument();
        expect(screen.getByRole('tooltip')).toHaveTextContent(testFile);
      });
      await user.keyboard('{Escape}');
      await waitFor(() => expect(screen.queryByRole('tooltip')).not.toBeInTheDocument());
      expect(testToggle).toHaveFocus();
    });

    it('should upload the separate test file using the selected training connection', async () => {
      renderComponent();
      fireEvent.click(screen.getByTestId('aws-secret-selector-select-secret-1'));
      fireEvent.click(screen.getByTestId('dataset-split-separate'));
      fireEvent.click(screen.getByTestId('test-data-accordion-toggle'));
      fireEvent.click(
        within(screen.getByTestId('test-data-source-upload-toggle')).getByRole('button'),
      );

      const fileInput = screen.getByTestId('test-data-upload-file-input');
      const testFile = new File(['test rows'], 'test.csv', { type: 'text/csv' });
      fireEvent.change(fileInput, { target: { files: [testFile] } });

      await waitFor(() => {
        expect(mockS3MutateAsync).toHaveBeenCalledWith(
          expect.objectContaining({
            namespace: 'test-namespace',
            secretName: 'Test Secret 1',
            bucket: 'test-bucket-1',
            key: 'test.csv',
          }),
        );
      });
      await waitFor(() =>
        expect(screen.getByTestId('test-data-accordion-toggle')).toHaveAttribute(
          'aria-expanded',
          'false',
        ),
      );
      fireEvent.click(screen.getByTestId('test-data-accordion-toggle'));
      await waitFor(() =>
        expect(screen.getByRole('grid', { name: 'Test data file upload' })).toHaveTextContent(
          'uploaded-key.csv',
        ),
      );
    });

    it.each(['training', 'test'] as const)(
      'should cancel an obsolete %s upload when its connection changes',
      async (dataset) => {
        let finishUpload!: (value: { uploaded: boolean; key: string }) => void;
        mockS3MutateAsync.mockReturnValueOnce(
          new Promise((resolve) => {
            finishUpload = resolve;
          }),
        );
        const { unmount } = renderComponent();
        fireEvent.click(screen.getByTestId('aws-secret-selector-select-secret-1'));
        fireEvent.click(screen.getByTestId('dataset-split-separate'));
        const prefix = `${dataset}-data`;
        const toggle = screen.getByTestId(`${prefix}-accordion-toggle`);
        if (toggle.getAttribute('aria-expanded') !== 'true') {
          fireEvent.click(toggle);
        }
        fireEvent.click(
          within(screen.getByTestId(`${prefix}-source-upload-toggle`)).getByRole('button'),
        );
        fireEvent.change(
          screen.getByTestId(
            dataset === 'training' ? 'automl-upload-file-input' : 'test-data-upload-file-input',
          ),
          {
            target: { files: [new File(['rows'], 'data.csv', { type: 'text/csv' })] },
          },
        );
        const signal = mockS3MutateAsync.mock.calls[0][0].signal as AbortSignal;
        expect(signal.aborted).toBe(false);
        fireEvent.click(screen.getByTestId(`${prefix}-aws-secret-selector-select-secret-2`));
        expect(signal.aborted).toBe(true);
        await act(async () => finishUpload({ uploaded: true, key: 'data.csv' }));
        expect(mockNotificationError).not.toHaveBeenCalled();
        unmount();
      },
    );

    it.each([false, true])(
      'should clear the test file and keep the section expanded after a failed replacement (sample pending: %s)',
      async (samplePending) => {
        let isFetchingTest = samplePending;
        mockuseS3GetFileSchemaQuery.mockImplementation(
          (_namespace, _secret, _bucket, key) =>
            ({
              data: key ? MOCK_COLUMNS : [],
              isLoading: false,
              isFetching: key === 'test.csv' && isFetchingTest,
              resetSchemaCache: mockResetSchemaCache,
            }) as unknown as ReturnType<typeof useS3GetFileSchemaQuery>,
        );
        const { rerender } = renderComponent();
        fireEvent.click(screen.getByTestId('aws-secret-selector-select-secret-1'));
        fireEvent.click(screen.getByTestId('dataset-split-separate'));
        fireEvent.click(screen.getByTestId('test-data-accordion-toggle'));
        fireEvent.click(
          within(screen.getByTestId('test-data-source-upload-toggle')).getByRole('button'),
        );
        mockS3MutateAsync.mockResolvedValueOnce({ uploaded: true, key: 'test.csv' });
        fireEvent.change(screen.getByTestId('test-data-upload-file-input'), {
          target: { files: [new File(['rows'], 'test.csv', { type: 'text/csv' })] },
        });
        await waitFor(() =>
          expect(screen.getByTestId('test-data-uploaded-file-cell')).toHaveTextContent('test.csv'),
        );
        if (!samplePending) {
          expect(screen.getByTestId('test-data-accordion-toggle')).toHaveAttribute(
            'aria-expanded',
            'false',
          );
          fireEvent.click(screen.getByTestId('test-data-accordion-toggle'));
        }
        let rejectUpload: (error: Error) => void = () => {
          throw new Error('Upload has not started');
        };
        mockS3MutateAsync.mockImplementationOnce(
          () =>
            new Promise((_resolve, reject) => {
              rejectUpload = reject;
            }),
        );
        fireEvent.change(screen.getByTestId('test-data-upload-file-input'), {
          target: { files: [new File(['rows'], 'replacement.csv', { type: 'text/csv' })] },
        });
        expect(mockS3MutateAsync).toHaveBeenCalledTimes(2);
        isFetchingTest = false;
        rerender(<AutomlConfigure />);
        expect(screen.getByTestId('test-data-accordion-toggle')).toHaveAttribute(
          'aria-expanded',
          'true',
        );
        await act(async () => rejectUpload(new Error('Upload failed')));
        await waitFor(() =>
          expect(mockNotificationError).toHaveBeenCalledWith(
            'Failed to upload file',
            'Upload failed',
          ),
        );
        expect(screen.queryByTestId('test-data-uploaded-file-cell')).not.toBeInTheDocument();
        expect(screen.getByTestId('test-data-accordion-toggle')).toHaveTextContent('Incomplete');
        expect(screen.queryByText('test.csv')).not.toBeInTheDocument();
        expect(screen.getByTestId('test-data-accordion-toggle')).toHaveAttribute(
          'aria-expanded',
          'true',
        );
      },
    );

    it.each([
      { dataset: 'training', newerSelection: 'native' },
      { dataset: 'test', newerSelection: 'native' },
      { dataset: 'training', newerSelection: 'drop' },
      { dataset: 'test', newerSelection: 'drop' },
    ])(
      'should ignore an older $dataset extraction after a newer $newerSelection selection',
      async ({ dataset, newerSelection }) => {
        renderComponent();
        fireEvent.click(screen.getByTestId('aws-secret-selector-select-secret-1'));
        fireEvent.click(screen.getByTestId('dataset-split-separate'));
        const prefix = `${dataset}-data`;
        const toggle = screen.getByTestId(`${prefix}-accordion-toggle`);
        if (toggle.getAttribute('aria-expanded') !== 'true') {
          fireEvent.click(toggle);
        }
        fireEvent.click(
          within(screen.getByTestId(`${prefix}-source-upload-toggle`)).getByRole('button'),
        );
        let finishExtraction!: (file: File) => void;
        fireEvent.drop(screen.getByTestId(`${prefix}-upload-zone`), {
          dataTransfer: {
            types: ['Files'],
            items: [
              {
                kind: 'file',
                webkitGetAsEntry: () => ({
                  isDirectory: true,
                  createReader: () => {
                    let read = false;
                    return {
                      readEntries: (callback: (entries: object[]) => void) => {
                        const entries = read
                          ? []
                          : [
                              {
                                isDirectory: false,
                                file: (resolveFile: (file: File) => void) => {
                                  finishExtraction = resolveFile;
                                },
                              },
                            ];
                        read = true;
                        callback(entries);
                      },
                    };
                  },
                }),
              },
            ],
          },
        });
        const newerFile = new File(['rows'], 'newer.csv', { type: 'text/csv' });
        let finishUpload!: (result: { uploaded: boolean; key: string }) => void;
        mockS3MutateAsync.mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              finishUpload = resolve;
            }),
        );
        if (newerSelection === 'native') {
          fireEvent.change(
            screen.getByTestId(
              dataset === 'training' ? 'automl-upload-file-input' : 'test-data-upload-file-input',
            ),
            {
              target: { files: [newerFile] },
            },
          );
        } else {
          fireEvent.drop(screen.getByTestId(`${prefix}-upload-zone`), {
            dataTransfer: mockDataTransferForDrop([newerFile]),
          });
        }
        await waitFor(() => expect(mockS3MutateAsync).toHaveBeenCalledTimes(1));
        const upload = mockS3MutateAsync.mock.calls[0][0];
        expect(upload.file).toBe(newerFile);
        await act(async () =>
          finishExtraction(new File(['rows'], 'older.csv', { type: 'text/csv' })),
        );
        expect(mockS3MutateAsync).toHaveBeenCalledTimes(1);
        expect(upload.signal.aborted).toBe(false);
        await act(async () => finishUpload({ uploaded: true, key: 'newer.csv' }));
        expect(toggle).toHaveTextContent('newer.csv');
        expect(screen.queryByText('older.csv')).not.toBeInTheDocument();
      },
    );

    it.each(['training', 'test'] as const)(
      'should reject a delayed %s drop after switching to a browsed file',
      async (dataset) => {
        renderComponent();
        fireEvent.click(screen.getByTestId('aws-secret-selector-select-secret-1'));
        fireEvent.click(screen.getByTestId('dataset-split-separate'));
        const prefix = `${dataset}-data`;
        const toggle = screen.getByTestId(`${prefix}-accordion-toggle`);
        if (toggle.getAttribute('aria-expanded') !== 'true') {
          fireEvent.click(toggle);
        }
        fireEvent.click(
          within(screen.getByTestId(`${prefix}-source-upload-toggle`)).getByRole('button'),
        );
        fireEvent.drop(screen.getByTestId(`${prefix}-upload-zone`), {
          dataTransfer: mockDataTransferForDrop([
            new File(['rows'], 'stale.csv', { type: 'text/csv' }),
          ]),
        });
        fireEvent.click(
          within(screen.getByTestId(`${prefix}-source-select-toggle`)).getByRole('button'),
        );
        fireEvent.click(
          screen.getByTestId(
            dataset === 'training' ? 'browse-bucket-button' : 'test-data-browse-bucket-button',
          ),
        );
        fireEvent.click(
          screen.getByTestId(
            dataset === 'training' ? 'file-explorer-select-file' : 'file-explorer-select-test-file',
          ),
        );
        await act(async () => undefined);
        expect(mockS3MutateAsync).not.toHaveBeenCalled();
        expect(toggle).toHaveTextContent(dataset === 'training' ? 'data.csv' : 'test.csv');
        expect(screen.queryByText('stale.csv')).not.toBeInTheDocument();
      },
    );

    it.each(['training', 'test'] as const)(
      'should ignore a delayed rejected %s drop after leaving upload mode',
      async (dataset) => {
        renderComponent();
        fireEvent.click(screen.getByTestId('aws-secret-selector-select-secret-1'));
        fireEvent.click(screen.getByTestId('dataset-split-separate'));
        const prefix = `${dataset}-data`;
        const toggle = screen.getByTestId(`${prefix}-accordion-toggle`);
        if (toggle.getAttribute('aria-expanded') !== 'true') {
          fireEvent.click(toggle);
        }
        fireEvent.click(
          within(screen.getByTestId(`${prefix}-source-upload-toggle`)).getByRole('button'),
        );
        fireEvent.drop(screen.getByTestId(`${prefix}-upload-zone`), {
          dataTransfer: mockDataTransferForDrop([
            new File(['rows'], 'stale.txt', { type: 'text/plain' }),
          ]),
        });
        fireEvent.click(
          within(screen.getByTestId(`${prefix}-source-select-toggle`)).getByRole('button'),
        );

        await act(async () => undefined);
        expect(mockNotificationError).not.toHaveBeenCalled();
      },
    );

    it('should upload a valid test-data drop while its scope remains active', async () => {
      renderComponent();
      fireEvent.click(screen.getByTestId('aws-secret-selector-select-secret-1'));
      fireEvent.click(screen.getByTestId('dataset-split-separate'));
      fireEvent.click(screen.getByTestId('test-data-accordion-toggle'));
      fireEvent.click(
        within(screen.getByTestId('test-data-source-upload-toggle')).getByRole('button'),
      );
      const file = new File(['test rows'], 'test.csv', { type: 'text/csv' });
      fireEvent.drop(screen.getByTestId('test-data-upload-zone'), {
        dataTransfer: mockDataTransferForDrop([file]),
      });
      await waitFor(() =>
        expect(mockS3MutateAsync).toHaveBeenCalledWith(
          expect.objectContaining({ file, namespace: 'test-namespace', key: 'test.csv' }),
        ),
      );
      expect(mockS3MutateAsync).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId('test-data-accordion-toggle')).toHaveTextContent(
        'uploaded-key.csv',
      );
    });

    it.each([false, true])(
      'should reject a delayed test drop after leaving separate mode (switch back: %s)',
      async (switchBack) => {
        renderComponent();
        fireEvent.click(screen.getByTestId('aws-secret-selector-select-secret-1'));
        fireEvent.click(screen.getByTestId('dataset-split-separate'));
        fireEvent.click(screen.getByTestId('test-data-accordion-toggle'));
        fireEvent.click(
          within(screen.getByTestId('test-data-source-upload-toggle')).getByRole('button'),
        );
        fireEvent.drop(screen.getByTestId('test-data-upload-zone'), {
          dataTransfer: mockDataTransferForDrop([
            new File(['test rows'], 'stale-test.csv', { type: 'text/csv' }),
          ]),
        });
        fireEvent.click(screen.getByTestId('dataset-split-auto'));
        if (switchBack) {
          fireEvent.click(screen.getByTestId('dataset-split-separate'));
        }
        await act(async () => undefined);
        expect(mockS3MutateAsync).not.toHaveBeenCalled();
        fireEvent.click(screen.getByTestId('dataset-split-separate'));
        expect(screen.getByTestId('test-data-accordion-toggle')).toHaveTextContent('Incomplete');
      },
    );

    it.each(['connection', 'split mode', 'namespace'])(
      'should ignore a test upload that finishes after changing the %s',
      async (change) => {
        let finishUpload: () => void = () => {
          throw new Error('Upload has not started');
        };
        mockS3MutateAsync.mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              finishUpload = () => resolve({ uploaded: true, key: 'late-test.csv' });
            }),
        );
        const { rerender } = renderComponent();
        fireEvent.click(screen.getByTestId('aws-secret-selector-select-secret-1'));
        fireEvent.click(screen.getByTestId('browse-bucket-button'));
        fireEvent.click(screen.getByTestId('file-explorer-select-file'));
        fireEvent.click(screen.getByTestId('dataset-split-separate'));
        fireEvent.click(screen.getByTestId('test-data-accordion-toggle'));
        fireEvent.click(
          within(screen.getByTestId('test-data-source-upload-toggle')).getByRole('button'),
        );
        fireEvent.change(screen.getByTestId('test-data-upload-file-input'), {
          target: { files: [new File(['test rows'], 'test.csv', { type: 'text/csv' })] },
        });
        expect(mockS3MutateAsync).toHaveBeenCalled();

        if (change === 'connection') {
          fireEvent.click(screen.getByTestId('test-data-aws-secret-selector-select-secret-2'));
        } else if (change === 'namespace') {
          mockUseParams.mockReturnValue({ namespace: 'other-namespace' });
          rerender(<AutomlConfigure />);
          expect(screen.getByTestId('training-data-accordion-toggle')).toHaveTextContent(
            'Incomplete',
          );
        } else {
          fireEvent.click(screen.getByTestId('dataset-split-auto'));
          fireEvent.click(screen.getByTestId('dataset-split-separate'));
        }
        await act(async () => finishUpload());

        expect(screen.queryByText('late-test.csv')).not.toBeInTheDocument();
        expect(screen.getByTestId('test-data-accordion-toggle')).toHaveTextContent('Incomplete');
        expect(screen.queryByText('2 of 2 datasets selected')).not.toBeInTheDocument();
        expect(screen.getByText('Complete the Documents section')).toBeInTheDocument();
      },
    );
  });

  describe('with training data configured', () => {
    /** Select a secret and a file so prediction type tiles become enabled */
    const selectSecretAndFile = () => {
      fireEvent.click(screen.getByTestId('aws-secret-selector-select-secret-1'));
      fireEvent.click(screen.getByRole('button', { name: 'Browse bucket' }));
      fireEvent.click(screen.getByTestId('file-explorer-select-file'));

      // Verify selections took effect
      expect(screen.getByTestId('aws-secret-selector-value')).toHaveTextContent('Test Secret 1');
      expect(screen.getByRole('button', { name: 'Remove selection' })).toBeInTheDocument();
    };

    /** Select a target column from the dropdown */
    const selectTargetColumn = (columnName = 'approval_status') => {
      fireEvent.click(screen.getByTestId('target_column-select'));
      fireEvent.click(screen.getByRole('option', { name: new RegExp(columnName) }));
    };

    describe('Prediction type', () => {
      it('should show indeterminate helper text until a target column is selected', () => {
        renderComponent();
        selectSecretAndFile();
        expect(screen.getByTestId('prediction-type-helper-no-target')).toBeInTheDocument();
        expect(
          screen.getByText(
            'To view prediction type options, first complete the Target column field.',
          ),
        ).toBeInTheDocument();
        expect(screen.queryByTestId('task-type-card-binary')).not.toBeInTheDocument();
      });

      it('should show unique value summary with AI icon after target column is selected', () => {
        renderComponent();
        selectSecretAndFile();
        selectTargetColumn('credit_score');
        expect(screen.getByTestId('prediction-type-helper-target-selected')).toBeInTheDocument();
        expect(screen.getByText('3 unique values detected in "credit_score"')).toBeInTheDocument();
        expect(screen.getByTestId('prediction-type-unique-count-help')).toBeInTheDocument();
      });

      it('should render recommended and other prediction type cards after target column is selected', () => {
        renderComponent();
        selectSecretAndFile();
        selectTargetColumn();
        expect(screen.getByTestId('task-type-card-binary')).toBeInTheDocument();
        showOtherPredictionTypes();
        expect(screen.getByTestId('task-type-card-multiclass')).toBeInTheDocument();
        expect(screen.getByTestId('task-type-card-regression')).toBeInTheDocument();
        expect(screen.getByTestId('task-type-card-timeseries')).toBeInTheDocument();
      });

      it('should render prediction type labels', () => {
        renderComponent();
        selectSecretAndFile();
        selectTargetColumn();
        expect(screen.getByText('Binary classification')).toBeInTheDocument();
        showOtherPredictionTypes();
        expect(screen.getByText('Multiclass classification')).toBeInTheDocument();
        expect(screen.getByText('Regression')).toBeInTheDocument();
        expect(screen.getByText('Time series forecasting')).toBeInTheDocument();
      });

      it('should render prediction type descriptions', () => {
        renderComponent();
        selectSecretAndFile();
        selectTargetColumn();
        expect(
          screen.getByText(
            'Classify data into exactly 2 categories (for example, yes/no or true/false).',
          ),
        ).toBeInTheDocument();
        showOtherPredictionTypes();
        expect(
          screen.getByText('Classify data into 3 or more categories with distinct boundaries.'),
        ).toBeInTheDocument();
        expect(
          screen.getByText('Predict a continuous numeric output from input features.'),
        ).toBeInTheDocument();
        expect(
          screen.getByText('Predict future values based on time-ordered historical data.'),
        ).toBeInTheDocument();
      });

      it('should auto-select the inferred prediction type when a target column is selected', () => {
        renderComponent();
        selectSecretAndFile();
        selectTargetColumn(); // selects 'approval_status' which has task_type 'binary'
        expectPredictionTypeSelected('binary');
        expect(screen.getByTestId('task-type-card-multiclass')).not.toHaveClass('pf-m-selected');
      });

      it('should select a prediction type when clicked', () => {
        renderComponent();
        selectSecretAndFile();
        selectTargetColumn();

        selectPredictionType('multiclass');
        expectPredictionTypeSelected('multiclass');
        expect(screen.getByTestId('task-type-card-binary')).not.toHaveClass('pf-m-selected');
      });

      it('should reset prediction type when the selected file is removed', () => {
        renderComponent();
        selectSecretAndFile();
        selectTargetColumn();
        selectPredictionType('binary');
        expectPredictionTypeSelected('binary');

        // Remove the selected file
        fireEvent.click(screen.getByRole('button', { name: 'Remove selection' }));

        // Configure details should revert to empty state
        expect(
          screen.getByText('Select a file from your S3 connection or upload a file to get started'),
        ).toBeInTheDocument();

        // Re-select a file — helper text shown, cards hidden until target column is selected
        fireEvent.click(screen.getByRole('button', { name: 'Browse bucket' }));
        fireEvent.click(screen.getByTestId('file-explorer-select-file'));

        expect(screen.getByTestId('prediction-type-helper-no-target')).toBeInTheDocument();
        expect(screen.queryByTestId('task-type-card-binary')).not.toBeInTheDocument();
        expect(screen.getByTestId('target_column-select')).toHaveTextContent('Select a column');
      });
    });

    describe('Funnel milestone tracking', () => {
      it('should fire AutoML Training Data Configured once when a file is selected from the bucket', () => {
        renderComponent();
        selectSecretAndFile();

        expect(trackEvent).toHaveBeenCalledWith('AutoML Training Data Configured', {
          trainingDataSourceType: 'select',
        });
        expect(trackEvent).toHaveBeenCalledTimes(1);
      });

      it('should fire AutoML Training Data Configured with trainingDataSourceType "upload" when a file is uploaded', async () => {
        renderComponent();
        fireEvent.click(screen.getByTestId('aws-secret-selector-select-secret-1'));
        fireEvent.click(screen.getByRole('button', { name: 'Upload new file' }));

        const goodFile = new File(['hello'], 'training.csv', { type: 'text/csv' });
        dropFilesOnTrainingDataUploadZone([goodFile]);

        await waitFor(() => {
          expect(trackEvent).toHaveBeenCalledWith('AutoML Training Data Configured', {
            trainingDataSourceType: 'upload',
          });
        });
      });

      it('should fire AutoML Target Column Configured once when a target column is selected', () => {
        renderComponent();
        selectSecretAndFile();
        trackEvent.mockClear();

        selectTargetColumn();
        selectTargetColumn();

        expect(trackEvent).toHaveBeenCalledWith('AutoML Target Column Configured', {});
        expect(trackEvent).toHaveBeenCalledTimes(1);
      });

      it('should NOT re-fire AutoML Target Column Configured when a different prediction type is picked afterward', () => {
        renderComponent();
        selectSecretAndFile();
        selectTargetColumn(); // fires once
        trackEvent.mockClear();

        selectPredictionType('multiclass');

        expect(trackEvent).not.toHaveBeenCalledWith(
          'AutoML Target Column Configured',
          expect.anything(),
        );
      });
    });

    it('should default a two-column temporal dataset to time series and preserve an override', () => {
      mockuseS3GetFileSchemaQuery.mockReturnValue({
        data: [
          { name: 'observed', type: 'timestamp', task_type: 'multiclass' },
          { name: 'amount', type: 'double', task_type: 'multiclass', unique_count: 3 },
        ],
        isLoading: false,
        resetSchemaCache: mockResetSchemaCache,
      } as unknown as ReturnType<typeof useS3GetFileSchemaQuery>);
      renderComponent();
      selectSecretAndFile();
      selectTargetColumn('amount');
      expect(screen.getByTestId('task-type-radio-timeseries')).toBeChecked();
      expectPredictionTypeRecommended('timeseries');
      expect(screen.getByTestId('id_column-select')).toBeDisabled();
      expect(screen.getByTestId('id_column-select')).toHaveTextContent('Auto-generated ID column');
      expect(screen.getByText(/Your dataset does not contain an ID column/)).toHaveTextContent(
        'Your dataset does not contain an ID column. An ID column will be automatically generated during training.',
      );
      expect(screen.getByText('Time series recommended')).toBeInTheDocument();
      expect(screen.getByText(/Time series is recommended because/)).toHaveTextContent(
        'Time series is recommended because your target column amount contains numbers, and your dataset also has a timestamp column, observed.',
      );
      selectPredictionType('regression');
      expect(screen.getByTestId('task-type-radio-regression')).toBeChecked();
      expect(screen.getByTestId('task-type-radio-timeseries')).not.toBeChecked();
    });

    it('should use the raw dataset count for ID guidance when a non-ASCII column is hidden', () => {
      mockuseS3GetFileSchemaQuery.mockReturnValue({
        data: [
          { name: 'observed', type: 'timestamp', task_type: 'multiclass' },
          { name: 'amount', type: 'double', task_type: 'regression' },
          { name: '店舗', type: 'string', task_type: 'multiclass' },
        ],
        isLoading: false,
        resetSchemaCache: mockResetSchemaCache,
      } as unknown as ReturnType<typeof useS3GetFileSchemaQuery>);
      renderComponent();
      selectSecretAndFile();
      selectTargetColumn('amount');
      expect(screen.getByText('Time series recommended')).toBeInTheDocument();
      expect(
        screen.queryByText(/Your dataset does not contain an ID column/),
      ).not.toBeInTheDocument();
      expect(screen.getByTestId('id_column-select')).toBeEnabled();
      expect(screen.getByTestId('id_column-select')).toHaveTextContent('Select a column');
    });

    it('should show unsupported-format guidance only after manually selecting time series', () => {
      mockuseS3GetFileSchemaQuery.mockReturnValue({
        data: [
          { name: 'date', type: 'integer', task_type: 'regression' },
          { name: 'amount', type: 'double', task_type: 'regression' },
        ],
        isLoading: false,
        resetSchemaCache: mockResetSchemaCache,
      } as unknown as ReturnType<typeof useS3GetFileSchemaQuery>);
      renderComponent();
      selectSecretAndFile();
      selectTargetColumn('amount');
      expect(screen.getByTestId('task-type-radio-regression')).toBeChecked();
      expect(screen.queryByText('Time series dataset format')).not.toBeInTheDocument();
      selectPredictionType('timeseries');
      expect(screen.getByText('Time series dataset format')).toBeInTheDocument();
      selectPredictionType('regression');
      expect(screen.queryByText('Time series dataset format')).not.toBeInTheDocument();
    });

    it('should show format guidance without recommending time series for categorical targets', () => {
      mockuseS3GetFileSchemaQuery.mockReturnValue({
        data: [
          { name: 'observed', type: 'timestamp', task_type: 'multiclass' },
          { name: 'category', type: 'string', task_type: 'multiclass', unique_count: 3 },
        ],
        isLoading: false,
        resetSchemaCache: mockResetSchemaCache,
      } as unknown as ReturnType<typeof useS3GetFileSchemaQuery>);
      renderComponent();
      selectSecretAndFile();
      selectTargetColumn('category');
      expect(screen.getByTestId('task-type-radio-multiclass')).toBeChecked();
      expect(screen.queryByText('Time series dataset format')).not.toBeInTheDocument();
      selectPredictionType('timeseries');
      expect(
        screen.getByText(/Use a timestamp column and a numeric target column/),
      ).toBeInTheDocument();
      showOtherPredictionTypes();
      expect(screen.getByTestId('task-type-badge-not-recommended-timeseries')).toBeInTheDocument();
    });

    describe('Target column', () => {
      it('should render the target column dropdown after file selection', () => {
        renderComponent();
        selectSecretAndFile();
        expect(screen.getByTestId('target_column-select')).toBeInTheDocument();
      });

      it('should show placeholder text when no column is selected', () => {
        renderComponent();
        selectSecretAndFile();
        expect(screen.getByTestId('target_column-select')).toHaveTextContent('Select a column');
      });

      it('should not be visible when no file is selected', () => {
        renderComponent();

        // Select a secret but no file — configure details shows empty state
        fireEvent.click(screen.getByTestId('aws-secret-selector-select-secret-1'));

        // Empty state should be rendered
        expect(
          screen.getByText('Select a file from your S3 connection or upload a file to get started'),
        ).toBeInTheDocument();

        // Target column should not exist since configure details is hidden
        expect(screen.queryByTestId('target_column-select')).not.toBeInTheDocument();
      });

      it('should be disabled when columns are empty', () => {
        mockuseS3GetFileSchemaQuery.mockReturnValue({
          data: [],
          isLoading: false,
          resetSchemaCache: mockResetSchemaCache,
        } as unknown as ReturnType<typeof useS3GetFileSchemaQuery>);
        renderComponent();
        selectSecretAndFile();
        expect(screen.getByTestId('target_column-select')).toBeDisabled();
      });

      it('should show timeseries fields when timeseries prediction type is selected', () => {
        renderComponent();
        selectSecretAndFile();
        selectTargetColumn();
        selectPredictionType('timeseries');

        expect(screen.getByText('Timestamp column')).toBeInTheDocument();
        expect(screen.getByText('ID column')).toBeInTheDocument();
      });

      it('should not show timeseries fields for non-timeseries prediction types', () => {
        renderComponent();
        selectSecretAndFile();
        selectTargetColumn();
        selectPredictionType('binary');

        expect(screen.queryByText('Timestamp column')).not.toBeInTheDocument();
        expect(screen.queryByText('ID column')).not.toBeInTheDocument();
      });

      it('should clear timeseries fields that conflict with the newly selected target column', () => {
        mockuseS3GetFileSchemaQuery.mockReturnValue({
          data: [...MOCK_COLUMNS, { name: 'observed', type: 'timestamp', task_type: 'multiclass' }],
          isLoading: false,
          resetSchemaCache: mockResetSchemaCache,
        } as unknown as ReturnType<typeof useS3GetFileSchemaQuery>);
        renderWithInitialValues(
          {
            initialInputDataSecret: {
              uuid: 'secret-1',
              name: 'Test Secret 1',
              data: { AWS_S3_BUCKET: 'test-bucket-1', AWS_DEFAULT_REGION: 'us-east-1' },
              type: 's3',
              invalid: false,
            },
            train_data_secret_name: 'Test Secret 1',
            train_data_bucket_name: 'test-bucket-1',
            train_data_file_key: 'ts.csv',
            task_type: 'timeseries',
            target_column: 'credit_score',
            timestamp_column: 'income',
            id_column: 'loan_amount',
            prediction_length: 10,
            top_n: 3,
          },
          {
            train_data_secret_name: 'Test Secret 1',
            train_data_bucket_name: 'test-bucket-1',
            train_data_file_key: 'ts.csv',
            task_type: 'timeseries',
            target_column: 'credit_score',
            timestamp_column: 'income',
            id_column: 'loan_amount',
            prediction_length: 10,
            top_n: 3,
          },
        );

        // Verify timeseries fields are pre-populated
        expect(screen.getByTestId('timestamp_column-select')).toHaveTextContent('income');
        expect(screen.getByTestId('id_column-select')).toHaveTextContent('loan_amount');

        // Change target column to 'income' which conflicts with timestamp_column
        selectTargetColumn('income');

        // timestamp_column should be cleared, id_column should remain
        expect(screen.getByTestId('timestamp_column-select')).toHaveTextContent('Select a column');
        expect(screen.getByTestId('id_column-select')).toHaveTextContent('loan_amount');
      });
    });

    describe('Prediction length', () => {
      it('should show validation state for an out-of-range value and recover', async () => {
        renderComponent();
        selectSecretAndFile();
        selectTargetColumn('income');
        selectPredictionType('timeseries');

        const input = screen.getByTestId('prediction-length-input').querySelector('input')!;
        fireEvent.change(input, { target: { value: '101' } });
        fireEvent.blur(input);

        await waitFor(() => {
          expect(input).toHaveAttribute('aria-invalid', 'true');
        });

        fireEvent.change(input, { target: { value: '5' } });
        fireEvent.blur(input);

        await waitFor(() => {
          expect(input).not.toHaveAttribute('aria-invalid', 'true');
        });
      });
    });

    describe('Run preset', () => {
      it('should preserve balanced and remap or reset metrics when switching prediction types', () => {
        renderComponent();
        selectSecretAndFile();
        selectTargetColumn('income');
        selectPredictionType('regression');

        fireEvent.click(screen.getByTestId('preset-radio-balanced'));
        fireEvent.click(screen.getByTestId('optimization-metric-edit'));
        fireEvent.click(screen.getByTestId('eval-metric-radio-root_mean_squared_error'));
        fireEvent.click(screen.getByTestId('optimization-metric-save'));

        selectPredictionType('timeseries');
        expect(screen.getByTestId('preset-radio-balanced')).toBeChecked();
        fireEvent.click(screen.getByTestId('optimization-metric-edit'));
        expect(screen.getByTestId('eval-metric-radio-RMSE')).toBeChecked();
        fireEvent.click(screen.getByTestId('eval-metric-radio-MASE'));
        fireEvent.click(screen.getByTestId('optimization-metric-save'));

        selectPredictionType('regression');
        expect(screen.getByTestId('preset-radio-balanced')).toBeChecked();
        fireEvent.click(screen.getByTestId('optimization-metric-edit'));
        expect(screen.getByTestId('eval-metric-radio-r2')).toBeChecked();
      });

      it.each([
        { taskType: 'binary', target: 'approval_status', metric: 'f1', defaultMetric: 'accuracy' },
        {
          taskType: 'multiclass',
          target: 'risk_category',
          metric: 'f1_macro',
          defaultMetric: 'accuracy',
        },
        {
          taskType: 'regression',
          target: 'income',
          metric: 'root_mean_squared_error',
          defaultMetric: 'r2',
        },
        { taskType: 'timeseries', target: 'income', metric: 'RMSE', defaultMetric: 'MASE' },
      ])(
        'should preserve $taskType settings across metric cancellation, saving, and preset changes',
        async ({ taskType, target, metric, defaultMetric }) => {
          renderComponent();
          selectSecretAndFile();
          selectTargetColumn(target);
          selectPredictionType(taskType);

          const topNInput = screen.getByTestId('top-n-input').querySelector('input')!;
          fireEvent.change(topNInput, { target: { value: '1' } });

          fireEvent.click(screen.getByTestId('optimization-metric-edit'));
          fireEvent.click(screen.getByTestId(`eval-metric-radio-${metric}`));
          fireEvent.click(screen.getByTestId('optimization-metric-cancel'));
          expect(screen.getByTestId('optimization-metric-value')).toHaveTextContent(
            formatMetricName(defaultMetric),
          );

          fireEvent.click(screen.getByTestId('optimization-metric-edit'));
          expect(screen.getByTestId(`eval-metric-radio-${defaultMetric}`)).toBeChecked();
          fireEvent.click(screen.getByTestId(`eval-metric-radio-${metric}`));
          fireEvent.click(screen.getByTestId('optimization-metric-save'));

          const presets =
            taskType === 'timeseries' ? ['balanced', 'speed'] : ['balanced', 'quality', 'speed'];
          for (const preset of presets) {
            fireEvent.click(screen.getByTestId(`preset-radio-${preset}`));
            expect(screen.getByTestId(`preset-radio-${preset}`)).toBeChecked();
            expect(screen.getByTestId(`task-type-radio-${taskType}`)).toBeChecked();
            expect(topNInput).toHaveValue(1);
            expect(screen.getByTestId('optimization-metric-value')).toHaveTextContent(
              formatMetricName(metric),
            );
          }

          fireEvent.click(screen.getByTestId('optimization-metric-edit'));
          expect(screen.getByTestId(`eval-metric-radio-${metric}`)).toBeChecked();
          fireEvent.click(screen.getByTestId('optimization-metric-cancel'));
          await waitFor(() => {
            expect(screen.queryByTestId('optimization-metric-modal')).not.toBeInTheDocument();
          });
        },
      );

      it('should render preset radio buttons with Faster selected by default', () => {
        renderComponent();
        selectSecretAndFile();
        selectTargetColumn();
        selectPredictionType('binary');

        const fasterRadio = screen.getByTestId('preset-radio-speed');
        const betterQualityRadio = screen.getByTestId('preset-radio-balanced');
        const bestQualityRadio = screen.getByTestId('preset-radio-quality');
        expect(fasterRadio).toBeInTheDocument();
        expect(betterQualityRadio).toBeInTheDocument();
        expect(bestQualityRadio).toBeInTheDocument();
        expect(fasterRadio).toBeChecked();
        expect(betterQualityRadio).not.toBeChecked();
        expect(bestQualityRadio).not.toBeChecked();
      });

      it('should display preset labels and selection budgets', () => {
        renderComponent();
        selectSecretAndFile();
        selectTargetColumn();
        selectPredictionType('binary');

        expect(screen.getByText('Faster')).toBeInTheDocument();
        expect(screen.getByText('Better quality')).toBeInTheDocument();
        expect(screen.getByText('Best quality')).toBeInTheDocument();
        expect(screen.getByText(/45-minute model-selection budget/)).toBeInTheDocument();
        expect(screen.getByText(/Up to 3 hours for model selection/)).toBeInTheDocument();
        expect(
          screen.getByText(/Up to 6 hours for model selection, plus data loading and refit/),
        ).toBeInTheDocument();
      });

      it('should switch preset when clicking the other radio', () => {
        renderComponent();
        selectSecretAndFile();
        selectTargetColumn();
        selectPredictionType('binary');

        const betterQualityRadio = screen.getByTestId('preset-radio-balanced');
        fireEvent.click(betterQualityRadio);

        expect(betterQualityRadio).toBeChecked();
        expect(screen.getByTestId('preset-radio-speed')).not.toBeChecked();
      });

      it('should render with balanced preset when configured', () => {
        renderComponent({ preset: 'balanced' });
        selectSecretAndFile();
        selectTargetColumn();
        selectPredictionType('binary');

        expect(screen.getByTestId('preset-radio-balanced')).toBeChecked();
        expect(screen.getByTestId('preset-radio-speed')).not.toBeChecked();
      });

      it('should select the quality preset and display its summary', () => {
        renderComponent();
        selectSecretAndFile();
        selectTargetColumn();
        selectPredictionType('binary');

        const qualityRadio = screen.getByTestId('preset-radio-quality');
        fireEvent.click(qualityRadio);

        expect(qualityRadio).toBeChecked();
        expect(screen.getByTestId('preset-radio-speed')).not.toBeChecked();
        expect(screen.getByText(/16 vCPU \/ 64 GiB/)).toBeInTheDocument();
        expect(
          screen.getByText(/Up to 6 hours for model selection, plus data loading and refit/),
        ).toBeInTheDocument();
        expect(screen.getByText(/samples up to 10 GiB/)).toBeInTheDocument();
        expect(
          screen.getByText(/maximum model search quality is worth the longer run/i),
        ).toBeInTheDocument();
      });

      it('should offer quality for timeseries runs', () => {
        renderComponent();
        selectSecretAndFile();
        selectTargetColumn();
        selectPredictionType('timeseries');

        expect(screen.getByTestId('preset-radio-quality')).toBeInTheDocument();
        expect(screen.getByTestId('preset-radio-speed')).toBeInTheDocument();
        expect(screen.getByTestId('preset-radio-balanced')).toBeInTheDocument();
        expect(screen.getByText(/10-minute model-selection budget/)).toBeInTheDocument();
        expect(screen.getByText(/Up to 1 hour for model selection/)).toBeInTheDocument();
        expect(
          screen.getByText(/Up to 2 hours for model selection; data loading and refit/),
        ).toBeInTheDocument();
      });

      it('should preserve quality when switching to timeseries', () => {
        renderComponent();
        selectSecretAndFile();
        selectTargetColumn();

        fireEvent.click(screen.getByTestId('preset-radio-quality'));
        expect(screen.getByTestId('preset-radio-quality')).toBeChecked();

        selectPredictionType('timeseries');

        expect(screen.getByTestId('preset-radio-quality')).toBeChecked();
        expect(screen.getByTestId('preset-radio-speed')).not.toBeChecked();
      });

      it('should preserve quality when opening a timeseries run in reconfigure', () => {
        const initialValues = {
          train_data_secret_name: 'Test Secret 1',
          train_data_bucket_name: 'test-bucket-1',
          train_data_file_key: 'ts.csv',
          task_type: 'timeseries' as const,
          target_column: 'credit_score',
          timestamp_column: 'income',
          preset: 'quality' as const,
        };
        renderWithInitialValues(
          {
            ...initialValues,
            initialInputDataSecret: {
              uuid: 'secret-1',
              name: 'Test Secret 1',
              data: { AWS_S3_BUCKET: 'test-bucket-1', AWS_DEFAULT_REGION: 'us-east-1' },
              type: 's3',
              invalid: false,
            },
          },
          initialValues,
        );

        expect(screen.getByTestId('preset-radio-quality')).toBeChecked();
        expect(screen.getByTestId('preset-radio-speed')).not.toBeChecked();
      });
    });

    describe('Top models to consider', () => {
      it('should render the top N input with default value 3', () => {
        renderComponent();
        selectSecretAndFile();
        selectTargetColumn();
        selectPredictionType('binary');
        const input = screen.getByTestId('top-n-input').querySelector('input');
        expect(input).toHaveValue(3);
      });

      it('should show error message when top N is below the minimum', async () => {
        renderComponent();
        selectSecretAndFile();
        selectTargetColumn();
        selectPredictionType('binary');

        const input = screen.getByTestId('top-n-input').querySelector('input')!;
        fireEvent.change(input, { target: { value: '0' } });

        await waitFor(() => {
          expect(screen.getByText('Minimum number of top models is 1')).toBeInTheDocument();
        });
      });

      describe('Dynamic max validation based on task type', () => {
        it('should accept top N at maximum (10) for binary classification', async () => {
          renderComponent();
          selectSecretAndFile();
          selectTargetColumn();
          selectPredictionType('binary');

          const input = screen.getByTestId('top-n-input').querySelector('input')!;
          fireEvent.change(input, { target: { value: '10' } });
          fireEvent.blur(input); // Trigger validation

          // Should not show any error message for value at max
          expect(screen.queryByText('Maximum number of top models is 10')).not.toBeInTheDocument();
          expect(screen.queryByText('Maximum number of top models is 7')).not.toBeInTheDocument();
        });

        it('should reject top N exceeding maximum (10) for binary classification', async () => {
          renderComponent();
          selectSecretAndFile();
          selectTargetColumn();
          selectPredictionType('binary');

          const input = screen.getByTestId('top-n-input').querySelector('input')!;
          fireEvent.change(input, { target: { value: '11' } });

          await waitFor(() => {
            expect(screen.getByText('Maximum number of top models is 10')).toBeInTheDocument();
          });
        });

        it('should accept top N at maximum (10) for multiclass classification', async () => {
          renderComponent();
          selectSecretAndFile();
          selectTargetColumn();
          selectPredictionType('multiclass');

          const input = screen.getByTestId('top-n-input').querySelector('input')!;
          fireEvent.change(input, { target: { value: '10' } });
          fireEvent.blur(input);

          expect(screen.queryByText('Maximum number of top models is 10')).not.toBeInTheDocument();
          expect(screen.queryByText('Maximum number of top models is 7')).not.toBeInTheDocument();
        });

        it('should reject top N exceeding maximum (10) for multiclass classification', async () => {
          renderComponent();
          selectSecretAndFile();
          selectTargetColumn();
          selectPredictionType('multiclass');

          const input = screen.getByTestId('top-n-input').querySelector('input')!;
          fireEvent.change(input, { target: { value: '11' } });

          await waitFor(() => {
            expect(screen.getByText('Maximum number of top models is 10')).toBeInTheDocument();
          });
        });

        it('should accept top N at maximum (10) for regression', async () => {
          renderComponent();
          selectSecretAndFile();
          selectTargetColumn();
          selectPredictionType('regression');

          const input = screen.getByTestId('top-n-input').querySelector('input')!;
          fireEvent.change(input, { target: { value: '10' } });
          fireEvent.blur(input);

          expect(screen.queryByText('Maximum number of top models is 10')).not.toBeInTheDocument();
          expect(screen.queryByText('Maximum number of top models is 7')).not.toBeInTheDocument();
        });

        it('should reject top N exceeding maximum (10) for regression', async () => {
          renderComponent();
          selectSecretAndFile();
          selectTargetColumn();
          selectPredictionType('regression');

          const input = screen.getByTestId('top-n-input').querySelector('input')!;
          fireEvent.change(input, { target: { value: '11' } });

          await waitFor(() => {
            expect(screen.getByText('Maximum number of top models is 10')).toBeInTheDocument();
          });
        });

        it('should accept top N at maximum (7) for timeseries', async () => {
          renderComponent();
          selectSecretAndFile();
          selectTargetColumn();
          selectPredictionType('timeseries');

          const input = screen.getByTestId('top-n-input').querySelector('input')!;
          fireEvent.change(input, { target: { value: '7' } });
          fireEvent.blur(input);

          expect(screen.queryByText('Maximum number of top models is 10')).not.toBeInTheDocument();
          expect(screen.queryByText('Maximum number of top models is 7')).not.toBeInTheDocument();
        });

        it('should reject top N exceeding maximum (7) for timeseries', async () => {
          renderComponent();
          selectSecretAndFile();
          selectTargetColumn();
          selectPredictionType('timeseries');

          const input = screen.getByTestId('top-n-input').querySelector('input')!;
          fireEvent.change(input, { target: { value: '8' } });

          await waitFor(() => {
            expect(screen.getByText('Maximum number of top models is 7')).toBeInTheDocument();
          });
        });

        it('should automatically show error when switching from tabular to timeseries with top N exceeding new max', async () => {
          renderComponent();
          selectSecretAndFile();
          selectTargetColumn();
          selectPredictionType('binary');

          const input = screen.getByTestId('top-n-input').querySelector('input')!;
          // Set to 8 (valid for tabular max 10, invalid for timeseries max 7)
          fireEvent.change(input, { target: { value: '8' } });
          fireEvent.blur(input);

          // Should be valid for binary (max 10)
          expect(screen.queryByText('Maximum number of top models is 10')).not.toBeInTheDocument();
          expect(screen.queryByText('Maximum number of top models is 7')).not.toBeInTheDocument();

          // Switch to timeseries - error should appear automatically without touching the field
          selectPredictionType('timeseries');

          await waitFor(() => {
            expect(screen.getByText('Maximum number of top models is 7')).toBeInTheDocument();
          });
        });

        it('should automatically clear error when switching from timeseries to tabular with top N within new max', async () => {
          renderComponent();
          selectSecretAndFile();
          selectTargetColumn();
          selectPredictionType('timeseries');

          const input = screen.getByTestId('top-n-input').querySelector('input')!;
          // Set to 8 (invalid for timeseries max 7)
          fireEvent.change(input, { target: { value: '8' } });
          fireEvent.blur(input);

          // Should show error for timeseries (max 7)
          await waitFor(() => {
            expect(screen.getByText('Maximum number of top models is 7')).toBeInTheDocument();
          });

          // Switch to binary - error should clear automatically without touching the field
          selectPredictionType('binary');

          await waitFor(() => {
            expect(
              screen.queryByText('Maximum number of top models is 10'),
            ).not.toBeInTheDocument();
            expect(screen.queryByText('Maximum number of top models is 7')).not.toBeInTheDocument();
          });
        });
      });
    });
  });

  describe('reconfigure with initialValues', () => {
    it('should show the selected secret value when initialInputDataSecret is provided', () => {
      renderWithInitialValues(
        {
          initialInputDataSecret: {
            uuid: 'secret-1',
            name: 'Test Secret 1',
            data: { AWS_S3_BUCKET: 'test-bucket-1', AWS_DEFAULT_REGION: 'us-east-1' },
            type: 's3',
            invalid: false,
          },
          train_data_secret_name: 'Test Secret 1',
          train_data_bucket_name: 'test-bucket-1',
          train_data_file_key: 'train.csv',
          task_type: 'binary',
          label_column: 'approval_status',
          top_n: 5,
        },
        {
          train_data_secret_name: 'Test Secret 1',
          train_data_bucket_name: 'test-bucket-1',
          train_data_file_key: 'train.csv',
          task_type: 'binary',
          label_column: 'approval_status',
          top_n: 5,
        },
      );

      expect(screen.getByTestId('aws-secret-selector-value')).toHaveTextContent('Test Secret 1');
    });

    it('should show the selected training data file when train_data_file_key is provided', () => {
      renderWithInitialValues(
        {
          initialInputDataSecret: {
            uuid: 'secret-1',
            name: 'Test Secret 1',
            data: { AWS_S3_BUCKET: 'test-bucket-1', AWS_DEFAULT_REGION: 'us-east-1' },
            type: 's3',
            invalid: false,
          },
          train_data_secret_name: 'Test Secret 1',
          train_data_bucket_name: 'test-bucket-1',
          train_data_file_key: 'my-data/train.csv',
          task_type: 'binary',
          label_column: 'approval_status',
          top_n: 5,
        },
        {
          train_data_secret_name: 'Test Secret 1',
          train_data_bucket_name: 'test-bucket-1',
          train_data_file_key: 'my-data/train.csv',
          task_type: 'binary',
          label_column: 'approval_status',
          top_n: 5,
        },
      );

      // The file table should show the file name extracted from the key
      const table = screen.getByRole('grid', { name: 'Selected training data file' });
      expect(table).toBeInTheDocument();
      expect(screen.getByText('train.csv')).toBeInTheDocument();
    });

    it('should not fire training data / target column funnel milestones for pre-populated reconfigure values', () => {
      renderWithInitialValues(
        {
          initialInputDataSecret: {
            uuid: 'secret-1',
            name: 'Test Secret 1',
            data: { AWS_S3_BUCKET: 'test-bucket-1', AWS_DEFAULT_REGION: 'us-east-1' },
            type: 's3',
            invalid: false,
          },
          train_data_secret_name: 'Test Secret 1',
          train_data_bucket_name: 'test-bucket-1',
          train_data_file_key: 'data.csv',
          task_type: 'multiclass',
          target_column: 'risk_category',
          top_n: 3,
        },
        {
          train_data_secret_name: 'Test Secret 1',
          train_data_bucket_name: 'test-bucket-1',
          train_data_file_key: 'data.csv',
          task_type: 'multiclass',
          target_column: 'risk_category',
          top_n: 3,
        },
      );

      expect(trackEvent).not.toHaveBeenCalledWith(
        'AutoML Training Data Configured',
        expect.anything(),
      );
      expect(trackEvent).not.toHaveBeenCalledWith(
        'AutoML Target Column Configured',
        expect.anything(),
      );
    });

    it('should fire the target column milestone and funnel step only when a pre-populated target column is replaced', () => {
      const onFunnelStepChange = jest.fn();
      const initialValues = {
        train_data_secret_name: 'Test Secret 1',
        train_data_bucket_name: 'test-bucket-1',
        train_data_file_key: 'data.csv',
        task_type: 'multiclass' as const,
        target_column: 'risk_category',
        top_n: 3,
      };
      renderWithQueryClient(
        <AutomlConfigure
          initialInputDataSecret={{
            uuid: 'secret-1',
            name: 'Test Secret 1',
            data: { AWS_S3_BUCKET: 'test-bucket-1', AWS_DEFAULT_REGION: 'us-east-1' },
            type: 's3',
            invalid: false,
          }}
          onFunnelStepChange={onFunnelStepChange}
        />,
        initialValues,
      );

      // Mount: the pre-populated target column must not count as a user selection.
      expect(trackEvent).not.toHaveBeenCalledWith(
        'AutoML Target Column Configured',
        expect.anything(),
      );
      expect(onFunnelStepChange).not.toHaveBeenCalled();

      // Replace the pre-populated target column with a real user selection.
      fireEvent.click(screen.getByTestId('target_column-select'));
      fireEvent.click(screen.getByRole('option', { name: /income/ }));

      expect(trackEvent).toHaveBeenCalledWith('AutoML Target Column Configured', {});
      expect(onFunnelStepChange).toHaveBeenCalledWith('predictionType');
    });

    it('should fire the training data milestone only when a pre-populated training data file is replaced', () => {
      const initialValues = {
        train_data_secret_name: 'Test Secret 1',
        train_data_bucket_name: 'test-bucket-1',
        train_data_file_key: 'old-data.csv',
        top_n: 3,
      };
      renderWithInitialValues(
        {
          initialInputDataSecret: {
            uuid: 'secret-1',
            name: 'Test Secret 1',
            data: { AWS_S3_BUCKET: 'test-bucket-1', AWS_DEFAULT_REGION: 'us-east-1' },
            type: 's3',
            invalid: false,
          },
          ...initialValues,
        },
        initialValues,
      );

      // Mount: the pre-populated training data file must not count as a user selection.
      expect(trackEvent).not.toHaveBeenCalledWith(
        'AutoML Training Data Configured',
        expect.anything(),
      );

      // Replace the pre-populated file via the file explorer — a real user selection.
      fireEvent.click(screen.getByRole('button', { name: 'Browse bucket' }));
      fireEvent.click(screen.getByTestId('file-explorer-select-file'));

      expect(trackEvent).toHaveBeenCalledWith('AutoML Training Data Configured', {
        trainingDataSourceType: 'select',
      });
    });

    it('should pre-select the prediction type card when task_type is provided', () => {
      renderWithInitialValues(
        {
          initialInputDataSecret: {
            uuid: 'secret-1',
            name: 'Test Secret 1',
            data: { AWS_S3_BUCKET: 'test-bucket-1', AWS_DEFAULT_REGION: 'us-east-1' },
            type: 's3',
            invalid: false,
          },
          train_data_secret_name: 'Test Secret 1',
          train_data_bucket_name: 'test-bucket-1',
          train_data_file_key: 'data.csv',
          task_type: 'multiclass',
          target_column: 'risk_category',
          top_n: 3,
        },
        {
          train_data_secret_name: 'Test Secret 1',
          train_data_bucket_name: 'test-bucket-1',
          train_data_file_key: 'data.csv',
          task_type: 'multiclass',
          target_column: 'risk_category',
          top_n: 3,
        },
      );

      expect(screen.getByTestId('task-type-card-multiclass')).toHaveClass('pf-m-selected');
      showOtherPredictionTypes();
      expect(screen.getByTestId('task-type-card-binary')).not.toHaveClass('pf-m-selected');
    });

    it('should show the top_n value from initialValues', () => {
      renderWithInitialValues(
        {
          initialInputDataSecret: {
            uuid: 'secret-1',
            name: 'Test Secret 1',
            data: { AWS_S3_BUCKET: 'test-bucket-1', AWS_DEFAULT_REGION: 'us-east-1' },
            type: 's3',
            invalid: false,
          },
          train_data_secret_name: 'Test Secret 1',
          train_data_bucket_name: 'test-bucket-1',
          train_data_file_key: 'data.csv',
          task_type: 'binary',
          label_column: 'target',
          top_n: 7,
        },
        {
          train_data_secret_name: 'Test Secret 1',
          train_data_bucket_name: 'test-bucket-1',
          train_data_file_key: 'data.csv',
          task_type: 'binary',
          label_column: 'target',
          top_n: 7,
        },
      );

      const input = screen.getByTestId('top-n-input').querySelector('input');
      expect(input).toHaveValue(7);
    });

    it('should show label column fields for tabular task type from initialValues', () => {
      renderWithInitialValues(
        {
          initialInputDataSecret: {
            uuid: 'secret-1',
            name: 'Test Secret 1',
            data: { AWS_S3_BUCKET: 'test-bucket-1', AWS_DEFAULT_REGION: 'us-east-1' },
            type: 's3',
            invalid: false,
          },
          train_data_secret_name: 'Test Secret 1',
          train_data_bucket_name: 'test-bucket-1',
          train_data_file_key: 'data.csv',
          task_type: 'regression',
          target_column: 'income',
          top_n: 5,
        },
        {
          train_data_secret_name: 'Test Secret 1',
          train_data_bucket_name: 'test-bucket-1',
          train_data_file_key: 'data.csv',
          task_type: 'regression',
          target_column: 'income',
          top_n: 5,
        },
      );

      expect(screen.getByText('Target column')).toBeInTheDocument();
      expect(screen.getByTestId('target_column-select')).toBeInTheDocument();
    });

    it('should show timeseries fields when task_type is timeseries from initialValues', () => {
      renderWithInitialValues(
        {
          initialInputDataSecret: {
            uuid: 'secret-1',
            name: 'Test Secret 1',
            data: { AWS_S3_BUCKET: 'test-bucket-1', AWS_DEFAULT_REGION: 'us-east-1' },
            type: 's3',
            invalid: false,
          },
          train_data_secret_name: 'Test Secret 1',
          train_data_bucket_name: 'test-bucket-1',
          train_data_file_key: 'ts.csv',
          task_type: 'timeseries',
          target_column: 'credit_score',
          id_column: 'store_id',
          timestamp_column: 'date',
          prediction_length: 30,
          top_n: 3,
        },
        {
          train_data_secret_name: 'Test Secret 1',
          train_data_bucket_name: 'test-bucket-1',
          train_data_file_key: 'ts.csv',
          task_type: 'timeseries',
          target_column: 'credit_score',
          id_column: 'store_id',
          timestamp_column: 'date',
          prediction_length: 30,
          top_n: 3,
        },
      );

      expect(screen.getByTestId('task-type-card-timeseries')).toHaveClass('pf-m-selected');
      expect(screen.getByText('Target column')).toBeInTheDocument();
      expect(screen.getByTestId('target_column-select')).toBeInTheDocument();
      expect(screen.queryByText('Label column')).not.toBeInTheDocument();
    });

    it('should mark timeseries and regression as not recommended when target column is string type', () => {
      renderWithInitialValues(
        {
          initialInputDataSecret: {
            uuid: 'secret-1',
            name: 'Test Secret 1',
            data: { AWS_S3_BUCKET: 'test-bucket-1', AWS_DEFAULT_REGION: 'us-east-1' },
            type: 's3',
            invalid: false,
          },
          train_data_secret_name: 'Test Secret 1',
          train_data_bucket_name: 'test-bucket-1',
          train_data_file_key: 'data.csv',
          task_type: 'multiclass',
          target_column: 'risk_category',
          top_n: 3,
        },
        {
          train_data_secret_name: 'Test Secret 1',
          train_data_bucket_name: 'test-bucket-1',
          train_data_file_key: 'data.csv',
          task_type: 'multiclass',
          target_column: 'risk_category',
          top_n: 3,
        },
      );

      showOtherPredictionTypes();
      expect(screen.getByTestId('task-type-badge-not-recommended-timeseries')).toBeInTheDocument();
      expectPredictionTypeNotRecommended('regression');
      expectPredictionTypeEnabled('timeseries');
      expectPredictionTypeEnabled('regression');
      expectPredictionTypeRecommended('multiclass');
    });

    it('should mark binary as not recommended when target column has more than 2 unique values', () => {
      renderWithInitialValues(
        {
          initialInputDataSecret: {
            uuid: 'secret-1',
            name: 'Test Secret 1',
            data: { AWS_S3_BUCKET: 'test-bucket-1', AWS_DEFAULT_REGION: 'us-east-1' },
            type: 's3',
            invalid: false,
          },
          train_data_secret_name: 'Test Secret 1',
          train_data_bucket_name: 'test-bucket-1',
          train_data_file_key: 'data.csv',
          task_type: 'multiclass',
          target_column: 'risk_category',
          top_n: 3,
        },
        {
          train_data_secret_name: 'Test Secret 1',
          train_data_bucket_name: 'test-bucket-1',
          train_data_file_key: 'data.csv',
          task_type: 'multiclass',
          target_column: 'risk_category',
          top_n: 3,
        },
      );

      showOtherPredictionTypes();
      expectPredictionTypeNotRecommended('binary');
      expectPredictionTypeEnabled('binary');
      expectPredictionTypeRecommended('multiclass');
    });

    it('should mark binary as not recommended when target column has no values array', () => {
      renderWithInitialValues(
        {
          initialInputDataSecret: {
            uuid: 'secret-1',
            name: 'Test Secret 1',
            data: { AWS_S3_BUCKET: 'test-bucket-1', AWS_DEFAULT_REGION: 'us-east-1' },
            type: 's3',
            invalid: false,
          },
          train_data_secret_name: 'Test Secret 1',
          train_data_bucket_name: 'test-bucket-1',
          train_data_file_key: 'data.csv',
          task_type: 'regression',
          target_column: 'income',
          top_n: 3,
        },
        {
          train_data_secret_name: 'Test Secret 1',
          train_data_bucket_name: 'test-bucket-1',
          train_data_file_key: 'data.csv',
          task_type: 'regression',
          target_column: 'income',
          top_n: 3,
        },
      );

      showOtherPredictionTypes();
      expectPredictionTypeNotRecommended('binary');
      expectPredictionTypeEnabled('binary');
    });

    it('should keep prediction types selectable when target column has 2 or fewer unique values', () => {
      renderWithInitialValues(
        {
          initialInputDataSecret: {
            uuid: 'secret-1',
            name: 'Test Secret 1',
            data: { AWS_S3_BUCKET: 'test-bucket-1', AWS_DEFAULT_REGION: 'us-east-1' },
            type: 's3',
            invalid: false,
          },
          train_data_secret_name: 'Test Secret 1',
          train_data_bucket_name: 'test-bucket-1',
          train_data_file_key: 'data.csv',
          task_type: 'binary',
          target_column: 'approval_status',
          top_n: 3,
        },
        {
          train_data_secret_name: 'Test Secret 1',
          train_data_bucket_name: 'test-bucket-1',
          train_data_file_key: 'data.csv',
          task_type: 'binary',
          target_column: 'approval_status',
          top_n: 3,
        },
      );

      expectPredictionTypeRecommended('binary');
      showOtherPredictionTypes();
      expectPredictionTypeNotRecommended('multiclass');
      expect(screen.getByTestId('task-type-badge-not-recommended-timeseries')).toBeInTheDocument();
      expectPredictionTypeNotRecommended('regression');
      expectPredictionTypeEnabled('multiclass');
      expectPredictionTypeEnabled('timeseries');
      expectPredictionTypeEnabled('regression');
    });

    it('should keep timeseries and regression selectable when target column is numerical', () => {
      renderWithInitialValues(
        {
          initialInputDataSecret: {
            uuid: 'secret-1',
            name: 'Test Secret 1',
            data: { AWS_S3_BUCKET: 'test-bucket-1', AWS_DEFAULT_REGION: 'us-east-1' },
            type: 's3',
            invalid: false,
          },
          train_data_secret_name: 'Test Secret 1',
          train_data_bucket_name: 'test-bucket-1',
          train_data_file_key: 'data.csv',
          task_type: 'regression',
          target_column: 'credit_score',
          top_n: 3,
        },
        {
          train_data_secret_name: 'Test Secret 1',
          train_data_bucket_name: 'test-bucket-1',
          train_data_file_key: 'data.csv',
          task_type: 'regression',
          target_column: 'credit_score',
          top_n: 3,
        },
      );

      showOtherPredictionTypes();
      expectPredictionTypeEnabled('timeseries');
      expectPredictionTypeEnabled('regression');
    });

    it('should mark regression as not recommended when target column is string type', () => {
      renderWithInitialValues(
        {
          initialInputDataSecret: {
            uuid: 'secret-1',
            name: 'Test Secret 1',
            data: { AWS_S3_BUCKET: 'test-bucket-1', AWS_DEFAULT_REGION: 'us-east-1' },
            type: 's3',
            invalid: false,
          },
          train_data_secret_name: 'Test Secret 1',
          train_data_bucket_name: 'test-bucket-1',
          train_data_file_key: 'data.csv',
          task_type: 'binary',
          target_column: 'approval_status',
          top_n: 3,
        },
        {
          train_data_secret_name: 'Test Secret 1',
          train_data_bucket_name: 'test-bucket-1',
          train_data_file_key: 'data.csv',
          task_type: 'binary',
          target_column: 'approval_status',
          top_n: 3,
        },
      );

      showOtherPredictionTypes();
      expectPredictionTypeNotRecommended('regression');
      expectPredictionTypeEnabled('regression');
      expectPredictionTypeRecommended('binary');
      expectPredictionTypeNotRecommended('multiclass');
      expectPredictionTypeEnabled('multiclass');
    });
  });
});
