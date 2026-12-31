import * as React from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useParams } from 'react-router-dom';
import '@testing-library/jest-dom';
import { useMaaSGovernanceContext } from '~/app/context/MaaSGovernanceContext';
import { useListOrganizationServiceTemplates } from '~/app/hooks/useListOrganizationServiceTemplates';
import type { MaaSSubscription } from '~/app/types/subscriptions';
import type { OrganizationServiceTemplate } from '~/app/types/organization-service-templates';
import ModelAccessTemplatesPage from '~/app/pages/model-access/ModelAccessTemplatesPage';
import { buildEnabledRows } from '~/app/pages/model-access/ModelAccessTemplatesUtils';

jest.mock('~/app/context/MaaSGovernanceContext', () => ({
  useMaaSGovernanceContext: jest.fn(),
}));
jest.mock('~/app/hooks/useListOrganizationServiceTemplates', () => ({
  useListOrganizationServiceTemplates: jest.fn(),
}));

const mockContext = jest.mocked(useMaaSGovernanceContext);
const mockTemplates = jest.mocked(useListOrganizationServiceTemplates);

const DetailRoute: React.FC = () => {
  const { subscriptionName } = useParams();
  return <div data-testid="subscription-detail-route">{subscriptionName}</div>;
};

const template = (
  overrides: Partial<OrganizationServiceTemplate> = {},
): OrganizationServiceTemplate => ({
  id: 'granite-premium',
  displayName: 'Granite Premium',
  description: 'Premium model access',
  models: [{ name: 'granite-3-8b', namespace: 'models', displayName: 'Granite 3 8B' }],
  createdAt: '2026-12-01T10:00:00Z',
  updatedAt: '2026-12-01T10:00:00Z',
  status: 'Enabled',
  groups: ['data-science'],
  subscriptionName: 'org-granite-premium',
  hasOtherSubscription: false,
  ...overrides,
});

const subscription = (name: string): MaaSSubscription => ({
  name,
  displayName: name === 'org-granite-premium' ? 'Granite Premium' : 'Hand-made subscription',
  namespace: '',
  owner: { groups: [{ name: 'data-science' }] },
  modelRefs: [{ name: 'granite-3-8b', namespace: 'models', tokenRateLimits: [] }],
});

const setup = (
  templates: OrganizationServiceTemplate[] = [
    template(),
    template({
      id: 'flan-basic',
      displayName: 'Flan Basic',
      models: [{ name: 'flan-t5', namespace: 'models' }],
      status: 'Disabled',
      groups: [],
      subscriptionName: undefined,
    }),
  ],
  subscriptions: MaaSSubscription[] = [
    subscription('org-granite-premium'),
    subscription('manual-sub'),
  ],
  options: { subscriptionsError?: Error; templatesError?: Error } = {},
) => {
  mockContext.mockReturnValue({
    subscriptions,
    subscriptionsLoaded: true,
    subscriptionsError: options.subscriptionsError,
  } as ReturnType<typeof useMaaSGovernanceContext>);
  mockTemplates.mockReturnValue([templates, true, options.templatesError, jest.fn()]);
  return render(
    <MemoryRouter>
      <Routes>
        <Route path="/" element={<ModelAccessTemplatesPage />} />
        <Route path="/maas/model-access/view/:subscriptionName" element={<DetailRoute />} />
      </Routes>
    </MemoryRouter>,
  );
};

describe('ModelAccessTemplatesPage', () => {
  beforeEach(() => jest.clearAllMocks());

  it('joins enabled templates to subscriptions without duplicate rows', () => {
    const rows = buildEnabledRows(
      [template(), template({ id: 'pending', status: 'Pending', subscriptionName: 'pending-sub' })],
      [subscription('org-granite-premium'), subscription('manual-sub')],
    );
    expect(rows.map((row) => row.key)).toEqual([
      'org-granite-premium',
      'manual-sub',
      'template:pending',
    ]);
  });

  it('shows available and enabled sections with template status and manual subscriptions', () => {
    setup([
      template({ status: 'Failed', statusReason: 'Model unavailable' }),
      template({
        id: 'flan-basic',
        displayName: 'Flan Basic',
        models: [{ name: 'flan-t5', namespace: 'models' }],
        status: 'Disabled',
        groups: [],
        subscriptionName: undefined,
        hasOtherSubscription: true,
      }),
    ]);
    expect(
      within(screen.getByTestId('available-subscriptions-table')).getByText('Flan Basic'),
    ).toBeInTheDocument();
    expect(screen.getByTestId('enable-template-flan-basic')).toBeEnabled();
    expect(screen.getByText(/already has a subscription for this model/)).toBeInTheDocument();
    const enabled = screen.getByTestId('enabled-subscriptions-table');
    expect(within(enabled).getAllByTestId('enabled-subscription-row')).toHaveLength(2);
    expect(within(enabled).getByRole('link', { name: 'Granite Premium' })).toHaveAttribute(
      'href',
      '/maas/model-access/view/org-granite-premium',
    );
    expect(within(enabled).getByText('Model unavailable')).toBeInTheDocument();
    expect(within(enabled).getByText(/Contact your administrator/)).toBeInTheDocument();
  });

  it('shows the API error message', () => {
    setup([], [], { subscriptionsError: new Error('Subscriptions request failed') });

    expect(screen.getByRole('alert')).toHaveTextContent('Subscriptions request failed');
  });

  it('does not claim empty templates are all enabled when manual subscriptions exist', () => {
    setup([], [subscription('manual-sub')]);

    expect(screen.getByTestId('no-available-templates')).toHaveTextContent(
      'No available subscriptions match your filter.',
    );
  });

  it('distinguishes filtered empty enabled results from no enabled subscriptions', async () => {
    const user = userEvent.setup();
    setup([template()], [subscription('org-granite-premium')]);

    await user.type(screen.getByRole('combobox'), 'does-not-exist');
    await user.click(screen.getByRole('option', { name: 'Filter by "does-not-exist"' }));

    expect(
      screen.getByRole('heading', { name: 'No enabled subscriptions match your filter' }),
    ).toBeInTheDocument();
  });

  it('opens details from the kebab when the template supplies a subscription name', async () => {
    const user = userEvent.setup();
    setup([template()], []);

    await user.click(screen.getByRole('button', { name: 'Kebab toggle' }));
    await user.click(screen.getByRole('menuitem', { name: 'View details' }));

    expect(screen.getByTestId('subscription-detail-route')).toHaveTextContent(
      'org-granite-premium',
    );
  });

  it('filters both lists and switches to enabled only', async () => {
    const user = userEvent.setup();
    setup();
    await user.type(screen.getByRole('combobox'), 'flan');
    await user.click(screen.getByRole('option', { name: 'Filter by "flan"' }));
    expect(screen.getByText('Flan Basic')).toBeInTheDocument();
    expect(screen.queryByTestId('enabled-subscriptions-table')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Enabled' }));
    expect(screen.queryByTestId('available-subscriptions-table')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { name: 'Enabled subscriptions' }),
    ).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Clear input value' }));
    expect(screen.getAllByTestId('enabled-subscription-row')).toHaveLength(2);
  });

  it('explains when every template is enabled', () => {
    setup([template()], [subscription('org-granite-premium')]);
    expect(screen.getByText('Ready')).toBeInTheDocument();
    expect(screen.getByTestId('no-available-templates')).toHaveTextContent(
      'All available subscriptions are enabled for your organization.',
    );
  });

  it('expands model and group counts into details rows', async () => {
    const user = userEvent.setup();
    setup();

    await user.click(
      within(screen.getByTestId('available-template-row')).getByRole('button', { name: '1' }),
    );
    expect(screen.getByTestId('available-template-models-expanded-panel')).toHaveTextContent(
      'flan-t5',
    );

    const enabledRow = within(screen.getByTestId('enabled-subscriptions-table')).getAllByTestId(
      'enabled-subscription-row',
    )[0];
    await user.click(within(enabledRow).getAllByRole('button', { name: '1' })[0]);
    expect(screen.getAllByTestId('groups-expanded-panel')[0]).toHaveTextContent('data-science');
  });

  it('shows pending access before the subscription appears in the separate list', () => {
    setup(
      [
        template({
          status: 'Pending',
          statusReason: 'Access is being created',
          subscriptionName: undefined,
        }),
      ],
      [],
    );

    const enabled = screen.getByTestId('enabled-subscriptions-table');
    expect(within(enabled).getByText('Pending')).toBeInTheDocument();
    expect(within(enabled).getByText('Access is being created')).toBeInTheDocument();
    expect(within(enabled).getAllByTestId('enabled-subscription-row')).toHaveLength(1);
  });
});
