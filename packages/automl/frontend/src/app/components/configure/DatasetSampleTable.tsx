import React from 'react';
import { TableBase } from '@odh-dashboard/ui-core';
import { Td, Tr } from '@patternfly/react-table';
import { Alert, Button, Content, Stack, StackItem } from '@patternfly/react-core';
import type { DatasetSample } from '~/app/hooks/useS3GetFileSchemaQuery';
import './DatasetPreview.scss';

type DatasetSampleTableProps = {
  sample: DatasetSample;
  label: string;
  heading?: React.ReactNode;
  highlightedColumns?: Set<string>;
  compact?: boolean;
  showRowRange?: boolean;
  showParseWarnings?: boolean;
  initialPerPage?: number;
  onRetry?: () => void;
};

export default function DatasetSampleTable({
  sample,
  label,
  heading,
  highlightedColumns = new Set<string>(),
  compact = false,
  showRowRange = true,
  showParseWarnings = true,
  initialPerPage = 10,
  onRetry,
}: DatasetSampleTableProps): React.JSX.Element {
  const paginationId = React.useId();
  const [page, setPage] = React.useState(1);
  const [perPage, setPerPage] = React.useState(initialPerPage);
  const skippedRowsNotice = showParseWarnings && sample.parseWarnings > 0 && (
    <Alert isInline variant="warning" title="Some rows could not be sampled">
      Skipped {sample.parseWarnings} {sample.parseWarnings === 1 ? 'row' : 'rows'} because they
      could not be parsed. Review the source file before continuing.
    </Alert>
  );
  if (sample.sampleRows.length === 0) {
    return (
      <Stack hasGutter>
        {skippedRowsNotice && <StackItem>{skippedRowsNotice}</StackItem>}
        <StackItem>
          <Content component="p">File preview is unavailable.</Content>
        </StackItem>
        {onRetry && (
          <StackItem>
            <Button variant="link" isInline onClick={onRetry}>
              Try again
            </Button>
          </StackItem>
        )}
      </Stack>
    );
  }
  const currentPage = Math.min(page, Math.ceil(sample.sampleRows.length / perPage));
  const rowStart = compact ? 0 : (currentPage - 1) * perPage;
  const rows = sample.sampleRows.slice(rowStart, rowStart + (compact ? 3 : perPage));
  return (
    <div
      className="automl-dataset-preview"
      role="presentation"
      onKeyDownCapture={(event) => {
        if (event.key !== 'Escape') {
          return;
        }
        // PF pagination listens on window, after modal Escape handlers on body.
        // Reserve Escape for the menu; its window listener closes it and restores focus.
        const toggle = event.currentTarget.querySelector<HTMLButtonElement>(
          'button[aria-haspopup="listbox"][aria-expanded="true"]',
        );
        if (toggle) {
          event.preventDefault();
        }
      }}
    >
      {skippedRowsNotice}
      <TableBase
        aria-label={label}
        caption={
          !compact &&
          (heading || showRowRange) && (
            <>
              {heading}
              {showRowRange && (
                <Content component="small">
                  Previewing sampled rows {rowStart + 1}–{rowStart + rows.length} of{' '}
                  {sample.sampleRows.length}
                </Content>
              )}
            </>
          )
        }
        widgetId={paginationId}
        variant="compact"
        data={rows}
        columns={sample.columns.map((column, index) => ({
          label: column.name,
          field: String(index),
          sortable: false,
          className: highlightedColumns.has(column.name)
            ? 'pf-m-border-left automl-m-mismatch'
            : undefined,
        }))}
        enablePagination={!compact && sample.sampleRows.length > 0}
        showBottomPagination={false}
        itemCount={sample.sampleRows.length}
        page={currentPage}
        perPage={perPage}
        onSetPage={(_event, value) => setPage(value)}
        onPerPageSelect={(_event, value) => {
          setPerPage(value);
          setPage(1);
        }}
        emptyTableView={<Content>No sampled rows are available for this file.</Content>}
        rowRenderer={(row, rowIndex) => (
          <Tr key={rowIndex}>
            {sample.columns.map((column, index) => (
              <Td
                key={`${column.name}-${index}`}
                dataLabel={column.name}
                className={
                  highlightedColumns.has(column.name)
                    ? 'pf-m-border-left automl-m-mismatch'
                    : undefined
                }
              >
                {row[index] || '—'}
              </Td>
            ))}
          </Tr>
        )}
      />
    </div>
  );
}
