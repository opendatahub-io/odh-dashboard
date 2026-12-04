import * as React from 'react';
import { BrowserRouter } from 'react-router-dom';
import { Struct } from 'google-protobuf/google/protobuf/struct_pb';
import { Drawer } from '@patternfly/react-core';
import { render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import '@testing-library/jest-dom';
import { act } from 'react';
import { PipelineTask } from '#~/concepts/pipelines/topology';
import { PipelineArtifactTypeKF } from '#~/concepts/pipelines/kfTypes';
import { Artifact, Value } from '#~/third_party/mlmd';
import { ArtifactNodeDrawerContent } from '#~/concepts/pipelines/content/pipelinesDetails/pipelineRun/artifacts/ArtifactNodeDrawerContent';

jest.mock('#~/components/markdown/MarkdownComponent', () => ({
  __esModule: true,
  default: ({ data }: { data: string }) => <div data-testid="mock-markdown">{data}</div>,
}));

const mockReadBoundedText = jest.fn();
jest.mock('#~/concepts/pipelines/content/pipelinesDetails/pipelineRun/artifacts/utils', () => ({
  ...jest.requireActual(
    '#~/concepts/pipelines/content/pipelinesDetails/pipelineRun/artifacts/utils',
  ),
  readBoundedText: (...args: unknown[]) => mockReadBoundedText(...args),
}));

const task: PipelineTask = {
  type: 'artifact',
  name: 'metrics',
  metadata: createArtifact('system.Metrics'),
  inputs: { artifacts: [{ label: 'metrics', type: 'system.Metrics (0.0.1)' }] },
};

jest.mock('#~/concepts/pipelines/content/compareRuns/metricsSection/confusionMatrix/utils', () => ({
  isConfusionMatrix: jest.fn(() => true),
}));

jest.mock('#~/concepts/pipelines/content/compareRuns/metricsSection/roc/utils', () => ({
  buildRocCurveConfig: jest.fn(() => ({})),
  isConfidenceMetric: jest.fn(() => true),
}));

jest.mock('#~/redux/hooks', () => ({
  useAppDispatch: jest.fn(),
}));

jest.mock('#~/concepts/pipelines/content/artifacts/charts/confusionMatrix/utils', () => ({
  buildConfusionMatrixConfig: jest.fn(() => ({
    labels: ['Some label'],
    data: [[0]],
  })),
}));

jest.mock('@odh-dashboard/plugin-core/areas', () => ({
  ...jest.requireActual('@odh-dashboard/plugin-core/areas'),
  useIsAreaAvailable: jest.fn(() => ({
    status: true,
    featureFlags: {},
    reliantAreas: {},
    requiredComponents: {},
    requiredCapabilities: {},
  })),
}));

jest.mock('#~/concepts/pipelines/context/PipelinesContext', () => ({
  usePipelinesAPI: jest.fn(() => ({
    pipelinesServer: {
      initializing: false,
      installed: true,
      compatible: true,
      timedOut: false,
      name: 'dspa',
    },
    namespace: 'Test namespace',
    project: {
      metadata: {
        name: 'Test namespace',
      },
      kind: 'Project',
    },
    apiAvailable: true,
    api: {
      getArtifact: jest.fn(() =>
        // eslint-disable-next-line camelcase
        Promise.resolve({ download_url: 'https://example.com/download-url' }),
      ),
    },
  })),
}));

const mockGetStorageObjectDownloadUrl = jest.fn();
const mockGetStorageObjectRenderUrl = jest.fn();

jest.mock('#~/concepts/pipelines/apiHooks/useArtifactStorage', () => ({
  useArtifactStorage: () => ({
    getStorageObjectSize: jest.fn(),
    getStorageObjectDownloadUrl: mockGetStorageObjectDownloadUrl,
    getStorageObjectRenderUrl: mockGetStorageObjectRenderUrl,
  }),
}));

describe('ArtifactNodeDrawerContent', () => {
  beforeEach(() => {
    mockGetStorageObjectDownloadUrl.mockReset();
    mockGetStorageObjectRenderUrl.mockReset();
    mockReadBoundedText.mockReset();
  });

  it('renders artifact drawer content', async () => {
    await act(async () =>
      render(
        <BrowserRouter>
          <Drawer isExpanded>
            <ArtifactNodeDrawerContent
              task={task}
              upstreamTaskName="some-upstream-task"
              onClose={jest.fn()}
            />
          </Drawer>
        </BrowserRouter>,
      ),
    );

    expect(screen.getByRole('tab', { name: 'Artifact details' })).toHaveAttribute(
      'aria-selected',
      'true',
    );

    const artifactDetailsList = screen.getByTestId('artifact-details-description-list');
    expect(within(artifactDetailsList).getByText('some-upstream-task')).toBeVisible();
    expect(within(artifactDetailsList).getByText('metrics')).toBeVisible();
    expect(within(artifactDetailsList).getByText('system.Metrics')).toBeVisible();
    expect(within(artifactDetailsList).getByText('1 Jan 2023')).toBeVisible();

    const artifactUriList = screen.getByTestId('artifact-uri-description-list');
    expect(within(artifactUriList).getByText('-')).toBeVisible();
  });

  it('renders "Scalar metrics" visualization drawer content', async () => {
    const user = userEvent.setup();
    await act(async () =>
      render(
        <BrowserRouter>
          <Drawer isExpanded>
            <ArtifactNodeDrawerContent
              task={task}
              upstreamTaskName="some-upstream-task"
              onClose={jest.fn()}
            />
          </Drawer>
        </BrowserRouter>,
      ),
    );

    await user.click(screen.getByRole('tab', { name: 'Visualization' }));
    expect(screen.getByRole('heading', { name: 'Scalar metrics' })).toBeVisible();
  });

  it('renders "ROC curve" visualization drawer content', async () => {
    const confidenceMetricsStruct = Struct.fromJavaScript({
      list: [
        {
          confidenceThreshold: 0,
          falsePositiveRate: 0,
          recall: 0,
        },
      ],
    });

    const user = userEvent.setup();
    const confidenceMetricsValue = new Value();
    confidenceMetricsValue.setStructValue(confidenceMetricsStruct);

    await act(async () =>
      render(
        <BrowserRouter>
          <Drawer isExpanded>
            <ArtifactNodeDrawerContent
              task={{
                ...task,
                metadata: createArtifact('system.ClassificationMetrics', {
                  key: 'confidenceMetrics',
                  value: confidenceMetricsValue,
                }),
              }}
              upstreamTaskName="some-upstream-task"
              onClose={jest.fn()}
            />
          </Drawer>
        </BrowserRouter>,
      ),
    );

    await user.click(screen.getByRole('tab', { name: 'Visualization' }));
    expect(screen.getByRole('heading', { name: 'ROC curve' })).toBeVisible();
  });

  it('renders "Confusion matrix metrics" visualization drawer content', async () => {
    const user = userEvent.setup();

    render(
      <BrowserRouter>
        <Drawer isExpanded>
          <ArtifactNodeDrawerContent
            task={{
              ...task,
              metadata: createArtifact('system.ClassificationMetrics', {
                key: 'confusionMatrix',
                value: new Value(),
              }),
            }}
            upstreamTaskName="some-upstream-task"
            onClose={jest.fn()}
          />
        </Drawer>
      </BrowserRouter>,
    );

    await user.click(screen.getByRole('tab', { name: 'Visualization' }));
    expect(screen.getByRole('heading', { name: 'Confusion matrix metrics' })).toBeVisible();
  });

  it('should not render "Dataset" visualization drawer tab', async () => {
    render(
      <BrowserRouter>
        <Drawer isExpanded>
          <ArtifactNodeDrawerContent
            task={{
              ...task,
              metadata: createArtifact('system.Dataset', {
                key: 'dataset',
                value: new Value(),
              }),
            }}
            upstreamTaskName="some-upstream-task"
            onClose={jest.fn()}
          />
        </Drawer>
      </BrowserRouter>,
    );

    expect(screen.queryByRole('tab', { name: 'Visualization' })).toBeNull();
  });

  it('should not render "Model" visualization drawer tab', async () => {
    render(
      <BrowserRouter>
        <Drawer isExpanded>
          <ArtifactNodeDrawerContent
            task={{
              ...task,
              metadata: createArtifact('system.Model', {
                key: 'model',
                value: new Value(),
              }),
            }}
            upstreamTaskName="some-upstream-task"
            onClose={jest.fn()}
          />
        </Drawer>
      </BrowserRouter>,
    );

    expect(screen.queryByRole('tab', { name: 'Visualization' })).toBeNull();
  });

  it('renders artifact details and visualization tabs for a REST classification metric', async () => {
    const user = userEvent.setup();
    render(
      <BrowserRouter>
        <Drawer isExpanded>
          <ArtifactNodeDrawerContent
            task={{
              type: 'artifact',
              name: 'classification_metrics',
              inputs: {
                artifacts: [
                  {
                    label: 'classification_metrics',
                    type: 'system.ClassificationMetrics (0.0.1)',
                  },
                ],
              },
              resource: {
                // eslint-disable-next-line camelcase -- ArtifactKF field
                artifact_id: 'artifact-uuid',
                name: 'classification_metrics',
                type: PipelineArtifactTypeKF.CLASSIFICATION_METRIC,
                // eslint-disable-next-line camelcase -- ArtifactKF field
                created_at: '2023-01-01T17:40:00.000Z',
                metadata: {
                  confusionMatrix: {
                    annotationSpecs: [{ displayName: '0' }],
                    rows: [{ row: [1] }],
                  },
                  evaluationDataset: 'validation',
                },
              },
            }}
            upstreamTaskName="record-confusion-matrix"
            onClose={jest.fn()}
          />
        </Drawer>
      </BrowserRouter>,
    );

    expect(screen.getByRole('tab', { name: 'Artifact details' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    const artifactDetailsList = screen.getByTestId('artifact-details-description-list');
    expect(within(artifactDetailsList).getByText('record-confusion-matrix')).toBeVisible();
    expect(within(artifactDetailsList).getByText('classification_metrics')).toBeVisible();
    expect(within(artifactDetailsList).getByText('system.ClassificationMetrics')).toBeVisible();
    expect(within(artifactDetailsList).queryByText('confusionMatrix')).toBeNull();
    expect(screen.getByText('evaluationDataset')).toBeVisible();
    expect(screen.getByText('validation')).toBeVisible();
    expect(
      within(screen.getByTestId('artifact-uri-description-list')).getByText('-'),
    ).toBeVisible();

    await user.click(screen.getByRole('tab', { name: 'Visualization' }));
    expect(screen.getByRole('heading', { name: 'Confusion matrix metrics' })).toBeVisible();
  });

  it('renders accuracy and loss once in the REST scalar metrics tab', async () => {
    const user = userEvent.setup();
    render(
      <BrowserRouter>
        <Drawer isExpanded>
          <ArtifactNodeDrawerContent
            task={{
              type: 'artifact',
              name: 'metrics',
              inputs: {
                artifacts: [{ label: 'metrics', type: 'system.Metrics (0.0.1)' }],
              },
              resource: {
                // eslint-disable-next-line camelcase -- ArtifactKF field
                artifact_id: 'accuracy-id',
                name: 'accuracy',
                type: PipelineArtifactTypeKF.METRIC,
                metadata: {
                  accuracy: 0.91,
                  loss: 0.09,
                },
              },
            }}
            upstreamTaskName="record-metrics"
            onClose={jest.fn()}
          />
        </Drawer>
      </BrowserRouter>,
    );

    const artifactDetailsList = screen.getByTestId('artifact-details-description-list');
    expect(within(artifactDetailsList).getByRole('link', { name: 'metrics' })).toBeVisible();
    expect(
      within(screen.getByTestId('artifact-uri-description-list')).getByText('metrics'),
    ).toBeVisible();

    await user.click(screen.getByRole('tab', { name: 'Visualization' }));
    const table = screen.getByTestId('artifact-scalar-metrics-table');
    expect(screen.getByRole('heading', { name: 'Scalar metrics' })).toBeVisible();
    expect(within(table).getAllByText('accuracy')).toHaveLength(1);
    expect(within(table).getByText('loss')).toBeVisible();
    expect(within(table).getByText('0.91')).toBeVisible();
    expect(within(table).getByText('0.09')).toBeVisible();
  });

  it('links each scalar when a metrics output produced more than one artifact', () => {
    render(
      <BrowserRouter>
        <Drawer isExpanded>
          <ArtifactNodeDrawerContent
            task={{
              type: 'artifact',
              name: 'metrics',
              inputs: {
                artifacts: [{ label: 'metrics', type: 'system.Metrics (0.0.1)' }],
              },
              resource: {
                // eslint-disable-next-line camelcase -- ArtifactKF field
                artifact_id: 'accuracy-id',
                name: 'accuracy',
                type: PipelineArtifactTypeKF.METRIC,
                metadata: { accuracy: 0.91, loss: 0.09 },
              },
              resources: [
                {
                  // eslint-disable-next-line camelcase -- ArtifactKF field
                  artifact_id: 'accuracy-id',
                  name: 'accuracy',
                  type: PipelineArtifactTypeKF.METRIC,
                },
                {
                  // eslint-disable-next-line camelcase -- ArtifactKF field
                  artifact_id: 'loss-id',
                  name: 'loss',
                  type: PipelineArtifactTypeKF.METRIC,
                },
              ],
            }}
            upstreamTaskName="record-metrics"
            onClose={jest.fn()}
          />
        </Drawer>
      </BrowserRouter>,
    );

    const artifactDetailsList = screen.getByTestId('artifact-details-description-list');
    expect(within(artifactDetailsList).getByText('metrics')).toBeVisible();
    expect(
      within(artifactDetailsList).queryByRole('link', { name: 'metrics' }),
    ).not.toBeInTheDocument();
    expect(within(artifactDetailsList).getByRole('link', { name: 'accuracy' })).toHaveAttribute(
      'href',
      expect.stringContaining('/accuracy-id'),
    );
    expect(within(artifactDetailsList).getByRole('link', { name: 'loss' })).toHaveAttribute(
      'href',
      expect.stringContaining('/loss-id'),
    );
  });

  it('renders a visualization tab for a REST HTML artifact', async () => {
    const user = userEvent.setup();
    render(
      <BrowserRouter>
        <Drawer isExpanded>
          <ArtifactNodeDrawerContent
            task={{
              type: 'artifact',
              name: 'html_artifact',
              inputs: {
                artifacts: [{ label: 'html_artifact', type: 'system.HTML (0.0.1)' }],
              },
              resource: {
                // eslint-disable-next-line camelcase -- ArtifactKF field
                artifact_id: 'html-id',
                name: 'html_artifact',
                type: PipelineArtifactTypeKF.HTML,
                uri: 's3://bucket/html_artifact',
              },
            }}
            upstreamTaskName="record-html"
            onClose={jest.fn()}
          />
        </Drawer>
      </BrowserRouter>,
    );

    await user.click(screen.getByRole('tab', { name: 'Visualization' }));
    await waitFor(() => {
      expect(screen.getByTestId('artifact-visualization')).toBeInTheDocument();
    });
  });

  it('does not render a visualization tab for a REST dataset', () => {
    render(
      <BrowserRouter>
        <Drawer isExpanded>
          <ArtifactNodeDrawerContent
            task={{
              type: 'artifact',
              name: 'dataset',
              inputs: {
                artifacts: [{ label: 'dataset', type: 'system.Dataset (0.0.1)' }],
              },
              resource: {
                // eslint-disable-next-line camelcase -- ArtifactKF field
                artifact_id: 'artifact-uuid',
                name: 'dataset',
                type: PipelineArtifactTypeKF.DATASET,
                uri: 's3://bucket/dataset',
              },
            }}
            upstreamTaskName="train"
            onClose={jest.fn()}
          />
        </Drawer>
      </BrowserRouter>,
    );

    expect(screen.queryByRole('tab', { name: 'Visualization' })).toBeNull();
    expect(screen.getByTestId('artifact-resource-uri')).toHaveTextContent('s3://bucket/dataset');
  });

  it('shows sliced classification metadata on the details tab', () => {
    render(
      <BrowserRouter>
        <Drawer isExpanded>
          <ArtifactNodeDrawerContent
            task={{
              type: 'artifact',
              name: 'sliced_metrics',
              inputs: {
                artifacts: [
                  {
                    label: 'sliced_metrics',
                    type: 'system.SlicedClassificationMetrics (0.0.1)',
                  },
                ],
              },
              resource: {
                // eslint-disable-next-line camelcase -- ArtifactKF field
                artifact_id: 'sliced-id',
                name: 'sliced_metrics',
                type: PipelineArtifactTypeKF.SLICED_CLASSIFICATION_METRIC,
                metadata: {
                  evaluationSlices: [{ slice: 'age', metrics: { accuracy: 0.8 } }],
                },
              },
            }}
            upstreamTaskName="record-slices"
            onClose={jest.fn()}
          />
        </Drawer>
      </BrowserRouter>,
    );

    expect(screen.queryByRole('tab', { name: 'Visualization' })).toBeNull();
    expect(screen.getByText('evaluationSlices')).toBeVisible();
    expect(screen.getByTestId('artifact-resource-uri')).toHaveTextContent('-');
  });

  it('renders markdown visualization natively when fetch succeeds', async () => {
    mockGetStorageObjectDownloadUrl.mockResolvedValue('https://example.com/md');
    mockReadBoundedText.mockResolvedValue('# Hello Markdown');
    global.fetch = jest.fn().mockResolvedValue({ ok: true } as Response);

    const user = userEvent.setup();
    render(
      <BrowserRouter>
        <Drawer isExpanded>
          <ArtifactNodeDrawerContent
            task={{
              ...task,
              metadata: createArtifact('system.Markdown'),
            }}
            upstreamTaskName="some-upstream-task"
            onClose={jest.fn()}
          />
        </Drawer>
      </BrowserRouter>,
    );

    await user.click(screen.getByRole('tab', { name: 'Visualization' }));
    await waitFor(() => {
      expect(screen.getByTestId('mock-markdown')).toHaveTextContent('# Hello Markdown');
    });
    expect(screen.queryByTestId('artifact-visualization')).toBeNull();
    expect(screen.getByTestId('artifact-visualization-expand')).toBeInTheDocument();
  });

  it('falls back to iframe when markdown fetch fails', async () => {
    mockGetStorageObjectDownloadUrl.mockRejectedValue(new Error('CORS'));
    mockGetStorageObjectRenderUrl.mockResolvedValue('https://example.com/render');

    const user = userEvent.setup();
    render(
      <BrowserRouter>
        <Drawer isExpanded>
          <ArtifactNodeDrawerContent
            task={{
              ...task,
              metadata: createArtifact('system.Markdown'),
            }}
            upstreamTaskName="some-upstream-task"
            onClose={jest.fn()}
          />
        </Drawer>
      </BrowserRouter>,
    );

    await user.click(screen.getByRole('tab', { name: 'Visualization' }));
    await waitFor(() => {
      expect(screen.getByTestId('artifact-visualization')).toBeInTheDocument();
    });
    expect(screen.queryByTestId('mock-markdown')).toBeNull();
  });
});

function createArtifact(type: string, customProperty?: { key: string; value: Value }) {
  const artifact = new Artifact();

  artifact.setUri('some.uri');
  artifact.setType(type);
  artifact.setName('metrics');
  artifact.setCreateTimeSinceEpoch(1672585200000);

  if (customProperty) {
    artifact.getCustomPropertiesMap().set(customProperty.key, customProperty.value);
  }

  return artifact;
}
