import * as React from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import '@testing-library/jest-dom';
import AuthPoliciesToolbar from '~/app/pages/auth-policies/allAuthPolicies/AuthPoliciesToolbar';
import { MaaSAuthPolicy } from '~/app/types/subscriptions';
import { initialAuthPoliciesFilterData } from '~/app/pages/auth-policies/allAuthPolicies/const';
import { TrackingProvider } from '~/__tests__/unit/testUtils/TrackingProvider';

const policy = (name: string, modelDisplayName: string): MaaSAuthPolicy => ({
  name,
  namespace: 'maas',
  modelRefs: [{ name: 'granite-8b', namespace: 'maas', displayName: modelDisplayName }],
  subjects: {},
});

describe('AuthPoliciesToolbar', () => {
  const user = userEvent.setup();

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('should keep every display name of a shared model searchable', async () => {
    const onFilterUpdate = jest.fn();
    render(
      <TrackingProvider trackEvent={jest.fn()}>
        <MemoryRouter>
          <AuthPoliciesToolbar
            filterData={initialAuthPoliciesFilterData}
            onFilterUpdate={onFilterUpdate}
            authPolicies={[policy('policy-a', 'Granite A'), policy('policy-b', 'Granite B')]}
          />
        </MemoryRouter>
      </TrackingProvider>,
    );

    const combobox = within(screen.getByTestId('auth-policies-table-toolbar')).getByRole(
      'combobox',
    );
    await user.click(combobox);
    await user.type(combobox, 'Granite B');

    // The alternate display name finds the option, whose value is the model name
    await user.click(await screen.findByRole('option', { name: 'Granite A' }));

    expect(onFilterUpdate).toHaveBeenCalledWith('model', {
      value: 'granite-8b',
      label: 'Granite A',
    });
  });

  it('should show an exact selection with its friendly label instead of the resource ID', () => {
    render(
      <TrackingProvider trackEvent={jest.fn()}>
        <MemoryRouter>
          <AuthPoliciesToolbar
            filterData={{
              ...initialAuthPoliciesFilterData,
              model: { label: 'Granite A', value: 'granite-8b' },
            }}
            onFilterUpdate={jest.fn()}
            authPolicies={[policy('policy-a', 'Granite A')]}
          />
        </MemoryRouter>
      </TrackingProvider>,
    );

    const combobox = within(screen.getByTestId('auth-policies-table-toolbar')).getByRole(
      'combobox',
    );
    expect(combobox).toHaveValue('Granite A');
  });
});
