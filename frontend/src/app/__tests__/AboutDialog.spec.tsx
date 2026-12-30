import React from 'react';
import { render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom';

import type {
  DashboardConfigKind,
  DataScienceClusterKindStatus,
  ManagementState,
  OperatorSubscriptionStatus,
} from '@odh-dashboard/k8s-core';
import { DataScienceStackComponent } from '@odh-dashboard/plugin-core/areas';
import { FetchState } from '@odh-dashboard/ui-core/hooks/useFetchState';
import * as branding from '@odh-dashboard/ui-core/utilities/branding';
import * as uiCoreConst from '@odh-dashboard/ui-core/utilities/const';
import { mockDashboardConfig } from '@odh-dashboard/k8s-core/__mocks__/mockDashboardConfig';
import { mockPageBranding } from '@odh-dashboard/ui-core/__mocks__/mockPageBranding';
import { ClusterState, UserState } from '#~/redux/selectors/types';
import { useUser, useClusterInfo } from '#~/redux/selectors';
import { useAppContext } from '#~/app/AppContext';
import useFetchDscStatus from '#~/concepts/areas/useFetchDscStatus';
import { BuildStatus } from '#~/types';
import { StorageClassKind } from '#~/k8sTypes';
import AboutDialog from '#~/app/AboutDialog';
import { useWatchOperatorSubscriptionStatus } from '#~/utilities/useWatchOperatorSubscriptionStatus';

jest.mock('#~/app/AppContext', () => ({
  __esModule: true,
  useAppContext: jest.fn(),
}));

jest.mock('#~/redux/selectors', () => ({
  ...jest.requireActual('#~/redux/selectors'),
  useUser: jest.fn(),
  useClusterInfo: jest.fn(),
}));

jest.mock('#~/concepts/areas/useFetchDscStatus', () => ({
  __esModule: true,
  default: jest.fn(),
}));

jest.mock('#~/utilities/useWatchOperatorSubscriptionStatus', () => ({
  __esModule: true,
  useWatchOperatorSubscriptionStatus: jest.fn(),
}));

const useUserMock = jest.mocked(useUser);
const useAppContextMock = jest.mocked(useAppContext);
const useClusterInfoMock = jest.mocked(useClusterInfo);
const useFetchDscStatusMock = jest.mocked(useFetchDscStatus);
const useWatchOperatorSubscriptionStatusMock = jest.mocked(useWatchOperatorSubscriptionStatus);

describe('AboutDialog', () => {
  const lastUpdated = new Date('2024-06-25T00:00:00Z');
  let dashboardConfig: DashboardConfigKind;
  let appContext: {
    buildStatuses: BuildStatus[];
    dashboardConfig: DashboardConfigKind;
    storageClasses: StorageClassKind[];
    isRHOAI: boolean;
    refreshDashboardConfig: jest.Mock;
  };
  let userInfo: UserState;
  const clusterInfo: ClusterState = { serverURL: 'https://test-server.com' };
  let dscStatus: DataScienceClusterKindStatus;
  let dscFetchStatus: FetchState<DataScienceClusterKindStatus>;
  let operatorSubscriptionStatus: OperatorSubscriptionStatus;
  let operatorSubscriptionFetchStatus: FetchState<OperatorSubscriptionStatus>;

  beforeEach(() => {
    dashboardConfig = mockDashboardConfig({});
    if (dashboardConfig.metadata) {
      dashboardConfig.metadata.namespace = 'odh-dashboard';
    }
    appContext = {
      buildStatuses: [],
      dashboardConfig,
      storageClasses: [],
      isRHOAI: false,
      refreshDashboardConfig: jest.fn(),
    };
    dscStatus = {
      components: {
        [DataScienceStackComponent.K_SERVE]: {
          releases: [
            {
              name: 'KServe',
              repoUrl: 'https://github.com/kserve/kserve',
              version: '1.12.0',
            },
          ],
        },
      },
      conditions: [],
      release: {
        // eslint-disable-next-line no-restricted-syntax
        name: 'Open Data Hub Operator',
        version: '1.0.1',
      },
    };
    dscFetchStatus = [dscStatus, true, undefined, () => Promise.resolve(dscStatus)];
    userInfo = {
      username: 'test-user',
      userID: '1234',
      isAdmin: false,
      isAllowed: true,
      userLoading: false,
      userError: null,
    };
    operatorSubscriptionStatus = {
      channel: 'fast',
      lastUpdated: lastUpdated.toISOString(),
    };
    operatorSubscriptionFetchStatus = [
      operatorSubscriptionStatus,
      true,
      undefined,
      () => Promise.resolve(operatorSubscriptionStatus),
    ];
  });

  it('should show the appropriate odh values', async () => {
    useAppContextMock.mockReturnValue(appContext);
    useUserMock.mockReturnValue(userInfo);
    useClusterInfoMock.mockReturnValue(clusterInfo);
    useFetchDscStatusMock.mockReturnValue(dscFetchStatus);
    useWatchOperatorSubscriptionStatusMock.mockReturnValue(operatorSubscriptionFetchStatus);

    // eslint-disable-next-line no-restricted-syntax
    render(<AboutDialog onClose={jest.fn()} />);

    const aboutText = await screen.findByTestId('about-text');
    const name = await screen.findByTestId('about-product-name');
    const version = await screen.findByTestId('about-version');
    const channel = await screen.findByTestId('about-channel');
    const accessLevel = await screen.findByTestId('about-access-level');
    const lastUpdate = await screen.findByTestId('about-last-update');
    const componentReleasesTable = await screen.findByTestId('component-releases-table');
    const componentReleasesTableHeader = await screen.findByTestId('component-releases-table');
    const componentReleasesTableRows = await screen.findAllByTestId('table-row-data');
    const displayedDate = new Date(lastUpdate.textContent);

    // eslint-disable-next-line no-restricted-syntax
    expect(aboutText.textContent).toContain('Open Data Hub');
    // eslint-disable-next-line no-restricted-syntax
    expect(name.textContent).toContain('Open Data Hub');
    expect(version.textContent).toContain('1.0.1');
    expect(channel.textContent).toContain('fast');
    expect(accessLevel.textContent).toContain('Non-administrator');
    expect(displayedDate.toDateString()).toBe(lastUpdated.toDateString());
    // Component releases table checks
    expect(componentReleasesTable).toBeInTheDocument();
    expect(componentReleasesTableHeader.textContent).toContain('ODH');
    expect(componentReleasesTableRows).not.toHaveLength(0);
    const hasComponentReleasesMetadata = componentReleasesTableRows.some(
      (row) => row.textContent.includes('KServe') && row.textContent.includes('1.12.0'),
    );
    expect(hasComponentReleasesMetadata).toBe(true);
  });

  it('should show the appropriate RHOAI values', async () => {
    if (dashboardConfig.metadata) {
      dashboardConfig.metadata.namespace = 'redhat-ods-applications';
    }
    appContext.isRHOAI = true;
    userInfo.isAdmin = true;
    if (dscStatus.release) {
      dscStatus.release.name = 'OpenShift AI Self-Managed version';
    }
    useAppContextMock.mockReturnValue(appContext);
    useUserMock.mockReturnValue(userInfo);
    useClusterInfoMock.mockReturnValue(clusterInfo);
    useFetchDscStatusMock.mockReturnValue(dscFetchStatus);
    useWatchOperatorSubscriptionStatusMock.mockReturnValue(operatorSubscriptionFetchStatus);

    // eslint-disable-next-line no-restricted-syntax
    render(<AboutDialog onClose={jest.fn()} />);

    const aboutText = await screen.findByTestId('about-text');
    const name = await screen.findByTestId('about-product-name');
    const version = await screen.findByTestId('about-version');
    const channel = await screen.findByTestId('about-channel');
    const accessLevel = await screen.findByTestId('about-access-level');
    const lastUpdate = await screen.findByTestId('about-last-update');
    const componentReleasesTable = await screen.findByTestId('component-releases-table');
    const componentReleasesTableHeader = await screen.findByTestId('component-releases-table');
    const componentReleasesTableRows = await screen.findAllByTestId('table-row-data');
    const displayedDate = new Date(lastUpdate.textContent);

    // eslint-disable-next-line no-restricted-syntax
    expect(aboutText.textContent).toContain('OpenShift');
    expect(name.textContent).toContain('OpenShift AI');
    expect(version.textContent).toContain('1.0.1');
    expect(channel.textContent).toContain('fast');
    expect(accessLevel.textContent).toContain('Administrator');
    expect(displayedDate.toDateString()).toBe(lastUpdated.toDateString());
    // Component releases table checks
    expect(componentReleasesTable).toBeInTheDocument();
    expect(componentReleasesTableHeader.textContent).toContain('RHOAI');
    expect(componentReleasesTableRows).not.toHaveLength(0);
    const hasComponentReleasesMetadata = componentReleasesTableRows.some(
      (row) => row.textContent.includes('KServe') && row.textContent.includes('1.12.0'),
    );
    expect(hasComponentReleasesMetadata).toBe(true);
  });

  it.each<{ featureStore: ManagementState; dataRegistry: ManagementState }>([
    { featureStore: 'Managed', dataRegistry: 'Removed' },
    { featureStore: 'Removed', dataRegistry: 'Managed' },
    { featureStore: 'Removed', dataRegistry: 'Removed' },
    { featureStore: 'Managed', dataRegistry: 'Managed' },
  ])(
    'should show independent data components and the shared Feast release: Feature Store $featureStore / Data Registry $dataRegistry',
    ({ featureStore, dataRegistry }) => {
      const sharedDataManaged = featureStore === 'Managed' || dataRegistry === 'Managed';
      dscStatus.components = {
        ...dscStatus.components,
        [DataScienceStackComponent.FEAST_OPERATOR]: {
          managementState: sharedDataManaged ? 'Managed' : 'Removed',
          releases: [
            { name: 'Feast', version: '0.64.0', repoUrl: 'https://github.com/feast-dev/feast' },
          ],
        },
        [DataScienceStackComponent.FEATURE_STORE]: { managementState: featureStore },
        [DataScienceStackComponent.DATA_REGISTRY]: { managementState: dataRegistry },
      };
      useAppContextMock.mockReturnValue(appContext);
      useUserMock.mockReturnValue(userInfo);
      useClusterInfoMock.mockReturnValue(clusterInfo);
      useFetchDscStatusMock.mockReturnValue(dscFetchStatus);
      useWatchOperatorSubscriptionStatusMock.mockReturnValue(operatorSubscriptionFetchStatus);

      render(<AboutDialog onClose={jest.fn()} />);

      const table = within(screen.getByTestId('component-releases-table'));
      expect(table.queryAllByRole('cell', { name: 'Feature Store' })).toHaveLength(
        featureStore === 'Managed' ? 1 : 0,
      );
      expect(table.queryAllByRole('cell', { name: 'Data Registry' })).toHaveLength(
        dataRegistry === 'Managed' ? 1 : 0,
      );
      expect(table.queryAllByRole('cell', { name: 'Feast operator' })).toHaveLength(
        sharedDataManaged ? 1 : 0,
      );
      expect(table.queryAllByRole('link', { name: 'Feast' })).toHaveLength(
        sharedDataManaged ? 1 : 0,
      );
      expect(table.queryAllByRole('cell', { name: '0.64.0' })).toHaveLength(
        sharedDataManaged ? 1 : 0,
      );
    },
  );

  describe('brand', () => {
    const renderWithBrand = (brand?: branding.PageBranding) => {
      jest.replaceProperty(branding, 'PAGE_BRANDING', brand);
      jest.replaceProperty(uiCoreConst, 'ODH_PRODUCT_NAME', brand?.appName ?? 'Build Product');
      useAppContextMock.mockReturnValue(appContext);
      useUserMock.mockReturnValue(userInfo);
      useClusterInfoMock.mockReturnValue(clusterInfo);
      useFetchDscStatusMock.mockReturnValue(dscFetchStatus);
      useWatchOperatorSubscriptionStatusMock.mockReturnValue(operatorSubscriptionFetchStatus);
      render(<AboutDialog onClose={jest.fn()} />);
      return screen.getByRole('dialog');
    };

    afterEach(() => {
      jest.restoreAllMocks();
    });

    it("should show the brand's name and logo", () => {
      const dialog = renderWithBrand(mockPageBranding());

      expect(dialog).toHaveAccessibleName('Acme AI');
      expect(screen.getByRole('heading', { name: 'Acme AI' })).toBeInTheDocument();
      expect(screen.getByRole('img', { name: 'Acme AI logo' })).toHaveAttribute(
        'src',
        '/branding/logo-light.svg?v=0123456789abcdef',
      );
    });

    it('should show the About text as text, with its line breaks', () => {
      const aboutText = 'Line one.\n\n<b>not bold</b> <img src=x onerror=alert(1)>';
      renderWithBrand(mockPageBranding({ aboutText }));

      const paragraph = screen.getByTestId('about-text');
      expect(paragraph.textContent).toBe(aboutText);
      expect(paragraph.childElementCount).toBe(0);
      expect(paragraph).toHaveStyle({ whiteSpace: 'pre-line' });
    });

    it('should show the stock logo and About text for a brand with only a name', () => {
      renderWithBrand({ appName: 'Acme AI' });

      expect(screen.getByRole('img', { name: 'Acme AI logo' })).toHaveAttribute(
        'src',
        'http://localhost/images/odh-logo-light-theme.svg',
      );
      expect(screen.getByTestId('about-text')).toHaveTextContent(
        /^Open Data Hub is an open source/,
      );
    });

    it("should show the build's name for a brand with only a logo", () => {
      expect(renderWithBrand({ logoDark: '/dark.svg' })).toHaveAccessibleName('Build Product');
      expect(screen.getByRole('img', { name: 'Build Product logo' })).toHaveAttribute(
        'src',
        '/dark.svg',
      );
    });

    it.each([undefined, mockPageBranding()])(
      'should keep every label for the brand %j',
      (brand) => {
        renderWithBrand(brand);

        expect(screen.getAllByRole('term').map((term) => term.textContent)).toEqual([
          'Open Data Hub Operator version',
          'Channel',
          'API server',
          'User type',
          'Last updated',
        ]);
        expect(screen.getByRole('heading', { name: 'About' })).toBeInTheDocument();
        expect(screen.getByRole('heading', { name: 'Installed components' })).toBeInTheDocument();
        expect(screen.getAllByRole('columnheader').map((header) => header.textContent)).toEqual([
          'ODH component',
          'Upstream component',
          'Upstream version',
        ]);
      },
    );

    it('should show the stock name, logo and About text without a brand', () => {
      expect(renderWithBrand()).toHaveAccessibleName('Build Product');
      expect(screen.getByRole('img', { name: 'Build Product logo' })).toHaveAttribute(
        'src',
        'http://localhost/images/odh-logo-light-theme.svg',
      );
      expect(screen.getByTestId('about-text')).toHaveTextContent(
        /^Open Data Hub is an open source/,
      );
    });
  });

  it('should show subscription request failures', () => {
    const subscriptionError = new Error('subscription status unavailable');
    useAppContextMock.mockReturnValue(appContext);
    useUserMock.mockReturnValue(userInfo);
    useClusterInfoMock.mockReturnValue(clusterInfo);
    useFetchDscStatusMock.mockReturnValue(dscFetchStatus);
    useWatchOperatorSubscriptionStatusMock.mockReturnValue([
      operatorSubscriptionStatus,
      false,
      subscriptionError,
      () => Promise.resolve(operatorSubscriptionStatus),
    ]);

    render(<AboutDialog onClose={jest.fn()} />);

    expect(screen.getByText('Problem loading product information')).toBeInTheDocument();
    expect(screen.getByText('subscription status unavailable')).toBeInTheDocument();
  });
});
