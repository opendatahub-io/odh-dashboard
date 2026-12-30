import * as React from 'react';
import {
  DescriptionList,
  DescriptionListDescription,
  DescriptionListGroup,
  DescriptionListTerm,
  Grid,
  GridItem,
  Stack,
  StackItem,
  Title,
} from '@patternfly/react-core';
import { UserSubscription } from '~/app/types/subscriptions';

type MySubscriptionDetailsProps = {
  subscription: UserSubscription;
};

const MySubscriptionDetails: React.FC<MySubscriptionDetailsProps> = ({ subscription }) => (
  <Stack hasGutter data-testid="my-subscription-details-section">
    <StackItem>
      <Title headingLevel="h2" size="xl">
        Subscription details
      </Title>
    </StackItem>
    <StackItem>
      <Grid hasGutter data-testid="my-subscription-details-grid">
        <GridItem span={12} sm={12} md={6} lg={6} data-testid="my-subscription-details-left-column">
          <DescriptionList isCompact isHorizontal data-testid="my-subscription-details-left-list">
            <DescriptionListGroup>
              <DescriptionListTerm>Name</DescriptionListTerm>
              <DescriptionListDescription>
                {subscription.display_name?.trim() || subscription.subscription_id_header}
              </DescriptionListDescription>
            </DescriptionListGroup>
            <DescriptionListGroup>
              <DescriptionListTerm>ID</DescriptionListTerm>
              <DescriptionListDescription>
                <code>{subscription.subscription_id_header}</code>
              </DescriptionListDescription>
            </DescriptionListGroup>
            <DescriptionListGroup>
              <DescriptionListTerm>Description</DescriptionListTerm>
              <DescriptionListDescription>
                {subscription.subscription_description || '—'}
              </DescriptionListDescription>
            </DescriptionListGroup>
          </DescriptionList>
        </GridItem>
      </Grid>
    </StackItem>
  </Stack>
);

export default MySubscriptionDetails;
