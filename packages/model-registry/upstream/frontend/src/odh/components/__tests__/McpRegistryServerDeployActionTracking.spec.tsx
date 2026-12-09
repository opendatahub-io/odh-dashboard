import * as React from 'react';
import '@testing-library/jest-dom';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import type { LoadedExtension, ResolvedExtension } from '@openshift/dynamic-plugin-sdk';
import { useResolvedExtensions } from '@odh-dashboard/plugin-core';
import type { UserInteractionAPI } from '~/concepts/userInteraction';
import McpRegistryServerDeployAction from '~/odh/components/McpRegistryServerDeployAction';
import type {
  UserInteractionProviderExtension,
  UserInteractionProviderProps,
} from '~/odh/extension-points';
import useMcpImageDeployReadiness from '~/odh/hooks/useMcpImageDeployReadiness';
import useMcpServerDeployAvailable from '~/odh/hooks/useMcpServerDeployAvailable';
import { McpDeployTrackingEvent } from '~/odh/tracking/mcpDeployTracking';
import { McpDeployReadinessReason, type McpDeployModalData } from '~/odh/types/mcpDeploymentTypes';
import {
  mockMcpGatedDeployReadiness,
  mockMcpNoGatewayDeployReadiness,
} from '~/__mocks__/mockMcpDeployReadiness';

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

const trackingExtension: LoadedExtension<ResolvedExtension<UserInteractionProviderExtension>> = {
  type: 'model-registry.tracking/provider',
  uid: 'tracking',
  pluginName: 'test',
  properties: { component: { default: TrackingProvider } },
  flags: {},
};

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
    mockUseResolvedExtensions.mockReturnValue([[trackingExtension], true, []]);

    await openDeployModal();

    await waitFor(() =>
      expect(mockTrackSimpleEvent).toHaveBeenCalledWith(
        McpDeployTrackingEvent.GATEWAY_STATE_VIEWED,
        { state: 'single', reason: undefined, gatewayCount: 1, source: 'registry' },
      ),
    );
    expect(mockTrackSimpleEvent).toHaveBeenCalledTimes(1);
  });

  it('should keep an open modal and what was typed in it when the tracking provider resolves', async () => {
    // A new element each time: React skips an element it has rendered before.
    const ui = () => (
      <MemoryRouter>
        <McpRegistryServerDeployAction deployData={deployData} />
      </MemoryRouter>
    );
    mockUseResolvedExtensions.mockReturnValue([[], false, []]);
    const view = render(ui());
    await userEvent.click(screen.getByTestId('mcp-registry-deploy-action-button'));
    const image = await screen.findByTestId('mcp-deploy-oci-image-input');
    await userEvent.type(image, '-typed');

    mockUseResolvedExtensions.mockReturnValue([[trackingExtension], true, []]);
    view.rerender(ui());

    expect(screen.getByTestId('mcp-deploy-oci-image-input')).toBe(image);
    expect(image).toHaveValue(`${deployData.image}-typed`);
    expect(mockTrackSimpleEvent).not.toHaveBeenCalled();

    // What the modal reports from now on goes to the provider.
    jest
      .mocked(useMcpImageDeployReadiness)
      .mockReturnValue([mockMcpNoGatewayDeployReadiness(), true, undefined, jest.fn()]);
    view.rerender(ui());

    await waitFor(() =>
      expect(mockTrackSimpleEvent).toHaveBeenCalledWith(
        McpDeployTrackingEvent.GATEWAY_STATE_VIEWED,
        {
          state: 'unavailable',
          reason: McpDeployReadinessReason.NO_GATEWAY_AVAILABLE,
          gatewayCount: 0,
          source: 'registry',
        },
      ),
    );
  });

  it('should render a tracking provider that builds a new API on every render once and still send it the event', async () => {
    const providerRendered = jest.fn();
    const UnstableProvider: React.FC<UserInteractionProviderProps> = ({ children }) => {
      providerRendered();
      if (providerRendered.mock.calls.length > 10) {
        throw new Error('The tracking provider keeps being rendered again.');
      }
      return <>{children({ ...trackingApi })}</>;
    };
    mockUseResolvedExtensions.mockReturnValue([
      [{ ...trackingExtension, properties: { component: { default: UnstableProvider } } }],
      true,
      [],
    ]);

    await openDeployModal();

    await waitFor(() => expect(mockTrackSimpleEvent).toHaveBeenCalledTimes(1));
    expect(providerRendered).toHaveBeenCalledTimes(1);
  });

  it('should still open the deploy modal when no tracking provider is registered', async () => {
    mockUseResolvedExtensions.mockReturnValue([[], true, []]);

    await openDeployModal();

    expect(mockTrackSimpleEvent).not.toHaveBeenCalled();
  });
});
