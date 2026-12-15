import {
  Button,
  ClipboardCopy,
  clipboardCopyFunc,
  Content,
  ContentVariants,
  Flex,
  FlexItem,
  Popover,
} from '@patternfly/react-core';
import { OutlinedQuestionCircleIcon } from '@patternfly/react-icons';
import { Table, Thead, Tbody, Tr, Th, Td } from '@patternfly/react-table';
import React from 'react';
import { useTrackEvent } from '@odh-dashboard/analytics/react';
import { ModelRefInfo, TokenRateLimitInfo } from '~/app/types/subscriptions';
import {
  MaaSEvents,
  ModelIdCopiedProperties,
  ModelInfoContext,
  ModelInfoViewedProperties,
} from '~/app/types/event-tracking';
import { formatTokenRateLimitLine } from '~/app/utilities/rateLimits';

export const formatTokenLimit = (limits?: TokenRateLimitInfo[], unlimited?: boolean): string => {
  if (unlimited === true) {
    return 'Unlimited';
  }
  if (!limits || limits.length === 0) {
    return '—';
  }
  return limits.map((l) => formatTokenRateLimitLine(l.limit, l.window)).join(', ');
};

export const ModelInfoPopover: React.FC<{
  displayName: string;
  modelId: string;
  description?: string;
  context: ModelInfoContext;
}> = ({ displayName, modelId, description, context }) => {
  const trackEvent = useTrackEvent();
  return (
    <Popover
      headerContent={displayName}
      bodyContent={
        <div data-testid="model-info-popover-body">
          <Content
            component={ContentVariants.small}
            className="pf-v6-u-mb-0 pf-v6-u-font-weight-bold"
          >
            Model ID
          </Content>
          <ClipboardCopy
            isReadOnly
            hoverTip="Copy"
            clickTip="Copied"
            data-testid="model-id-copy"
            onCopy={(event, text) => {
              clipboardCopyFunc(event, text);
              trackEvent(MaaSEvents.MY_SUBSCRIPTION_MODEL_ID_COPIED, {
                modelIdFrom: context,
              } satisfies ModelIdCopiedProperties);
            }}
          >
            {modelId}
          </ClipboardCopy>
          {description && (
            <>
              <Content
                component={ContentVariants.small}
                className="pf-v6-u-mt-sm pf-v6-u-mb-0 pf-v6-u-font-weight-bold"
              >
                Description
              </Content>
              <Content component={ContentVariants.p} className="pf-v6-u-mt-0">
                {description}
              </Content>
            </>
          )}
        </div>
      }
    >
      <Button
        variant="plain"
        aria-label={`More info about ${displayName}`}
        className="pf-v6-u-p-0"
        data-testid={`model-info-button-${modelId}`}
        onClick={() => {
          trackEvent(MaaSEvents.MY_SUBSCRIPTION_MODEL_INFO_VIEWED, {
            context,
          } satisfies ModelInfoViewedProperties);
        }}
      >
        <OutlinedQuestionCircleIcon />
      </Button>
    </Popover>
  );
};

export const ModelRow: React.FC<{
  model: ModelRefInfo;
  context: ModelInfoContext;
  tokenLimitsLabel: string;
  resetOffset?: boolean;
}> = ({ model, context, tokenLimitsLabel, resetOffset }) => (
  <Tr data-testid="subscription-model-row" resetOffset={resetOffset}>
    <Td dataLabel="Model">
      <Flex gap={{ default: 'gapSm' }} alignItems={{ default: 'alignItemsCenter' }}>
        <FlexItem>
          <span className="pf-v6-u-font-weight-bold">{model.display_name || model.name}</span>
        </FlexItem>
        <FlexItem>
          <ModelInfoPopover
            displayName={model.display_name || model.name}
            modelId={model.name}
            description={model.description}
            context={context}
          />
        </FlexItem>
      </Flex>
      {model.display_name && model.name !== model.display_name && (
        <Content component={ContentVariants.small}>{model.name}</Content>
      )}
    </Td>
    <Td dataLabel={tokenLimitsLabel}>
      {formatTokenLimit(model.token_rate_limits, model.unlimited)}
    </Td>
  </Tr>
);

type SubscriptionModelsTableProps = {
  models: ModelRefInfo[];
  ariaLabel?: string;
  tableTestId?: string;
  context: ModelInfoContext;
  tokenLimitsLabel?: string;
  /** Render as a nested table inside an expanded row (aligns with the parent table). */
  isNested?: boolean;
};

const SubscriptionModelsTable: React.FC<SubscriptionModelsTableProps> = ({
  models,
  ariaLabel = 'Subscription models table',
  tableTestId = 'subscription-models-table',
  context,
  tokenLimitsLabel = 'Token limits',
  isNested = false,
}) => (
  <Table
    aria-label={ariaLabel}
    data-testid={tableTestId}
    variant="compact"
    borders={false}
    isNested={isNested}
  >
    <Thead>
      <Tr resetOffset={isNested}>
        <Th width={60}>Model</Th>
        <Th width={40}>{tokenLimitsLabel}</Th>
      </Tr>
    </Thead>
    <Tbody>
      {models.length === 0 ? (
        <Tr resetOffset={isNested}>
          <Td dataLabel="Model">No models in this subscription.</Td>
          <Td dataLabel={tokenLimitsLabel}>—</Td>
        </Tr>
      ) : (
        models.map((model) => (
          <ModelRow
            key={model.name}
            model={model}
            context={context}
            tokenLimitsLabel={tokenLimitsLabel}
            resetOffset={isNested}
          />
        ))
      )}
    </Tbody>
  </Table>
);

export default SubscriptionModelsTable;
