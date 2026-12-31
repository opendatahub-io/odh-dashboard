import * as React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MemoryRouter } from 'react-router-dom';
import { NoopAnalyticsTrackingProvider } from '@odh-dashboard/analytics/react';
import { updateSubscription } from '~/app/api/subscriptions';
import CreateSubscriptionForm from '~/app/pages/subscriptions/createSubscription/CreateSubscriptionForm';
import type { MaaSModelRefSummary, UpdateSubscriptionRequest } from '~/app/types/subscriptions';

jest.mock('~/app/api/subscriptions', () => ({
  createSubscription: jest.fn(),
  updateSubscription: jest.fn(),
}));

jest.mock('~/app/context/MaaSGovernanceContext', () => ({
  useMaaSGovernanceContext: () => ({ refresh: jest.fn() }),
}));

jest.mock('@odh-dashboard/plugin-core/areas', () => ({
  ...jest.requireActual('@odh-dashboard/plugin-core/areas'),
  useIsAreaAvailable: () => ({ status: true }),
}));

// Host-only presentation depends on the dashboard's module aliases.
jest.mock('@odh-dashboard/internal/components/table/TableRowTitleDescription', () => ({
  __esModule: true,
  default: ({ title }: { title: React.ReactNode }) => <div>{title}</div>,
}));

const mockUpdateSubscription = jest.mocked(updateSubscription);

const unknownModel: MaaSModelRefSummary = {
  name: 'unknown-model',
  namespace: 'models',
  modelRef: { kind: '', name: '' },
};
const externalModel: MaaSModelRefSummary = {
  name: 'external-model',
  namespace: 'other-models',
  modelRef: { kind: 'ExternalModel', name: 'external-model' },
};

const renderEditForm = (
  models: MaaSModelRefSummary[],
  availableModels: MaaSModelRefSummary[] = [],
  responseModelRefs: MaaSModelRefSummary[] = models,
) => {
  const save = jest.fn().mockResolvedValue({});
  mockUpdateSubscription.mockReturnValue(save);
  render(
    <NoopAnalyticsTrackingProvider>
      <MemoryRouter>
        <CreateSubscriptionForm
          groups={['test-group']}
          modelRefs={availableModels}
          subscriptions={[]}
          policies={[]}
          subscriptionInfo={{
            subscription: {
              name: 'test-sub',
              namespace: 'maas-system',
              phase: 'Active',
              inferencePriority: 7,
              owner: { groups: [{ name: 'test-group' }] },
              modelRefs: models.map(({ name, namespace }) => ({
                name,
                namespace,
                tokenRateLimits: [{ limit: 1000, window: '1h' }],
              })),
            },
            modelRefs: responseModelRefs,
            authPolicies: [],
          }}
        />
      </MemoryRouter>
    </NoopAnalyticsTrackingProvider>,
  );
  return save;
};

const saveAndGetRequest = async (save: jest.Mock): Promise<UpdateSubscriptionRequest> => {
  fireEvent.click(screen.getByTestId('update-subscription-button'));
  await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
  return save.mock.calls[0][2];
};

const priorityInput = () => screen.queryByRole('spinbutton');

describe('CreateSubscriptionForm', () => {
  it('should keep the models and the inference priority when the kind of the models is unknown', async () => {
    const save = renderEditForm([unknownModel, { ...unknownModel, name: 'second-model' }]);
    expect(priorityInput()).toHaveValue(7);

    const request = await saveAndGetRequest(save);
    expect(request.inferencePriority).toBe(7);
    expect(request.modelRefs).toStrictEqual([
      {
        name: 'unknown-model',
        namespace: 'models',
        tokenRateLimits: [{ limit: 1000, window: '1h' }],
      },
      {
        name: 'second-model',
        namespace: 'models',
        tokenRateLimits: [{ limit: 1000, window: '1h' }],
      },
    ]);
  });

  it('should keep a deleted model and the inference priority when the other model is external', async () => {
    // The response has no summary for a model that was deleted.
    const deletedModel = { ...unknownModel, name: 'deleted-model' };
    const save = renderEditForm([deletedModel, externalModel], [], [externalModel]);
    expect(priorityInput()).toHaveValue(7);

    const request = await saveAndGetRequest(save);
    expect(request.inferencePriority).toBe(7);
    expect(request.modelRefs).toStrictEqual([
      {
        name: 'deleted-model',
        namespace: 'models',
        tokenRateLimits: [{ limit: 1000, window: '1h' }],
      },
      {
        name: 'external-model',
        namespace: 'other-models',
        tokenRateLimits: [{ limit: 1000, window: '1h' }],
      },
    ]);
  });

  it('should not send an inference priority when all models are external', async () => {
    const save = renderEditForm([externalModel]);
    expect(priorityInput()).not.toBeInTheDocument();

    const request = await saveAndGetRequest(save);
    expect(request.inferencePriority).toBeUndefined();
  });

  it('should clear the inference priority when the last model of unknown kind is removed', async () => {
    const save = renderEditForm([unknownModel, externalModel], [unknownModel, externalModel]);
    expect(priorityInput()).toHaveValue(7);

    fireEvent.click(screen.getByTestId('model-actions-0'));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Remove model' }));
    await waitFor(() => expect(priorityInput()).not.toBeInTheDocument());

    // Added again, the model starts without the old priority.
    fireEvent.click(screen.getByTestId('add-models-button'));
    fireEvent.click(screen.getByTestId('toggle-model-unknown-model-models'));
    fireEvent.click(screen.getByTestId('confirm-add-models'));
    expect(priorityInput()).toHaveValue(null);

    const request = await saveAndGetRequest(save);
    expect(request.inferencePriority).toBeUndefined();
  });
});
