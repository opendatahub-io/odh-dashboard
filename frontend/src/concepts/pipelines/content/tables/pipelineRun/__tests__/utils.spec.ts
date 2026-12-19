/* eslint-disable camelcase */
import { buildMockRunKF } from '#~/__mocks__/mockRunKF';
import { buildMockRecurringRunKF } from '#~/__mocks__/mockRecurringRunKF';
import {
  PipelineArtifactTypeKF,
  PipelineTaskKF,
  PluginStateKF,
} from '#~/concepts/pipelines/kfTypes';
import {
  extractMlflowNestedRuns,
  filterByMlflowExperiment,
  getMlflowExperimentId,
  getMlflowExperimentNameFromRun,
  getMlflowPluginOutput,
  getMlflowRunId,
  isPipelineRunRegistered,
} from '#~/concepts/pipelines/content/tables/pipelineRun/utils';

describe('getMlflowExperimentNameFromRun', () => {
  it('should return the experiment name from plugins_output when available', () => {
    const run = buildMockRunKF({
      plugins_output: {
        mlflow: {
          entries: { experiment_name: { value: 'Output Experiment' } },
          state: PluginStateKF.PLUGIN_SUCCEEDED,
        },
      },
    });
    expect(getMlflowExperimentNameFromRun(run)).toBe('Output Experiment');
  });

  it('should prefer plugins_output over plugins_input', () => {
    const run = buildMockRunKF({
      plugins_input: { mlflow: { experiment_name: 'Input Experiment' } },
      plugins_output: {
        mlflow: {
          entries: { experiment_name: { value: 'Output Experiment' } },
          state: PluginStateKF.PLUGIN_SUCCEEDED,
        },
      },
    });
    expect(getMlflowExperimentNameFromRun(run)).toBe('Output Experiment');
  });

  it('should fall back to plugins_input when plugins_output has no experiment name', () => {
    const run = buildMockRunKF({
      plugins_input: { mlflow: { experiment_name: 'Input Experiment' } },
      plugins_output: {
        mlflow: {
          entries: {},
          state: PluginStateKF.PLUGIN_SUCCEEDED,
        },
      },
    });
    expect(getMlflowExperimentNameFromRun(run)).toBe('Input Experiment');
  });

  it('should return the experiment name from plugins_input for a pipeline run', () => {
    const run = buildMockRunKF({
      plugins_input: { mlflow: { experiment_name: 'Input Experiment' } },
    });
    expect(getMlflowExperimentNameFromRun(run)).toBe('Input Experiment');
  });

  it('should return the experiment name from plugins_input for a recurring run', () => {
    const recurringRun = buildMockRecurringRunKF({
      plugins_input: { mlflow: { experiment_name: 'Recurring Experiment' } },
    });
    expect(getMlflowExperimentNameFromRun(recurringRun)).toBe('Recurring Experiment');
  });

  it('should return undefined when no mlflow data is present', () => {
    const run = buildMockRunKF({});
    expect(getMlflowExperimentNameFromRun(run)).toBeUndefined();
  });

  it('should return undefined when plugins_input has no mlflow key', () => {
    const run = buildMockRunKF({ plugins_input: {} });
    expect(getMlflowExperimentNameFromRun(run)).toBeUndefined();
  });

  it('should return undefined for a recurring run with no mlflow data', () => {
    const recurringRun = buildMockRecurringRunKF({});
    expect(getMlflowExperimentNameFromRun(recurringRun)).toBeUndefined();
  });

  it('should trim whitespace from the experiment name', () => {
    const run = buildMockRunKF({
      plugins_input: { mlflow: { experiment_name: '  Padded Name  ' } },
    });
    expect(getMlflowExperimentNameFromRun(run)).toBe('Padded Name');
  });

  it('should return undefined when the experiment name is only whitespace', () => {
    const run = buildMockRunKF({
      plugins_input: { mlflow: { experiment_name: '   ' } },
    });
    expect(getMlflowExperimentNameFromRun(run)).toBeUndefined();
  });

  it('should return undefined when the experiment name is an empty string', () => {
    const run = buildMockRunKF({
      plugins_input: { mlflow: { experiment_name: '' } },
    });
    expect(getMlflowExperimentNameFromRun(run)).toBeUndefined();
  });

  it('should return experiment name when plugins_output uses uppercase MLflow key', () => {
    const run = buildMockRunKF({
      plugins_output: {
        MLflow: {
          entries: { experiment_name: { value: 'KFP-Default' } },
          state: PluginStateKF.PLUGIN_SUCCEEDED,
        },
      },
    });
    expect(getMlflowExperimentNameFromRun(run)).toBe('KFP-Default');
  });

  it('ignores plugins_output experiment_name when plugin state is FAILED', () => {
    const run = buildMockRunKF({
      plugins_input: { mlflow: { experiment_name: 'Input Experiment' } },
      plugins_output: {
        mlflow: {
          entries: { experiment_name: { value: 'Failed Output Experiment' } },
          state: PluginStateKF.PLUGIN_FAILED,
        },
      },
    });
    expect(getMlflowExperimentNameFromRun(run)).toBe('Input Experiment');
  });
});

describe('getMlflowPluginOutput', () => {
  it('should return output when key is lowercase mlflow', () => {
    const run = buildMockRunKF({
      plugins_output: {
        mlflow: {
          entries: { experiment_name: { value: 'test' } },
          state: PluginStateKF.PLUGIN_SUCCEEDED,
        },
      },
    });
    expect(getMlflowPluginOutput(run)?.entries.experiment_name?.value).toBe('test');
  });

  it('should return output when key is uppercase MLflow (KFP API casing)', () => {
    const run = buildMockRunKF({
      plugins_output: {
        MLflow: {
          entries: { experiment_name: { value: 'test' } },
          state: PluginStateKF.PLUGIN_SUCCEEDED,
        },
      },
    });
    expect(getMlflowPluginOutput(run)?.entries.experiment_name?.value).toBe('test');
  });

  it('should prefer lowercase mlflow over uppercase MLflow', () => {
    const run = buildMockRunKF({
      plugins_output: {
        mlflow: {
          entries: { experiment_name: { value: 'lowercase' } },
          state: PluginStateKF.PLUGIN_SUCCEEDED,
        },
        MLflow: {
          entries: { experiment_name: { value: 'uppercase' } },
          state: PluginStateKF.PLUGIN_SUCCEEDED,
        },
      },
    });
    expect(getMlflowPluginOutput(run)?.entries.experiment_name?.value).toBe('lowercase');
  });

  it('should return undefined for recurring runs', () => {
    const run = buildMockRecurringRunKF({
      plugins_input: { mlflow: { experiment_name: 'test' } },
    });
    expect(getMlflowPluginOutput(run)).toBeUndefined();
  });

  it('should return undefined when no plugins_output', () => {
    const run = buildMockRunKF({});
    expect(getMlflowPluginOutput(run)).toBeUndefined();
  });
});

describe('filterByMlflowExperiment', () => {
  const runs = [
    buildMockRunKF({
      display_name: 'Run A',
      run_id: 'a',
      plugins_input: { mlflow: { experiment_name: 'training-exp' } },
    }),
    buildMockRunKF({
      display_name: 'Run B',
      run_id: 'b',
      plugins_input: { mlflow: { experiment_name: 'eval-exp' } },
    }),
    buildMockRunKF({ display_name: 'Run C', run_id: 'c' }),
  ];

  it('should return all runs when the filter is undefined', () => {
    expect(filterByMlflowExperiment(runs, undefined)).toEqual(runs);
  });

  it('should return all runs when the filter is an empty string', () => {
    expect(filterByMlflowExperiment(runs, '')).toEqual(runs);
  });

  it('should filter runs by exact mlflow experiment name', () => {
    const result = filterByMlflowExperiment(runs, 'training-exp');
    expect(result).toHaveLength(1);
    expect(result[0].run_id).toBe('a');
  });

  it('should not match partial experiment names', () => {
    const result = filterByMlflowExperiment(runs, 'training');
    expect(result).toHaveLength(0);
  });

  it('should match case-insensitively', () => {
    const result = filterByMlflowExperiment(runs, 'EVAL-EXP');
    expect(result).toHaveLength(1);
    expect(result[0].run_id).toBe('b');
  });

  it('should exclude runs with no mlflow experiment name', () => {
    const result = filterByMlflowExperiment(runs, 'training-exp');
    expect(result).toHaveLength(1);
    expect(result.map((r) => r.run_id)).toEqual(['a']);
  });

  it('should return an empty array when no runs match', () => {
    expect(filterByMlflowExperiment(runs, 'nonexistent')).toEqual([]);
  });

  it('should work with recurring runs', () => {
    const recurringRuns = [
      buildMockRecurringRunKF({
        display_name: 'Schedule A',
        recurring_run_id: 'sa',
        plugins_input: { mlflow: { experiment_name: 'scheduled-exp' } },
      }),
      buildMockRecurringRunKF({ display_name: 'Schedule B', recurring_run_id: 'sb' }),
    ];
    const result = filterByMlflowExperiment(recurringRuns, 'scheduled-exp');
    expect(result).toHaveLength(1);
    expect(result[0].recurring_run_id).toBe('sa');
  });
});

describe('getMlflowExperimentId', () => {
  it('returns experiment_id from plugins_output', () => {
    const run = buildMockRunKF({
      plugins_output: {
        mlflow: {
          entries: { experiment_id: { value: '42' } },
          state: PluginStateKF.PLUGIN_SUCCEEDED,
        },
      },
    });
    expect(getMlflowExperimentId(run)).toBe('42');
  });

  it('falls back to plugins_input when plugins_output is absent', () => {
    const run = buildMockRunKF({
      plugins_input: { mlflow: { experiment_id: 'input-exp' } },
    });
    expect(getMlflowExperimentId(run)).toBe('input-exp');
  });

  it('prefers plugins_output over plugins_input', () => {
    const run = buildMockRunKF({
      plugins_output: {
        mlflow: {
          entries: { experiment_id: { value: 'output-exp' } },
          state: PluginStateKF.PLUGIN_SUCCEEDED,
        },
      },
      plugins_input: { mlflow: { experiment_id: 'input-exp' } },
    });
    expect(getMlflowExperimentId(run)).toBe('output-exp');
  });

  it('returns undefined when neither source has data', () => {
    const run = buildMockRunKF({});
    expect(getMlflowExperimentId(run)).toBeUndefined();
  });

  it('converts numeric values to string', () => {
    const run = buildMockRunKF({
      plugins_output: {
        mlflow: {
          entries: { experiment_id: { value: 7 } },
          state: PluginStateKF.PLUGIN_SUCCEEDED,
        },
      },
    });
    expect(getMlflowExperimentId(run)).toBe('7');
  });

  it('ignores plugins_output experiment_id when plugin state is FAILED', () => {
    const run = buildMockRunKF({
      plugins_output: {
        mlflow: {
          entries: { experiment_id: { value: 'failed-exp' } },
          state: PluginStateKF.PLUGIN_FAILED,
        },
      },
    });
    expect(getMlflowExperimentId(run)).toBeUndefined();
  });

  it('falls back to plugins_input experiment_id when plugin state is FAILED', () => {
    const run = buildMockRunKF({
      plugins_output: {
        mlflow: {
          entries: { experiment_id: { value: 'failed-exp' } },
          state: PluginStateKF.PLUGIN_FAILED,
        },
      },
      plugins_input: { mlflow: { experiment_id: 'input-exp' } },
    });
    expect(getMlflowExperimentId(run)).toBe('input-exp');
  });

  it('returns experiment_id when plugins_output uses uppercase MLflow key', () => {
    const run = buildMockRunKF({
      plugins_output: {
        MLflow: {
          entries: { experiment_id: { value: '99' } },
          state: PluginStateKF.PLUGIN_SUCCEEDED,
        },
      },
    });
    expect(getMlflowExperimentId(run)).toBe('99');
  });
});

describe('getMlflowRunId', () => {
  it('returns root_run_id from plugins_output', () => {
    const run = buildMockRunKF({
      plugins_output: {
        mlflow: {
          entries: { root_run_id: { value: 'abc-123' } },
          state: PluginStateKF.PLUGIN_SUCCEEDED,
        },
      },
    });
    expect(getMlflowRunId(run)).toBe('abc-123');
  });

  it('returns undefined when plugins_output has no root_run_id', () => {
    const run = buildMockRunKF({
      plugins_output: {
        mlflow: {
          entries: { experiment_id: { value: '42' } },
          state: PluginStateKF.PLUGIN_SUCCEEDED,
        },
      },
    });
    expect(getMlflowRunId(run)).toBeUndefined();
  });

  it('returns undefined when plugins_output is absent', () => {
    const run = buildMockRunKF({});
    expect(getMlflowRunId(run)).toBeUndefined();
  });

  it('does not fall back to plugins_input', () => {
    const run = buildMockRunKF({
      plugins_input: { mlflow: { root_run_id: 'input-run-id' } },
    });
    expect(getMlflowRunId(run)).toBeUndefined();
  });

  it('returns undefined when plugin state is FAILED even if root_run_id is present', () => {
    const run = buildMockRunKF({
      plugins_output: {
        mlflow: {
          entries: { root_run_id: { value: 'partial-id' } },
          state: PluginStateKF.PLUGIN_FAILED,
        },
      },
    });
    expect(getMlflowRunId(run)).toBeUndefined();
  });

  it('returns undefined when plugin state is RUNNING even if root_run_id is present', () => {
    const run = buildMockRunKF({
      plugins_output: {
        mlflow: {
          entries: { root_run_id: { value: 'running-id' } },
          state: PluginStateKF.PLUGIN_RUNNING,
        },
      },
    });
    expect(getMlflowRunId(run)).toBeUndefined();
  });

  it('returns root_run_id when plugins_output uses uppercase MLflow key', () => {
    const run = buildMockRunKF({
      plugins_output: {
        MLflow: {
          entries: { root_run_id: { value: 'uppercase-id' } },
          state: PluginStateKF.PLUGIN_SUCCEEDED,
        },
      },
    });
    expect(getMlflowRunId(run)).toBe('uppercase-id');
  });
});

const taskWithMlflowId = (name: string, mlflowRunId?: unknown): PipelineTaskKF => ({
  task_id: name || 'unnamed',
  run_id: 'run-1',
  name,
  status_metadata:
    mlflowRunId === undefined
      ? undefined
      : { custom_properties: { 'plugins.mlflow.run_id': mlflowRunId } },
});

describe('extractMlflowNestedRuns', () => {
  it('should extract nested runs from task custom properties', () => {
    const result = extractMlflowNestedRuns([
      taskWithMlflowId('train-step', 'nested-1'),
      taskWithMlflowId('eval-step', 'nested-2'),
    ]);
    expect(result).toEqual([
      { taskName: 'train-step', mlflowRunId: 'nested-1' },
      { taskName: 'eval-step', mlflowRunId: 'nested-2' },
    ]);
  });

  it('should exclude the root run ID', () => {
    const result = extractMlflowNestedRuns(
      [taskWithMlflowId('root-step', 'root-id'), taskWithMlflowId('train-step', 'nested-1')],
      'root-id',
    );
    expect(result).toEqual([{ taskName: 'train-step', mlflowRunId: 'nested-1' }]);
  });

  it('should skip tasks without a string mlflow run ID', () => {
    const result = extractMlflowNestedRuns([
      taskWithMlflowId('no-mlflow-step'),
      taskWithMlflowId('numeric-id', 12),
      taskWithMlflowId('train-step', 'nested-1'),
    ]);
    expect(result).toEqual([{ taskName: 'train-step', mlflowRunId: 'nested-1' }]);
  });

  it('should skip a task with no name', () => {
    expect(extractMlflowNestedRuns([taskWithMlflowId('', 'orphan-id')])).toEqual([]);
  });

  it('should return empty array for an empty task list', () => {
    expect(extractMlflowNestedRuns([])).toEqual([]);
  });

  it('should return empty array when every task matches the root run ID', () => {
    expect(extractMlflowNestedRuns([taskWithMlflowId('root-step', 'root-id')], 'root-id')).toEqual(
      [],
    );
  });

  it('should include all nested runs when no root run ID is provided', () => {
    expect(
      extractMlflowNestedRuns([
        taskWithMlflowId('step-1', 'run-1'),
        taskWithMlflowId('step-2', 'run-2'),
        taskWithMlflowId('step-3', 'run-3'),
      ]),
    ).toHaveLength(3);
  });
});

describe('isPipelineRunRegistered', () => {
  it('should be true when artifact metadata names a registered model', () => {
    expect(
      isPipelineRunRegistered([
        {
          artifact_id: 'model-1',
          name: 'model',
          type: PipelineArtifactTypeKF.MODEL,
          metadata: { registeredModelName: 'model-1' },
        },
      ]),
    ).toBe(true);
  });

  it('should be false when no artifact is registered', () => {
    expect(
      isPipelineRunRegistered([
        {
          artifact_id: 'metrics-1',
          name: 'metrics',
          type: PipelineArtifactTypeKF.METRIC,
          metadata: { accuracy: 0.91 },
        },
      ]),
    ).toBe(false);
  });
});
