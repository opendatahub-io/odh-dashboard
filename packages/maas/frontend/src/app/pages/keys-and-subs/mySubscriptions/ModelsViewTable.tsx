import { Content, ContentVariants, Flex, FlexItem } from '@patternfly/react-core';
import { ExpandableRowContent, Table, Thead, Tbody, Tr, Th, Td } from '@patternfly/react-table';
import React from 'react';
import { Link } from 'react-router-dom';
import { useTrackEvent } from '@odh-dashboard/analytics/react';
import { URL_PREFIX } from '~/app/utilities/const';
import ApiKeyCountLabel from '~/app/components/ApiKeyCountLabel';
import {
  MaaSEvents,
  ModelInfoContext,
  MySubscriptionsGrouping,
  MySubscriptionsRowExpandedProperties,
  SubscriptionDetailNavLocation,
  SubscriptionDetailNavigatedProperties,
} from '~/app/types/event-tracking';
import { ModelGroupEntry } from './SubscriptionsViewTable';
import { ModelInfoPopover, formatTokenLimit } from './SubscriptionModelsTable';
import EmptySubscriptionsTabState from './EmptySubscriptionsTabState';

const ModelGroupRow: React.FC<{
  modelGroup: ModelGroupEntry;
  rowIndex: number;
}> = ({ modelGroup, rowIndex }) => {
  const [isExpanded, setIsExpanded] = React.useState(false);
  const trackEvent = useTrackEvent();

  return (
    <Tbody isExpanded={isExpanded} data-testid="model-group-row">
      <Tr>
        <Td
          data-testid="expand-model-group"
          expand={{
            rowIndex,
            isExpanded,
            onToggle: () => {
              setIsExpanded((prev) => {
                const next = !prev;
                trackEvent(MaaSEvents.MY_SUBSCRIPTIONS_ROW_EXPANDED, {
                  currentView: MySubscriptionsGrouping.MODEL,
                  nestedItemCount: modelGroup.subscriptions.length,
                  expanded: next,
                } satisfies MySubscriptionsRowExpandedProperties);
                return next;
              });
            },
          }}
        />
        <Td dataLabel="Model">
          <Flex gap={{ default: 'gapSm' }} alignItems={{ default: 'alignItemsCenter' }}>
            <FlexItem className="pf-v6-u-font-weight-bold">
              {modelGroup.displayName || modelGroup.name}
            </FlexItem>
            <FlexItem>
              <ModelInfoPopover
                displayName={modelGroup.displayName || modelGroup.name}
                modelId={modelGroup.name}
                description={modelGroup.description}
                context={ModelInfoContext.LIST_MODEL_VIEW}
              />
            </FlexItem>
          </Flex>
          {modelGroup.displayName && modelGroup.name !== modelGroup.displayName && (
            <Content component={ContentVariants.small}>{modelGroup.name}</Content>
          )}
        </Td>
      </Tr>
      <Tr isExpanded={isExpanded}>
        {/* Empty cell under the expand control plus noPadding align the nested table with the parent data columns. */}
        <Td />
        <Td noPadding>
          <ExpandableRowContent>
            <Table
              aria-label={`Subscriptions for ${modelGroup.displayName || modelGroup.name}`}
              variant="compact"
              borders={false}
              isNested
            >
              <Thead>
                <Tr resetOffset>
                  <Th width={40}>Subscription</Th>
                  <Th width={30}>API keys</Th>
                  <Th width={30}>Token rate limit</Th>
                </Tr>
              </Thead>
              <Tbody>
                {modelGroup.subscriptions.length === 0 ? (
                  <Tr resetOffset>
                    <Td colSpan={3}>No subscriptions for this model.</Td>
                  </Tr>
                ) : (
                  modelGroup.subscriptions.map((sub) => (
                    <Tr
                      key={sub.subscriptionIdHeader}
                      data-testid="model-subscription-row"
                      resetOffset
                    >
                      <Td dataLabel="Subscription">
                        <Link
                          className="pf-v6-u-font-weight-bold"
                          data-testid={`subscription-detail-link-${sub.subscriptionIdHeader}`}
                          to={`${URL_PREFIX}/keys-and-subs/subscriptions/${sub.subscriptionIdHeader}`}
                          onClick={() => {
                            trackEvent(MaaSEvents.MY_SUBSCRIPTIONS_DETAIL_NAVIGATED, {
                              currentView: MySubscriptionsGrouping.MODEL,
                              location: SubscriptionDetailNavLocation.EXPANDED_NESTED_ROW,
                            } satisfies SubscriptionDetailNavigatedProperties);
                          }}
                        >
                          {sub.displayName || sub.subscriptionIdHeader}
                        </Link>
                      </Td>
                      <Td dataLabel="API keys">
                        <ApiKeyCountLabel keyCount={sub.keyCount ?? 0} />
                      </Td>
                      <Td dataLabel="Token rate limit">
                        {formatTokenLimit(sub.tokenRateLimits, sub.unlimited)}
                      </Td>
                    </Tr>
                  ))
                )}
              </Tbody>
            </Table>
          </ExpandableRowContent>
        </Td>
      </Tr>
    </Tbody>
  );
};

type ModelsViewTableProps = {
  modelGroups: ModelGroupEntry[];
  filteredModelGroups: ModelGroupEntry[];
  modelSortDirection: 'asc' | 'desc' | undefined;
  onModelSortDirectionChange: (direction: 'asc' | 'desc') => void;
};

const ModelsViewTable: React.FC<ModelsViewTableProps> = ({
  modelGroups,
  filteredModelGroups,
  modelSortDirection,
  onModelSortDirectionChange,
}) => {
  if (modelGroups.length === 0) {
    return <EmptySubscriptionsTabState hasData={false} variant="model" />;
  }

  return (
    <Table aria-label="Models table" data-testid="models-table">
      {filteredModelGroups.length > 0 && (
        <Thead>
          <Tr>
            <Th screenReaderText="Expand" />
            <Th
              sort={{
                sortBy: {
                  index: modelSortDirection ? 1 : undefined,
                  direction: modelSortDirection,
                },
                onSort: (_event, _index, direction) => onModelSortDirectionChange(direction),
                columnIndex: 1,
              }}
            >
              Model
            </Th>
          </Tr>
        </Thead>
      )}
      {filteredModelGroups.length === 0 ? (
        <Tbody>
          <Tr>
            <Td colSpan={2}>
              <EmptySubscriptionsTabState hasData variant="model" />
            </Td>
          </Tr>
        </Tbody>
      ) : (
        filteredModelGroups.map((group, index) => (
          <ModelGroupRow key={group.name} modelGroup={group} rowIndex={index} />
        ))
      )}
    </Table>
  );
};

export default ModelsViewTable;
