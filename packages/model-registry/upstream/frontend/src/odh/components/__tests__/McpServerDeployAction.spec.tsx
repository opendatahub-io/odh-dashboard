import * as React from 'react';
import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import type { McpEnvVarMetadata, McpPrerequisites, McpServer } from '~/app/mcpServerCatalogTypes';
import McpServerDeployAction from '~/odh/components/McpServerDeployAction';
import McpDeployModal from '~/odh/components/McpDeployModal';
import useMcpServerDeployAvailable from '~/odh/hooks/useMcpServerDeployAvailable';
import useMcpServerConverter from '~/odh/hooks/useMcpServerConverter';
import { mockMcpServerCR } from '~/__mocks__/mockMcpDeployment';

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

const mcpServer = mockMcpServerCR();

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

  it('should pass the catalog version to the deploy modal', async () => {
    mockUseMcpServerConverter.mockReturnValue([{ mcpServer: mockMcpServerCR() }, true, undefined]);
    renderAction({ ...server, version: '0.4.0' });

    await userEvent.click(getButton());
    expect(jest.mocked(McpDeployModal).mock.lastCall?.[0].data).toEqual(
      expect.objectContaining({
        image: 'ghcr.io/kubernetes/mcp-server:latest',
        catalogVersion: '0.4.0',
      }),
    );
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

  const serviceAccount = { required: true, suggestedName: 'mcp-viewer' };
  const secrets = [{ name: 'db-credentials', description: 'Credentials' }];
  const timeout = [{ name: 'FEAST_MCP_TIMEOUT', description: 'Timeout', required: false }];
  const url = [{ name: 'FEAST_URL', description: 'Address', required: true }];
  const dbUser = [{ name: 'DB_USER', description: 'From the entry', required: true }];

  it.each<
    [string, McpPrerequisites | undefined, McpEnvVarMetadata[] | undefined, McpPrerequisites]
  >([
    [
      'the variables the BFF merged, with the prerequisites',
      {
        serviceAccount,
        environmentVariables: [{ name: 'ONLY_IN_THE_ENTRY', description: 'Replaced' }],
      },
      timeout,
      { serviceAccount, environmentVariables: timeout },
    ],
    [
      'the variables of a server that has no prerequisites',
      undefined,
      url,
      { environmentVariables: url },
    ],
    [
      'no variables when a Secret or ConfigMap supplies them all',
      { secrets, environmentVariables: dbUser },
      [],
      { secrets, environmentVariables: [] },
    ],
    [
      "no variables, not the entry's, when the BFF gave no valid list",
      { secrets, environmentVariables: dbUser },
      undefined,
      { secrets, environmentVariables: undefined },
    ],
  ])(
    'should pass the deploy modal %s',
    async (_name, prerequisites, environmentVariables, expected) => {
      mockUseMcpServerConverter.mockReturnValue([
        { mcpServer, environmentVariables },
        true,
        undefined,
      ]);
      renderAction(prerequisites ? { ...server, runtimeMetadata: { prerequisites } } : server);

      await userEvent.click(getButton());
      const props = mockMcpDeployModal.mock.calls[mockMcpDeployModal.mock.calls.length - 1][0];
      expect(props.prerequisites).toEqual(expected);
    },
  );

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
