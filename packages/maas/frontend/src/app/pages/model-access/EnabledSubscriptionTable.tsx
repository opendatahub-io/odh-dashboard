import * as React from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Label, Pagination } from '@patternfly/react-core';
import {
  ActionsColumn,
  ExpandableRowContent,
  Table,
  Tbody,
  Td,
  Th,
  Thead,
  Tr,
} from '@patternfly/react-table';
import CompoundExpandCountCell from '~/app/shared/CompoundExpandCountCell';
import ExpandedGroupsPanel from '~/app/shared/ExpandedGroupsPanel';
import ExpandedModelsPanel from '~/app/shared/ExpandedModelsPanel';
import {
  compareNames,
  enabledGroupCount,
  enabledModelCount,
  enabledName,
  enabledStatus,
  type EnabledRow,
  type SortDirection,
} from './ModelAccessTemplatesUtils';
import { getModelAccessSubscriptionViewUrl } from './utils';

const EnabledSubscriptionTable: React.FC<{ rows: EnabledRow[] }> = ({ rows }) => {
  const navigate = useNavigate();
  const [page, setPage] = React.useState(1);
  const [perPage, setPerPage] = React.useState(10);
  const [expanded, setExpanded] = React.useState<{
    key: string;
    panel: 'groups' | 'models';
  } | null>(null);
  const [sort, setSort] = React.useState<{
    field: 'subscription' | 'status' | 'groups' | 'models';
    direction: SortDirection;
  }>({ field: 'subscription', direction: 'asc' });
  const sortedRows = rows.toSorted((left, right) => {
    const result =
      sort.field === 'subscription'
        ? compareNames(enabledName(left), enabledName(right))
        : sort.field === 'status'
          ? compareNames(enabledStatus(left), enabledStatus(right))
          : sort.field === 'groups'
            ? enabledGroupCount(left) - enabledGroupCount(right)
            : enabledModelCount(left) - enabledModelCount(right);
    const withTieBreak = result || compareNames(enabledName(left), enabledName(right));
    return sort.direction === 'asc' ? withTieBreak : -withTieBreak;
  });
  const safePage = Math.min(page, Math.max(1, Math.ceil(rows.length / perPage)));
  const pageRows = sortedRows.slice((safePage - 1) * perPage, safePage * perPage);
  return (
    <>
      <Table aria-label="Enabled subscriptions" data-testid="enabled-subscriptions-table">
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
            <Th
              sort={{
                sortBy: {
                  index: sort.field === 'status' ? 1 : undefined,
                  direction: sort.field === 'status' ? sort.direction : undefined,
                },
                onSort: (_event, _index, direction) => {
                  setSort({ field: 'status', direction });
                  setPage(1);
                },
                columnIndex: 1,
              }}
            >
              Status
            </Th>
            <Th
              sort={{
                sortBy: {
                  index: sort.field === 'groups' ? 2 : undefined,
                  direction: sort.field === 'groups' ? sort.direction : undefined,
                },
                onSort: (_event, _index, direction) => {
                  setSort({ field: 'groups', direction });
                  setPage(1);
                },
                columnIndex: 2,
              }}
            >
              Groups
            </Th>
            <Th
              sort={{
                sortBy: {
                  index: sort.field === 'models' ? 3 : undefined,
                  direction: sort.field === 'models' ? sort.direction : undefined,
                },
                onSort: (_event, _index, direction) => {
                  setSort({ field: 'models', direction });
                  setPage(1);
                },
                columnIndex: 3,
              }}
            >
              Models
            </Th>
            <Th screenReaderText="Actions" />
          </Tr>
        </Thead>
        {pageRows.map(({ key, template, subscription }, rowIndex) => {
          const displayName = template?.displayName || subscription?.displayName || key;
          const name = subscription?.name || template?.subscriptionName;
          const groups = template
            ? template.groups
            : (subscription?.owner.groups.map((group) => group.name) ?? []);
          const models =
            subscription?.modelRefs ??
            template?.models.map((model) => ({
              ...model,
              tokenRateLimits: model.tokenRateLimits ?? [],
            })) ??
            [];
          const expandedPanel = expanded?.key === key ? expanded.panel : null;
          const togglePanel = (panel: 'groups' | 'models') =>
            setExpanded((current) =>
              current?.key === key && current.panel === panel ? null : { key, panel },
            );
          const statusColor =
            template?.status === 'Enabled'
              ? 'green'
              : template?.status === 'Failed'
                ? 'red'
                : 'blue';
          return (
            <Tbody key={key} isExpanded={expandedPanel !== null}>
              <Tr isControlRow data-testid="enabled-subscription-row">
                <Td dataLabel="Subscription">
                  {name ? (
                    <Link to={getModelAccessSubscriptionViewUrl(name)}>{displayName}</Link>
                  ) : (
                    <strong>{displayName}</strong>
                  )}
                  {name && <div>{name}</div>}
                  {(template?.description || subscription?.description) && (
                    <small>{template?.description || subscription?.description}</small>
                  )}
                  {!template && <div>Contact your administrator to change this subscription.</div>}
                </Td>
                <Td dataLabel="Status">
                  {template && (
                    <>
                      <Label color={statusColor}>
                        {template.status === 'Enabled' ? 'Ready' : template.status}
                      </Label>
                      {template.statusReason && <div>{template.statusReason}</div>}
                    </>
                  )}
                </Td>
                <Td
                  dataLabel="Groups"
                  compoundExpand={{
                    isExpanded: expandedPanel === 'groups',
                    onToggle: () => togglePanel('groups'),
                    expandId: `enabled-${key}-groups`,
                    rowIndex,
                    columnIndex: 2,
                  }}
                >
                  <CompoundExpandCountCell count={groups.length} />
                </Td>
                <Td
                  dataLabel="Models"
                  compoundExpand={{
                    isExpanded: expandedPanel === 'models',
                    onToggle: () => togglePanel('models'),
                    expandId: `enabled-${key}-models`,
                    rowIndex,
                    columnIndex: 3,
                  }}
                >
                  <CompoundExpandCountCell count={models.length} />
                </Td>
                <Td isActionCell>
                  <ActionsColumn
                    data-testid="model-access-subscription-actions"
                    items={[
                      {
                        title: 'View details',
                        isDisabled: !name,
                        onClick: () => name && navigate(getModelAccessSubscriptionViewUrl(name)),
                      },
                      {
                        title: 'Manage groups',
                        isDisabled: true,
                      },
                      {
                        title: 'Disable',
                        isDisabled: true,
                      },
                    ]}
                  />
                </Td>
              </Tr>
              <Tr isExpanded={expandedPanel === 'groups'}>
                <Td colSpan={5}>
                  <ExpandableRowContent>
                    <ExpandedGroupsPanel groups={groups.map((group) => ({ name: group }))} />
                  </ExpandableRowContent>
                </Td>
              </Tr>
              <Tr isExpanded={expandedPanel === 'models'}>
                <Td colSpan={5}>
                  <ExpandableRowContent>
                    <ExpandedModelsPanel
                      models={models}
                      testIdResource="model-access"
                      showDescription
                    />
                  </ExpandableRowContent>
                </Td>
              </Tr>
            </Tbody>
          );
        })}
      </Table>
      <Pagination
        itemCount={rows.length}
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

export default EnabledSubscriptionTable;
