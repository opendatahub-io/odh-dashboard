import type { APIKey, SubscriptionDetail } from '@odh-dashboard/maas/types/api-key';
import { mockSubscriptionListItems } from '../../../utils/maasUtils';

export const mockSubscriptionDetails: Record<string, SubscriptionDetail> = {
  'premium-team-sub': {
    displayName: 'Premium Team',
    models: ['granite-3-8b-instruct', 'flan-t5-small'],
  },
  'basic-team-sub': { displayName: 'Basic Team', models: ['flan-t5-small'] },
};

export const mockSearchResponse = (
  keys: APIKey[],
  subscriptionDetails?: Record<string, SubscriptionDetail>,
): {
  data: {
    object: string;
    data: APIKey[];
    has_more: boolean;
    subscriptionDetails?: Record<string, SubscriptionDetail>;
  };
} => ({
  data: {
    object: 'list',
    data: keys,
    // eslint-disable-next-line camelcase
    has_more: false,
    subscriptionDetails,
  },
});

export const interceptSubscriptionsWithUnlimitedModel = (): Cypress.Chainable<null> => {
  const subscriptions = mockSubscriptionListItems().map((subscription) => {
    if (subscription.subscription_id_header !== 'premium-team-sub') {
      return subscription;
    }

    const modelRefs = subscription.model_refs.map((model) => {
      if (model.name !== 'flan-t5-small') {
        return model;
      }

      const unlimitedModel = { ...model, unlimited: true };
      delete unlimitedModel.token_rate_limits;
      return unlimitedModel;
    });

    // eslint-disable-next-line camelcase
    return { ...subscription, model_refs: modelRefs };
  });

  return cy.interceptOdh('GET /maas/api/v1/subscriptions', { data: subscriptions });
};
