import * as React from 'react';
import { render, screen } from '@testing-library/react';
import type { IsAreaAvailableStatus } from '@odh-dashboard/plugin-core/areas';
import { AreaContext, SupportedArea } from '@odh-dashboard/plugin-core/areas';
import { DeploymentMode } from 'mod-arch-core';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import '@testing-library/jest-dom';
import type { ModelOverviewItem } from '~/app/types/subscriptions';
import MaaSGovernancePage from '~/app/pages/maas-governance/MaaSGovernancePage';

jest.mock('~/app/context/MaaSGovernanceContext', () => ({
  useMaaSGovernanceContext: () => mockContext,
}));

jest.mock('mod-arch-core', () => ({
  ...jest.requireActual('mod-arch-core'),
  useModularArchContext: () => ({ config: { deploymentMode: mockDeploymentMode } }),
}));

jest.mock('@odh-dashboard/internal/components/table/TableRowTitleDescription', () => ({
  __esModule: true,
  default: ({ title }: { title: React.ReactNode }) => <div>{title}</div>,
}));

const mockModel: ModelOverviewItem = {
  id: 'granite',
  namespace: 'models',
  modelDetails: { displayName: 'Granite', phase: 'Ready' },
  subscriptions: [],
  authPolicies: [],
};

const mockContext = {
  overviewLoaded: true,
  overviewRows: [mockModel],
  isEmpty: false,
  subscriptions: [],
  policies: [],
  modelRefs: [],
};

let mockDeploymentMode = DeploymentMode.Federated;

const renderOverview = ({
  modelServingAvailable = true,
  deploymentMode = DeploymentMode.Federated,
  search = '',
} = {}) => {
  mockDeploymentMode = deploymentMode;
  const area: IsAreaAvailableStatus = {
    status: modelServingAvailable,
    devFlags: null,
    featureFlags: null,
    reliantAreas: null,
    requiredComponents: null,
    requiredCapabilities: null,
  };

  render(
    <AreaContext.Provider
      value={{
        dscStatus: null,
        dsciStatus: null,
        areasStatus: { [SupportedArea.MODEL_SERVING]: area },
      }}
    >
      <MemoryRouter initialEntries={[`/maas/maas-governance/overview${search}`]}>
        <Routes>
          <Route path="/maas/maas-governance/:tab" element={<MaaSGovernancePage />} />
        </Routes>
      </MemoryRouter>
    </AreaContext.Provider>,
  );
};

const deploymentLink = 'view-model-deployments-link';

describe('MaaSGovernancePage model deployments link', () => {
  beforeEach(() => {
    mockContext.overviewRows = [mockModel];
    mockContext.isEmpty = false;
  });

  afterEach(() => {
    window.history.replaceState({}, '', '/');
  });

  it('should link from the Models view to the internal Model deployments table', () => {
    renderOverview();

    expect(screen.getByTestId('overview-table')).toBeInTheDocument();
    const link = screen.getByRole('link', {
      name: "Don't see the model you're looking for? View model deployments",
    });
    expect(link).toHaveTextContent("Don't see the model you're looking for?");
    expect(link).toHaveAttribute('href', '/ai-hub/models/deployments/internal');
  });

  it('should keep the link available when no models or governance resources are configured', () => {
    mockContext.isEmpty = true;
    mockContext.overviewRows = [];
    renderOverview();

    expect(screen.getByTestId('empty-overview-page')).toBeInTheDocument();
    expect(screen.getByTestId(deploymentLink)).toBeInTheDocument();
  });

  it('should hide the link in the Groups view', () => {
    renderOverview({ search: '?view=groups' });

    expect(screen.getByTestId('groups-table')).toBeInTheDocument();
    expect(screen.queryByTestId(deploymentLink)).not.toBeInTheDocument();
  });

  it('should hide the link in standalone mode', () => {
    renderOverview({ deploymentMode: DeploymentMode.Standalone });

    expect(screen.queryByTestId(deploymentLink)).not.toBeInTheDocument();
  });

  it('should hide the link in the MaaS Portal host', () => {
    window.history.replaceState({}, '', '/maas-portal/maas/maas-governance/overview');
    renderOverview();

    expect(screen.queryByTestId(deploymentLink)).not.toBeInTheDocument();
  });

  it('should hide the link when Model Serving is unavailable', () => {
    renderOverview({ modelServingAvailable: false });

    expect(screen.queryByTestId(deploymentLink)).not.toBeInTheDocument();
  });
});
