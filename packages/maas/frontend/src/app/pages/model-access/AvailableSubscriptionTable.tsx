import * as React from 'react';
import { Button, Pagination } from '@patternfly/react-core';
import { ExpandableRowContent, Table, Tbody, Td, Th, Thead, Tr } from '@patternfly/react-table';
import type { OrganizationServiceTemplate } from '~/app/types/organization-service-templates';
import CompoundExpandCountCell from '~/app/shared/CompoundExpandCountCell';
import ExpandedModelsPanel from '~/app/shared/ExpandedModelsPanel';
import { compareNames, type SortDirection } from './ModelAccessTemplatesUtils';

const TemplateName: React.FC<{ template: OrganizationServiceTemplate }> = ({ template }) => (
  <>
    <strong>{template.displayName}</strong>
    <div>{template.id}</div>
    {template.description && <small>{template.description}</small>}
  </>
);

const AvailableSubscriptionTable: React.FC<{
  templates: OrganizationServiceTemplate[];
}> = ({ templates }) => {
  const [page, setPage] = React.useState(1);
  const [perPage, setPerPage] = React.useState(10);
  const [expandedModel, setExpandedModel] = React.useState<string | null>(null);
  const [sort, setSort] = React.useState<{
    field: 'subscription' | 'models';
    direction: SortDirection;
  }>({ field: 'subscription', direction: 'asc' });
  const sortedTemplates = templates.toSorted((left, right) => {
    const result =
      sort.field === 'subscription'
        ? compareNames(left.displayName, right.displayName)
        : left.models.length - right.models.length;
    const withTieBreak = result || compareNames(left.displayName, right.displayName);
    return sort.direction === 'asc' ? withTieBreak : -withTieBreak;
  });
  const safePage = Math.min(page, Math.max(1, Math.ceil(templates.length / perPage)));
  const pageTemplates = sortedTemplates.slice((safePage - 1) * perPage, safePage * perPage);

  return (
    <>
      <Table aria-label="Available subscriptions" data-testid="available-subscriptions-table">
        <Thead>
          <Tr>
            <Th
              sort={{
                sortBy: {
                  index: sort.field === 'subscription' ? 0 : undefined,
                  direction: sort.field === 'subscription' ? sort.direction : undefined,
                },
                onSort: (_event, _index, direction) => {
                  setSort({ field: 'subscription', direction });
                  setPage(1);
                },
                columnIndex: 0,
              }}
            >
              Subscription
            </Th>
            <Th>Groups</Th>
            <Th
              sort={{
                sortBy: {
                  index: sort.field === 'models' ? 2 : undefined,
                  direction: sort.field === 'models' ? sort.direction : undefined,
                },
                onSort: (_event, _index, direction) => {
                  setSort({ field: 'models', direction });
                  setPage(1);
                },
                columnIndex: 2,
              }}
            >
              Models
            </Th>
            <Th screenReaderText="Actions" />
          </Tr>
        </Thead>
        {pageTemplates.map((template, rowIndex) => (
          <Tbody key={template.id} isExpanded={expandedModel === template.id}>
            <Tr isControlRow data-testid="available-template-row">
              <Td dataLabel="Subscription">
                <TemplateName template={template} />
                {template.hasOtherSubscription && (
                  <div>This organization already has a subscription for this model.</div>
                )}
              </Td>
              <Td dataLabel="Groups">0</Td>
              <Td
                dataLabel="Models"
                compoundExpand={{
                  isExpanded: expandedModel === template.id,
                  onToggle: () =>
                    setExpandedModel((current) => (current === template.id ? null : template.id)),
                  expandId: `available-${template.id}-models`,
                  rowIndex,
                  columnIndex: 2,
                }}
              >
                <CompoundExpandCountCell count={template.models.length} />
              </Td>
              <Td isActionCell>
                <Button variant="link" isInline data-testid={`enable-template-${template.id}`}>
                  Enable
                </Button>
              </Td>
            </Tr>
            <Tr isExpanded={expandedModel === template.id}>
              <Td colSpan={4}>
                <ExpandableRowContent>
                  <ExpandedModelsPanel
                    models={template.models.map((model) => ({
                      ...model,
                      tokenRateLimits: model.tokenRateLimits ?? [],
                    }))}
                    testIdResource="available-template"
                    showDescription
                  />
                </ExpandableRowContent>
              </Td>
            </Tr>
          </Tbody>
        ))}
      </Table>
      <Pagination
        itemCount={templates.length}
        perPage={perPage}
        page={safePage}
        onSetPage={(_event, newPage) => setPage(newPage)}
        onPerPageSelect={(_event, newPerPage, newPage) => {
          setPerPage(newPerPage);
          setPage(newPage);
        }}
        variant="bottom"
      />
    </>
  );
};

export default AvailableSubscriptionTable;
