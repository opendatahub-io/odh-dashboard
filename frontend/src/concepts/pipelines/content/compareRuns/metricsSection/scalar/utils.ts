import { SortableData } from '@odh-dashboard/ui-core';
import { scalarMetricRows } from '#~/concepts/pipelines/content/pipelinesDetails/pipelineRun/artifacts/metricArtifacts';
import { CompareRunArtifacts } from '#~/concepts/pipelines/content/compareRuns/metricsSection/types';
import { getCompareArtifactLabel } from '#~/concepts/pipelines/content/compareRuns/metricsSection/utils';
import { ScalarTableProps, XParentLabel, ScalarRowData, ScalarTableData } from './types';

export const generateTableStructure = (runs: CompareRunArtifacts[]): ScalarTableProps => {
  const subColumnLabels: string[] = [];
  const columnLabels: XParentLabel[] = [];
  const dataMap: { [key: string]: ScalarRowData } = {};

  runs.forEach((runArtifacts) => {
    const runName = runArtifacts.run.display_name || '-';
    const startArtifactIndex = subColumnLabels.length;

    runArtifacts.artifacts.forEach((compareArtifact) => {
      subColumnLabels.push(getCompareArtifactLabel(compareArtifact));
      const columnIndex = subColumnLabels.length - 1;

      scalarMetricRows(compareArtifact.artifact).forEach((metric) => {
        if (!(metric.name in dataMap)) {
          dataMap[metric.name] = { row: Array(subColumnLabels.length).fill(''), dataCount: 0 };
        }
        dataMap[metric.name].row[columnIndex] = metric.value;
        dataMap[metric.name].dataCount++;
      });
    });

    columnLabels.push({ label: runName, colSpan: subColumnLabels.length - startArtifactIndex });
  });

  const columns: SortableData<ScalarTableData>[] = [
    {
      label: 'Run name',
      field: 'run-name',
      isStickyColumn: true,
      hasRightBorder: true,
      sortable: false,
    },
    ...columnLabels.map(
      (parent, index): SortableData<ScalarTableData> => ({
        label: parent.label,
        field: parent.label,
        colSpan: parent.colSpan,
        sortable: false,
        modifier: 'nowrap',
        hasRightBorder: index !== columnLabels.length - 1,
      }),
    ),
  ];

  const subColumns: SortableData<ScalarTableData>[] = [
    {
      label: 'Task > Artifact',
      field: 'task-artifact',
      isStickyColumn: true,
      hasRightBorder: true,
      sortable: false,
    },
    ...subColumnLabels.map(
      (label, index): SortableData<ScalarTableData> => ({
        label,
        field: label,
        sortable: false,
        modifier: 'nowrap',
        hasRightBorder: index !== subColumnLabels.length - 1,
      }),
    ),
  ];

  const sortedDataList = Object.entries(dataMap).toSorted(
    (a, b) => b[1].dataCount - a[1].dataCount,
  );

  return {
    columns,
    subColumns,
    data: sortedDataList.map(([key]) => ({ key, values: dataMap[key].row })),
  };
};
