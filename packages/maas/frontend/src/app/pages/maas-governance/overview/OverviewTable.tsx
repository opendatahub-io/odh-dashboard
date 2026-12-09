import * as React from 'react';
import { Pagination } from '@patternfly/react-core';
import { Table, Thead, Tr, Th, Tbody, Td } from '@patternfly/react-table';
import { useTableColumnSort, DashboardEmptyTableView } from '@odh-dashboard/ui-core';
import { useTrackEvent } from '@odh-dashboard/analytics/react';
import { ModelOverviewItem } from '~/app/types/subscriptions';
import {
  MaaSEvents,
  MaaSGovernanceOverviewRowExpandedProperties,
} from '~/app/types/event-tracking';
import { overviewColumns } from './utils';
import OverviewTableRow from './OverviewTableRow';

type OverviewTableProps = {
  data: ModelOverviewItem[];
  onClearFilters: () => void;
  /** Distinguishes "no models registered" from "filters matched nothing". */
  hasNoRegisteredModels?: boolean;
};

const OverviewTable: React.FC<OverviewTableProps> = ({
  data,
  onClearFilters,
  hasNoRegisteredModels = false,
}) => {
  const trackEvent = useTrackEvent();
  const [expandedModels, setExpandedModels] = React.useState<Set<string>>(new Set());
  const [page, setPage] = React.useState(1);
  const [pageSize, setPageSize] = React.useState(10);

  const sort = useTableColumnSort(overviewColumns, [], 0);
  const sorted = sort.transformData(data);
  const maxPage = Math.max(1, Math.ceil(data.length / pageSize));
  const safePage = Math.min(page, maxPage);
  const pageData = sorted.slice(pageSize * (safePage - 1), pageSize * safePage);
  const rowKey = (row: ModelOverviewItem) => `${row.namespace}/${row.id}`;

  const allExpanded = pageData.length > 0 && pageData.every((r) => expandedModels.has(rowKey(r)));

  const toggleAll = () =>
    setExpandedModels((prev) => {
      const keys = pageData.map((r) => rowKey(r));
      return keys.every((k) => prev.has(k))
        ? new Set([...prev].filter((k) => !keys.includes(k)))
        : new Set([...prev, ...keys]);
    });

  const toggleModel = (row: ModelOverviewItem) => {
    if (!expandedModels.has(rowKey(row))) {
      trackEvent(MaaSEvents.MAAS_GOVERNANCE_OVERVIEW_ROW_EXPANDED, {
        subscriptionCount: row.subscriptions.length,
        policyCount: row.authPolicies.length,
      } satisfies MaaSGovernanceOverviewRowExpandedProperties);
    }
    setExpandedModels((prev) => {
      const next = new Set(prev);
      if (next.has(rowKey(row))) {
        next.delete(rowKey(row));
      } else {
        next.add(rowKey(row));
      }
      return next;
    });
  };

  return (
    <>
      <Table data-testid="overview-table">
        <Thead>
          <Tr>
            <Th
              expand={{
                areAllExpanded: !allExpanded,
                onToggle: toggleAll,
                collapseAllAriaLabel: 'Collapse all models',
              }}
            />
            {overviewColumns.slice(1).map((col, i) =>
              col.label ? (
                <Th
                  key={col.field}
                  sort={col.sortable ? sort.getColumnSort(i + 1) : undefined}
                  width={col.width}
                >
                  {col.label}
                </Th>
              ) : (
                <Th key={col.field} />
              ),
            )}
          </Tr>
        </Thead>
        {pageData.length === 0 ? (
          <Tbody>
            <Tr>
              <Td colSpan={overviewColumns.length}>
                <DashboardEmptyTableView
                  onClearFilters={onClearFilters}
                  hasIcon={!hasNoRegisteredModels}
                  showClearFilters={!hasNoRegisteredModels}
                  titleText={hasNoRegisteredModels ? 'No registered MaaS models' : undefined}
                  bodyText={
                    hasNoRegisteredModels
                      ? 'Subscriptions or authorization policies exist, but there are no registered MaaS models to show in the overview.'
                      : undefined
                  }
                />
              </Td>
            </Tr>
          </Tbody>
        ) : (
          pageData.map((row, rowIndex) => (
            <OverviewTableRow
              key={rowKey(row)}
              row={row}
              rowIndex={rowIndex}
              isExpanded={expandedModels.has(rowKey(row))}
              onToggleExpand={() => toggleModel(row)}
            />
          ))
        )}
      </Table>
      {data.length > 0 && (
        <Pagination
          itemCount={data.length}
          perPage={pageSize}
          page={safePage}
          onSetPage={(_, p) => setPage(p)}
          onPerPageSelect={(_, size, p) => {
            setPageSize(size);
            setPage(p);
          }}
          variant="bottom"
        />
      )}
    </>
  );
};

export default OverviewTable;
