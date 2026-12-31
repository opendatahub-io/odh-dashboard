import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import type { MaaSTenant } from '~/app/api/tenants';
import GovernanceTenantControl from '~/app/pages/maas-governance/GovernanceTenantControl';

const tenants: MaaSTenant[] = [
  { name: 'T1', gateway: { name: 'gateway-one', externalUrl: 'https://one.example.com' } },
  { name: 'T2', gateway: { name: 'gateway-two', externalUrl: 'https://two.example.com' } },
  { name: 'T3', gateway: { name: 'gateway-three', externalUrl: 'https://three.example.com' } },
];

const renderControl = (
  options: Partial<React.ComponentProps<typeof GovernanceTenantControl>> = {},
) => {
  const setSelectedTenant = jest.fn();
  render(
    <GovernanceTenantControl
      enabled
      tenants={tenants}
      selectedTenant={tenants[0]}
      setSelectedTenant={setSelectedTenant}
      {...options}
    />,
  );
  return setSelectedTenant;
};

describe('GovernanceTenantControl', () => {
  it('should show returned tenants and their read-only gateway details', () => {
    renderControl();
    expect(screen.getByTestId('active-maas-tenant')).toHaveTextContent('T1');
    fireEvent.click(screen.getByTestId('switch-tenant-button'));

    expect(screen.getByTestId('switch-tenant-modal')).toBeInTheDocument();
    expect(
      screen.getByText('Choose the tenant whose MaaS content you want to view.'),
    ).toBeInTheDocument();
    expect(screen.getByTestId('confirm-switch-tenant')).toHaveTextContent('Select');
    expect(screen.getByTestId('tenant-choice-T1')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('tenant-choice-T2')).toBeInTheDocument();
    expect(screen.getByTestId('tenant-choice-T3')).toBeInTheDocument();
    expect(screen.getByText('Gateway URL: https://two.example.com')).toBeInTheDocument();
    expect(screen.getByText('Gateway name: gateway-two')).toBeInTheDocument();
  });

  it('should send only the tenant name on confirmation', () => {
    const setSelectedTenant = renderControl();
    fireEvent.click(screen.getByTestId('switch-tenant-button'));
    fireEvent.click(screen.getByTestId('tenant-choice-T2'));
    fireEvent.click(screen.getByTestId('confirm-switch-tenant'));

    expect(setSelectedTenant).toHaveBeenCalledWith('T2');
    expect(setSelectedTenant).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('switch-tenant-modal')).not.toBeInTheDocument();
  });

  it('should leave selection unchanged on Cancel', () => {
    const setSelectedTenant = renderControl();
    fireEvent.click(screen.getByTestId('switch-tenant-button'));
    fireEvent.click(screen.getByTestId('tenant-choice-T2'));
    fireEvent.click(screen.getByTestId('cancel-switch-tenant'));

    expect(setSelectedTenant).not.toHaveBeenCalled();
    expect(screen.queryByTestId('switch-tenant-modal')).not.toBeInTheDocument();
    expect(screen.getByTestId('active-maas-tenant')).toHaveTextContent('T1');
  });

  it('should not offer a switch action for one tenant', () => {
    renderControl({ tenants: [tenants[0]] });
    expect(screen.getByTestId('active-maas-tenant')).toHaveTextContent('T1');
    expect(screen.queryByTestId('switch-tenant-button')).not.toBeInTheDocument();
  });

  it('should show empty access for an empty tenant list', () => {
    render(
      <GovernanceTenantControl
        enabled
        tenants={[]}
        selectedTenant={undefined}
        setSelectedTenant={jest.fn()}
      />,
    );
    expect(screen.getByText("You don't have access to any MaaS tenant")).toBeInTheDocument();
  });

  it('should stay hidden with the flag off or after a tenant-list error', () => {
    const { rerender } = render(
      <GovernanceTenantControl
        enabled={false}
        tenants={tenants}
        selectedTenant={tenants[0]}
        setSelectedTenant={jest.fn()}
      />,
    );
    expect(screen.queryByTestId('active-maas-tenant')).not.toBeInTheDocument();
    rerender(
      <GovernanceTenantControl
        enabled
        tenants={[]}
        tenantsError={new Error('request failed')}
        selectedTenant={undefined}
        setSelectedTenant={jest.fn()}
      />,
    );
    expect(screen.queryByText("You don't have access to any MaaS tenant")).not.toBeInTheDocument();
  });
});
