import * as React from 'react';
import { TextInput, ToolbarItem } from '@patternfly/react-core';
import { DashboardEmptyTableView, Table } from '@odh-dashboard/ui-core';
import { useCheckboxTableBase } from '#~/components/table';
import { getCompareArtifactId } from '#~/concepts/pipelines/content/compareRuns/metricsSection/utils';
import RocCurveTableRow from './RocCurveTableRow';
import { rocCurveColumns } from './const';
import { RocArtifactConfig } from './types';

type RocCurveTableBaseProps = ReturnType<typeof useCheckboxTableBase<RocArtifactConfig>> & {
  fullArtifactPaths: RocArtifactConfig[];
  setSearch: (search: string) => void;
  isSelected: (id: RocArtifactConfig) => boolean;
  toggleSelection: (id: RocArtifactConfig) => void;
};

const RocCurveTable: React.FC<RocCurveTableBaseProps> = ({
  fullArtifactPaths,
  setSearch,
  isSelected,
  toggleSelection,
  ...checkboxTableProps
}) => (
  <Table
    {...checkboxTableProps.tableProps}
    data={fullArtifactPaths}
    columns={rocCurveColumns}
    enablePagination="compact"
    emptyTableView={<DashboardEmptyTableView onClearFilters={() => setSearch('')} />}
    toolbarContent={
      <ToolbarItem>
        <TextInput
          data-testid="roc-curve-search"
          aria-label="Search artifact"
          placeholder="Search artifact"
          onChange={(_event, value) => setSearch(value)}
        />
      </ToolbarItem>
    }
    rowRenderer={(fullArtifactPathAndConfig) => (
      <RocCurveTableRow
        key={getCompareArtifactId(fullArtifactPathAndConfig.artifact)}
        isChecked={isSelected(fullArtifactPathAndConfig)}
        onToggleCheck={() => toggleSelection(fullArtifactPathAndConfig)}
        fullArtifactPathAndConfig={fullArtifactPathAndConfig}
      />
    )}
    data-testid="roc-curve-filter-table"
    variant="compact"
  />
);
export default RocCurveTable;
