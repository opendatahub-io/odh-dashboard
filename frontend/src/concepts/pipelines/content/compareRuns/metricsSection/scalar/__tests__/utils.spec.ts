/* eslint-disable camelcase -- KFP v2beta1 field names */
import { PipelineArtifactTypeKF, PipelineRunKF } from '#~/concepts/pipelines/kfTypes';
import { CompareArtifact } from '#~/concepts/pipelines/content/compareRuns/metricsSection/types';
import { generateTableStructure } from '#~/concepts/pipelines/content/compareRuns/metricsSection/scalar/utils';

const run = { run_id: 'run-a', display_name: 'Run A' } as PipelineRunKF;

const compareArtifact = (key: string, name: string, value: number): CompareArtifact => ({
  id: key,
  run,
  taskName: 'record',
  artifactKey: key,
  artifact: {
    artifact_id: key,
    name,
    type: PipelineArtifactTypeKF.METRIC,
    metadata: { [name]: value },
  },
});

describe('generateTableStructure', () => {
  it('should pad missing scalar cells across artifact columns', () => {
    const structure = generateTableStructure([
      {
        run,
        artifacts: [
          compareArtifact('a', 'accuracy', 0.9),
          compareArtifact('b', 'loss', 0.1),
          compareArtifact('c', 'accuracy', 0.8),
        ],
      },
    ]);

    expect(structure.data.map((row) => [row.key, row.values])).toEqual([
      ['accuracy', ['0.9', '', '0.8']],
      ['loss', ['', '0.1', '']],
    ]);
  });

  it('should keep a metric whose name is an object property', () => {
    const structure = generateTableStructure([
      { run, artifacts: [compareArtifact('ctor', 'constructor', 1)] },
    ]);

    expect(structure.data).toEqual([{ key: 'constructor', values: ['1'] }]);
  });
});
