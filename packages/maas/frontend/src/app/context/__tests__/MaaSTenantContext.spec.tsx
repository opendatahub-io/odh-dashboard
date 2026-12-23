import '@testing-library/jest-dom';
import * as React from 'react';
import { act, render, renderHook, screen, waitFor } from '@testing-library/react';
import { fetchDefaultMaaSTenant } from '@odh-dashboard/k8s-core/api/maasTenants';
import { MaaSTenantProvider, useMaaSTenantOptions } from '~/app/context/MaaSTenantContext';
import { isMaaSPortalHost } from '~/app/utilities/maasGovernanceNavigation';

jest.mock('@odh-dashboard/k8s-core/api/maasTenants', () => ({
  ...jest.requireActual('@odh-dashboard/k8s-core/api/maasTenants'),
  fetchDefaultMaaSTenant: jest.fn(),
}));
jest.mock('~/app/utilities/maasGovernanceNavigation', () => ({ isMaaSPortalHost: jest.fn() }));

const fetchTenantMock = jest.mocked(fetchDefaultMaaSTenant);
const isPortalMock = jest.mocked(isMaaSPortalHost);

const Page: React.FC = () => <div data-testid="page">{JSON.stringify(useMaaSTenantOptions())}</div>;

const renderPage = () =>
  render(
    <MaaSTenantProvider>
      <Page />
    </MaaSTenantProvider>,
  );

describe('MaaSTenantProvider', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    isPortalMock.mockReturnValue(false);
  });

  it('should not render the page before the tenant is known', async () => {
    let resolveTenant: (tenant: string | null) => void = () => undefined;
    fetchTenantMock.mockReturnValue(
      new Promise((resolve) => {
        resolveTenant = resolve;
      }),
    );

    renderPage();
    expect(screen.queryByTestId('page')).not.toBeInTheDocument();
    expect(screen.getByRole('progressbar')).toBeInTheDocument();

    await act(async () => resolveTenant('T2'));
    expect(screen.getByTestId('page')).toHaveTextContent('{"headers":{"x-maas-tenant":"T2"}}');
    expect(fetchTenantMock).toHaveBeenCalledTimes(1);
  });

  it('should render the page without a header when there is no tenant', async () => {
    fetchTenantMock.mockResolvedValue(null);
    renderPage();
    await waitFor(() => expect(screen.getByTestId('page')).toHaveTextContent('{}'));
  });

  it('should render the page at once and not ask for tenants in the MaaS portal', () => {
    isPortalMock.mockReturnValue(true);
    renderPage();
    expect(screen.getByTestId('page')).toHaveTextContent('{}');
    expect(fetchTenantMock).not.toHaveBeenCalled();
  });

  it('should abort the request on unmount', () => {
    fetchTenantMock.mockReturnValue(
      new Promise(() => {
        /* never resolves */
      }),
    );

    const { unmount } = renderPage();
    unmount();
    expect(fetchTenantMock.mock.calls[0][0]?.signal?.aborted).toBe(true);
  });
});

describe('useMaaSTenantOptions', () => {
  it('should be empty without a provider', () => {
    expect(renderHook(useMaaSTenantOptions).result.current).toEqual({});
  });
});
