import * as React from 'react';
import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import type { McpServer } from '~/app/mcpServerCatalogTypes';
import type { MCPServerCR } from '~/odh/types/mcpDeploymentTypes';
import McpServerDeployAction from '~/odh/components/McpServerDeployAction';
import McpDeployModal from '~/odh/components/McpDeployModal';
import useMcpServerDeployAvailable from '~/odh/hooks/useMcpServerDeployAvailable';
import useMcpServerConverter from '~/odh/hooks/useMcpServerConverter';

jest.mock('~/odh/hooks/useMcpServerDeployAvailable', () => ({
  __esModule: true,
  default: jest.fn(),
}));

jest.mock('~/odh/hooks/useMcpServerConverter', () => ({
  __esModule: true,
  default: jest.fn(),
}));

jest.mock('~/odh/components/McpDeployModal', () => ({
  __esModule: true,
  default: jest.fn(() => <div data-testid="mcp-deploy-modal-stub" />),
}));

const mockUseMcpServerDeployAvailable = jest.mocked(useMcpServerDeployAvailable);
const mockUseMcpServerConverter = jest.mocked(useMcpServerConverter);
const mockMcpDeployModal = jest.mocked(McpDeployModal);

const server = {
  id: '4',
  name: 'com.redhat/openshift-mcp-server',
  artifacts: [{ uri: 'oci://registry.redhat.io/openshift-mcp/openshift-mcp-server-rhel9:1.0' }],
} as unknown as McpServer;

const mcpServer: MCPServerCR = {
  apiVersion: 'mcp.x-k8s.io/v1beta1',
  kind: 'MCPServer',
  metadata: { name: 'openshift-mcp-server' },
  spec: {
    source: { type: 'ContainerImage', containerImage: { ref: 'quay.io/mcp/openshift:1.0' } },
    config: { port: 8080 },
  },
};

const renderAction = (serverData: McpServer | null = server) =>
  render(
    <MemoryRouter initialEntries={['/ai-hub/mcp-servers/catalog/4']}>
      <Routes>
        <Route
          path="/ai-hub/mcp-servers/catalog/:serverId"
          element={<McpServerDeployAction server={{ data: serverData }} />}
        />
      </Routes>
    </MemoryRouter>,
  );

const getButton = () => screen.getByTestId('mcp-deploy-button');

describe('McpServerDeployAction', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUseMcpServerDeployAvailable.mockReturnValue({ available: true, loaded: true });
    mockUseMcpServerConverter.mockReturnValue([null, false, undefined]);
  });

  it('should pass the server id from the route to the converter hook', () => {
    renderAction();
    expect(mockUseMcpServerConverter).toHaveBeenCalledWith('4');
  });

  it('should render nothing when the server has no deployable artifact', () => {
    renderAction({ ...server, artifacts: [] });
    expect(screen.queryByTestId('mcp-deploy-button')).not.toBeInTheDocument();
  });

  it('should open the deploy modal when MCP Lifecycle is available, even for a server that requires a gateway', async () => {
    renderAction();

    expect(getButton()).not.toHaveAttribute('aria-disabled', 'true');
    await userEvent.click(getButton());
    expect(screen.getByTestId('mcp-deploy-modal-stub')).toBeInTheDocument();
  });

  it('should pass the catalog prerequisites and version to the deploy modal', async () => {
    const prerequisites = {
      serviceAccount: { required: true, suggestedName: 'mcp-viewer' },
    };
    mockUseMcpServerConverter.mockReturnValue([{ mcpServer }, true, undefined]);
    renderAction({ ...server, version: '0.4.0', runtimeMetadata: { prerequisites } });

    await userEvent.click(getButton());
    const props = mockMcpDeployModal.mock.calls[mockMcpDeployModal.mock.calls.length - 1][0];
    expect(props.data).toEqual(
      expect.objectContaining({ image: 'quay.io/mcp/openshift:1.0', catalogVersion: '0.4.0' }),
    );
    expect(props.prerequisites).toBe(prerequisites);
  });

  it('should pass the variables the BFF merged to the deploy modal with the prerequisites', async () => {
    const environmentVariables = [
      { name: 'FEAST_MCP_TIMEOUT', description: 'Timeout', required: false },
    ];
    const serviceAccount = { required: true, suggestedName: 'mcp-viewer' };
    mockUseMcpServerConverter.mockReturnValue([
      { mcpServer, environmentVariables },
      true,
      undefined,
    ]);
    renderAction({
      ...server,
      runtimeMetadata: {
        prerequisites: {
          serviceAccount,
          environmentVariables: [{ name: 'ONLY_IN_THE_ENTRY', description: 'Replaced' }],
        },
      },
    });

    await userEvent.click(getButton());
    const props = mockMcpDeployModal.mock.calls[mockMcpDeployModal.mock.calls.length - 1][0];
    expect(props.prerequisites).toEqual({ serviceAccount, environmentVariables });
  });

  it('should block Deploy with a tooltip when MCP Lifecycle is not available', async () => {
    mockUseMcpServerDeployAvailable.mockReturnValue({ available: false, loaded: true });
    renderAction();

    expect(getButton()).toHaveAttribute('aria-disabled', 'true');
    await userEvent.hover(getButton());
    expect(
      await screen.findByText('The MCP lifecycle operator is not available on this cluster.'),
    ).toBeInTheDocument();
    await userEvent.click(getButton());
    expect(screen.queryByTestId('mcp-deploy-modal-stub')).not.toBeInTheDocument();
  });

  it('should show a loading state while MCP Lifecycle availability loads', () => {
    mockUseMcpServerDeployAvailable.mockReturnValue({ available: false, loaded: false });
    renderAction();

    expect(getButton()).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByRole('progressbar')).toBeInTheDocument();
  });
});
