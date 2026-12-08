/* eslint-disable camelcase -- KFP v2beta1 field names */
import { testHook } from '@odh-dashboard/jest-config/hooks';
import { PipelineArtifactTypeKF, PipelineRunKF } from '#~/concepts/pipelines/kfTypes';
import useCompareRunArtifacts from '#~/concepts/pipelines/content/compareRuns/metricsSection/useCompareRunArtifacts';
import {
  useMetricColumnNames,
  useMetricColumns,
} from '#~/concepts/pipelines/content/tables/pipelineRun/useMetricColumns';

jest.mock(
  '#~/concepts/pipelines/content/compareRuns/metricsSection/useCompareRunArtifacts',
  () => ({
    __esModule: true,
    default: jest.fn(),
  }),
);

describe('useMetricColumnNames', () => {
  const experimentId = 'test-experiment-id';
  const localStorageGetItemSpy = jest.spyOn(Storage.prototype, 'getItem');

  beforeEach(() => {
    localStorageGetItemSpy.mockReset();
  });

  it('returns first metric as default value when only 1 metric exists', () => {
    const renderResult = testHook(useMetricColumnNames)(new Set(['metric-1']), experimentId);
    expect(renderResult.result.current).toEqual(['metric-1']);
  });

  it('returns first 2 metrics as default values', () => {
    const renderResult = testHook(useMetricColumnNames)(
      new Set(['metric-1', 'metric-2', 'metric-3']),
      experimentId,
    );

    expect(renderResult.result.current).toEqual(['metric-1', 'metric-2']);
  });

  it('returns no metrics if localStorage columns are set as empty for the experiment', () => {
    localStorageGetItemSpy.mockReturnValue('[]');
    const renderResult = testHook(useMetricColumnNames)(new Set(['metric-1']), experimentId);

    expect(renderResult.result.current).toEqual([]);
  });

  it('returns no metrics if no defaults are available to choose from', () => {
    const renderResult = testHook(useMetricColumnNames)(new Set([]), experimentId);
    expect(renderResult.result.current).toEqual([]);
  });
});

describe('useMetricColumns', () => {
  const refresh = jest.fn();
  const runA = { run_id: 'run-a', display_name: 'Run A' } as PipelineRunKF;
  const runB = { run_id: 'run-b', display_name: 'Run B' } as PipelineRunKF;

  beforeEach(() => {
    jest.mocked(useCompareRunArtifacts).mockReset();
  });

  it('should keep loaded metrics and report the runs that failed or loaded in part', () => {
    jest.mocked(useCompareRunArtifacts).mockReturnValue([
      {
        runs: [
          {
            run: runA,
            artifacts: [
              {
                id: 'run-a:metrics',
                run: runA,
                taskName: 'record',
                artifactKey: 'metrics',
                artifact: {
                  artifact_id: 'accuracy-id',
                  name: 'accuracy',
                  type: PipelineArtifactTypeKF.METRIC,
                  number_value: 0.91,
                  metadata: { accuracy: 0.91 },
                },
              },
            ],
          },
        ],
        failedRunIds: ['run-b'],
        partialRunIds: ['run-a'],
      },
      true,
      undefined,
      refresh,
    ]);

    const renderResult = testHook(useMetricColumns)([runA, runB]);

    expect(renderResult.result.current.failedRunIds).toEqual(['run-b']);
    expect(renderResult.result.current.partialRunIds).toEqual(['run-a']);
    expect(renderResult.result.current.runArtifactsError).toBeUndefined();
    expect(renderResult.result.current.runs[0]?.metrics.map((metric) => metric.name)).toEqual([
      'accuracy',
    ]);
    expect(renderResult.result.current.runs[0]?.modelRegistered).toBe(false);
    expect(renderResult.result.current.runs[1]?.metrics).toEqual([]);
    expect(renderResult.result.current.runs[1]?.modelRegistered).toBe(false);

    renderResult.result.current.refreshRunArtifacts();
    expect(refresh).toHaveBeenCalledTimes(1);
  });
});
