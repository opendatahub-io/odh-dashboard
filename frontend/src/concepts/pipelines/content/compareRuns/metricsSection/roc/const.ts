import { SortableData, checkboxTableColumn } from '@odh-dashboard/ui-core';
import { getCompareArtifactLabel } from '#~/concepts/pipelines/content/compareRuns/metricsSection/utils';
import { RocArtifactConfig } from './types';

export const rocCurveColumns: SortableData<RocArtifactConfig>[] = [
  checkboxTableColumn(),
  {
    label: 'Task > Artifact',
    field: 'task-artifact',
    sortable: (a, b) =>
      getCompareArtifactLabel(a.artifact).localeCompare(getCompareArtifactLabel(b.artifact)),
  },
  {
    label: 'Run name',
    field: 'run-name',
    sortable: false,
  },
  {
    label: 'Curve legend',
    field: 'curve-legend',
    sortable: false,
  },
];
