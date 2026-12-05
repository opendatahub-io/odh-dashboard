import * as React from 'react';
import '@testing-library/jest-dom';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { useResolvedExtensions } from '@odh-dashboard/plugin-core';
import type { UserInteractionAPI } from '~/concepts/userInteraction';
import McpRegistryServerDeployAction from '~/odh/components/McpRegistryServerDeployAction';
import type { UserInteractionProviderProps } from '~/odh/extension-points';
import useMcpImageDeployReadiness from '~/odh/hooks/useMcpImageDeployReadiness';
import useMcpServerDeployAvailable from '~/odh/hooks/useMcpServerDeployAvailable';
import { McpDeployTrackingEvent } from '~/odh/tracking/mcpDeployTracking';
import { type McpDeployModalData } from '~/odh/types/mcpDeploymentTypes';
import { mockMcpGatedDeployReadiness } from '~/__mocks__/mockMcpDeployment';

// The modal and the gateway hook are real here: the event has to cross from the hook to the
// provider that the action mounts.
jest.mock('@odh-dashboard/plugin-core', () => ({
  useResolvedExtensions: jest.fn(),
}));

jest.mock('~/odh/hooks/useMcpServerDeployAvailable', () => ({
  __esModule: true,
  default: jest.fn(),
}));

jest.mock('~/odh/hooks/useMcpImageDeployReadiness', () => ({
  __esModule: true,
  default: jest.fn(),
}));

jest.mock('~/odh/api/mcpCatalogDeployment/service', () => ({
  createMcpDeployment: jest.fn(),
  updateMcpDeployment: jest.fn(),
}));

jest.mock('@odh-dashboard/ui-core', () => ({
  ...jest.requireActual('@odh-dashboard/ui-core'),
  useThemeContext: () => ({ theme: 'light' }),
}));

jest.mock('@patternfly/react-code-editor', () => ({
  Language: { yaml: 'yaml' },
  CodeEditor: () => null,
}));

jest.mock('~/odh/components/NamespaceSelectorFieldWrapper', () => ({
  __esModule: true,
  default: () => null,
}));

const mockUseResolvedExtensions = jest.mocked(useResolvedExtensions);
const mockTrackSimpleEvent = jest.fn();

const trackingApi: UserInteractionAPI = {
  trackFormEvent: jest.fn(),
  trackLinkEvent: jest.fn(),
  trackSimpleEvent: mockTrackSimpleEvent,
  trackPageEvent: jest.fn(),
};

const TrackingProvider: React.FC<UserInteractionProviderProps> = ({ children }) => (
  <>{children(trackingApi)}</>
);

const deployData: McpDeployModalData = {
  registryServer: 'io.example/openshift-mcp-server',
  registryVersion: '1.0.0',
  displayName: 'OpenShift MCP - 1.0.0',
  namespace: 'test-project',
  image: 'registry.redhat.io/openshift-mcp/openshift-mcp-server-rhel9:1.0',
};

const openDeployModal = async () => {
  render(
    <MemoryRouter>
      <McpRegistryServerDeployAction deployData={deployData} />
    </MemoryRouter>,
  );
  await userEvent.click(screen.getByTestId('mcp-registry-deploy-action-button'));
  await screen.findByTestId('mcp-deploy-gateway-select');
};

describe('McpRegistryServerDeployAction tracking', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(useMcpServerDeployAvailable).mockReturnValue({ available: true, loaded: true });
    jest
      .mocked(useMcpImageDeployReadiness)
      .mockReturnValue([mockMcpGatedDeployReadiness(), true, undefined, jest.fn()]);
  });

  it('should send the gateway state event with source registry to the tracking provider', async () => {
    mockUseResolvedExtensions.mockReturnValue([
      [
        {
          type: 'model-registry.tracking/provider',
          uid: 'tracking',
          pluginName: 'test',
          properties: { component: { default: TrackingProvider } },
          flags: {},
        } as never,
      ],
      true,
      [],
    ]);

    await openDeployModal();

    await waitFor(() =>
      expect(mockTrackSimpleEvent).toHaveBeenCalledWith(
        McpDeployTrackingEvent.GATEWAY_STATE_VIEWED,
        { state: 'single', reason: undefined, gatewayCount: 1, source: 'registry' },
      ),
    );
    expect(mockTrackSimpleEvent).toHaveBeenCalledTimes(1);
  });

  it('should still open the deploy modal when no tracking provider is registered', async () => {
    mockUseResolvedExtensions.mockReturnValue([[], true, []]);

    await openDeployModal();

    expect(mockTrackSimpleEvent).not.toHaveBeenCalled();
  });
});
