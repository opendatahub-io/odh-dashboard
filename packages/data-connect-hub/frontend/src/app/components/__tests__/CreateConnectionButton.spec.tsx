import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, jest } from '@jest/globals';
import { HostApiCoreContext, type HostApiCoreServices } from '@odh-dashboard/plugin-core/host-api';
import CreateConnectionButton from '~/app/components/CreateConnectionButton';

type AccessProps = Pick<
  React.ComponentProps<typeof CreateConnectionButton>,
  'createAccess' | 'connectionTypesAccess'
>;

const allowed = { isAllowed: true, loaded: true };
const denied = { isAllowed: false, loaded: true };
const pending = { isAllowed: false, loaded: false };

const renderButton = (
  access: AccessProps,
  checkAccess = jest.fn<HostApiCoreServices['checkAccess']>().mockResolvedValue(true),
) => {
  const onCreate = jest.fn();
  const services: HostApiCoreServices = {
    dashboardNamespace: '',
    checkAccess,
    fetchDashboardConfig: jest.fn<HostApiCoreServices['fetchDashboardConfig']>(),
    fetchClusterSettings: jest.fn<HostApiCoreServices['fetchClusterSettings']>(),
    updateClusterSettings: jest.fn<HostApiCoreServices['updateClusterSettings']>(),
  };
  const button = (props: AccessProps) => (
    <HostApiCoreContext.Provider value={services}>
      <CreateConnectionButton namespace="test-project" onCreate={onCreate} {...props} />
    </HostApiCoreContext.Provider>
  );
  const result = render(button(access));
  return {
    checkAccess,
    onCreate,
    rerenderAccess: (props: AccessProps) => result.rerender(button(props)),
  };
};

describe('CreateConnectionButton', () => {
  it.each([
    {
      name: 'neither result',
      props: {},
      reviews: ['create:data-connections', 'get:data-connection-types'],
    },
    {
      name: 'both results',
      props: { createAccess: allowed, connectionTypesAccess: allowed },
      reviews: [],
    },
    {
      name: 'create result',
      props: { createAccess: allowed },
      reviews: ['get:data-connection-types'],
    },
    {
      name: 'type result',
      props: { connectionTypesAccess: allowed },
      reviews: ['create:data-connections'],
    },
  ])('should review only missing access when supplied $name', async ({ props, reviews }) => {
    const user = userEvent.setup();
    const { checkAccess, onCreate } = renderButton(props);
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Create connection' }).getAttribute('aria-disabled'),
      ).not.toBe('true'),
    );
    expect(checkAccess.mock.calls.map(([attrs]) => `${attrs.verb}:${attrs.resource}`)).toEqual(
      reviews,
    );
    await user.click(screen.getByRole('button', { name: 'Create connection' }));
    expect(onCreate).toHaveBeenCalledTimes(1);
  });

  it.each([
    { name: 'create denied', props: { createAccess: denied, connectionTypesAccess: allowed } },
    { name: 'types denied', props: { createAccess: allowed, connectionTypesAccess: denied } },
    { name: 'create pending', props: { createAccess: pending, connectionTypesAccess: allowed } },
    { name: 'types pending', props: { createAccess: allowed, connectionTypesAccess: pending } },
  ])('should respect supplied access when $name', ({ props }) => {
    const { checkAccess, onCreate } = renderButton(props);
    const button = screen.getByRole('button', { name: 'Create connection' });

    expect(button.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(button);
    expect(onCreate).not.toHaveBeenCalled();
    expect(checkAccess).not.toHaveBeenCalled();
  });

  it('should show pending access supplied by its parent', async () => {
    const user = userEvent.setup();
    renderButton({ createAccess: allowed, connectionTypesAccess: pending });

    await user.hover(screen.getByRole('button', { name: 'Create connection' }));

    expect(screen.getByText('Checking access...')).toBeTruthy();
  });

  it('should switch between supplied access and internal reviews without using stale results', async () => {
    let completeReview: (allowed: boolean) => void = () => undefined;
    const checkAccess = jest.fn<HostApiCoreServices['checkAccess']>().mockImplementation(
      () =>
        new Promise<boolean>((resolve) => {
          completeReview = resolve;
        }),
    );
    const { rerenderAccess } = renderButton({ connectionTypesAccess: allowed }, checkAccess);
    const getButton = () => screen.getByRole('button', { name: 'Create connection' });
    expect(getButton().getAttribute('aria-disabled')).toBe('true');

    rerenderAccess({ createAccess: denied, connectionTypesAccess: allowed });
    await act(async () => completeReview(true));
    expect(getButton().getAttribute('aria-disabled')).toBe('true');

    rerenderAccess({ connectionTypesAccess: allowed });
    expect(getButton().getAttribute('aria-disabled')).toBe('true');
    await act(async () => completeReview(true));
    expect(getButton().getAttribute('aria-disabled')).not.toBe('true');
    expect(checkAccess).toHaveBeenCalledTimes(2);
  });
});
