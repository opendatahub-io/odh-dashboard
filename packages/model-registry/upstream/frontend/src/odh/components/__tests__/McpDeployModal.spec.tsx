import * as React from 'react';
import '@testing-library/jest-dom';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import McpDeployModal from '~/odh/components/McpDeployModal';
import { createMcpDeployment, updateMcpDeployment } from '~/odh/api/mcpCatalogDeployment/service';
import useMcpImageDeployReadiness from '~/odh/hooks/useMcpImageDeployReadiness';
import { useUserInteraction } from '~/concepts/userInteraction';
import {
  McpAvailableGateway,
  McpDeployModalData,
  McpDeployReadinessReason,
  McpGatewayListener,
  McpServerDeployReadiness,
} from '~/odh/types/mcpDeploymentTypes';
import { McpGatewayFieldState } from '~/odh/utils/mcpGatewaySelection';
import { mockMcpDeployment } from '~/__mocks__/mockMcpDeployment';

jest.mock('~/odh/api/mcpCatalogDeployment/service', () => ({
  createMcpDeployment: jest.fn(),
  updateMcpDeployment: jest.fn(),
}));

jest.mock('~/odh/hooks/useMcpImageDeployReadiness', () => ({
  __esModule: true,
  default: jest.fn(),
}));

jest.mock('~/concepts/userInteraction', () => ({
  useUserInteraction: jest.fn(),
}));

jest.mock('@odh-dashboard/plugin-core', () => ({
  useExtensions: jest.fn(() => []),
  LazyCodeRefComponent: () => null,
}));

jest.mock('@odh-dashboard/internal/app/ThemeContext', () => ({
  useThemeContext: () => ({ theme: 'light' }),
}));

jest.mock('@patternfly/react-code-editor', () => ({
  Language: { yaml: 'yaml' },
  CodeEditor: ({
    code,
    onCodeChange,
    'data-testid': dataTestId,
  }: {
    code: string;
    onCodeChange: (value: string) => void;
    'data-testid'?: string;
  }) => (
    <textarea
      data-testid={dataTestId}
      value={code}
      onChange={(e) => onCodeChange(e.target.value)}
    />
  ),
}));

const mockNavigate = jest.fn();
jest.mock('react-router', () => ({
  ...jest.requireActual('react-router'),
  useNavigate: () => mockNavigate,
}));

jest.mock('~/odh/components/NamespaceSelectorFieldWrapper', () => {
  function MockNamespaceSelectorFieldWrapper({
    selectedNamespace,
    onSelect,
    isDisabled,
  }: {
    selectedNamespace: string;
    onSelect: (ns: string) => void;
    isDisabled?: boolean;
  }) {
    return (
      <button
        type="button"
        data-testid="mcp-deploy-namespace-select"
        onClick={() => onSelect('test-project')}
        disabled={isDisabled}
      >
        {selectedNamespace || 'Select a project'}
      </button>
    );
  }
  return MockNamespaceSelectorFieldWrapper;
});

const mockCreateMcpDeployment = jest.mocked(createMcpDeployment);
const mockUpdateMcpDeployment = jest.mocked(updateMcpDeployment);
const mockUseMcpImageDeployReadiness = jest.mocked(useMcpImageDeployReadiness);
const mockTrackSimpleEvent = jest.fn();
jest.mocked(useUserInteraction).mockReturnValue({
  trackFormEvent: jest.fn(),
  trackLinkEvent: jest.fn(),
  trackSimpleEvent: mockTrackSimpleEvent,
  trackPageEvent: jest.fn(),
});

const setReadiness = (
  readiness: McpServerDeployReadiness | null,
  loaded = true,
  error?: Error,
): void => {
  mockUseMcpImageDeployReadiness.mockReturnValue([readiness, loaded, error, jest.fn()]);
};

const mockDeployment = () =>
  mockMcpDeployment({
    name: 'my-server',
    namespace: 'test-project',
    uid: 'uid-1',
    creationTimestamp: '2026-01-01T00:00:00Z',
    image: 'quay.io/mcp/weather:1.2.0',
    conditions: [],
  });

const renderModal = (data?: McpDeployModalData, onDeployed?: jest.Mock, onClose = jest.fn()) =>
  render(
    <MemoryRouter>
      <McpDeployModal data={data} onClose={onClose} onDeployed={onDeployed} />
    </MemoryRouter>,
  );

describe('McpDeployModal', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    setReadiness({ gatewayRequired: false, deployable: true });
  });

  it('should disable the OCI image field for catalog deployments', () => {
    renderModal({ image: 'quay.io/mcp/weather:1.2.0', serverName: 'weather' });

    const imageInput = screen.getByTestId('mcp-deploy-oci-image-input');
    expect(imageInput).toHaveValue('quay.io/mcp/weather:1.2.0');
    expect(imageInput).toBeDisabled();
  });

  it('should leave the OCI image field editable for registry deployments', async () => {
    renderModal({
      image: 'quay.io/mcp/weather:1.2.0',
      registryServer: 'io.github.example/weather-server',
      registryVersion: '1.2.0',
      namespace: 'test-project',
    });

    const imageInput = screen.getByTestId('mcp-deploy-oci-image-input');
    expect(imageInput).toHaveValue('quay.io/mcp/weather:1.2.0');
    expect(imageInput).not.toBeDisabled();

    await userEvent.clear(imageInput);
    await userEvent.type(imageInput, 'quay.io/mcp/weather:2.0.0');
    expect(imageInput).toHaveValue('quay.io/mcp/weather:2.0.0');
  });

  it('should render a normal, editable YAML editor whether or not configuration was prefilled', async () => {
    renderModal({ image: 'quay.io/mcp/weather:1.2.0', yaml: '', serverName: 'weather' });

    const yamlEditor = screen.getByTestId('mcp-deploy-yaml-editor');
    expect(yamlEditor).toHaveValue('');

    await userEvent.type(yamlEditor, 'config:\n  port: 8080\n');
    expect(yamlEditor).toHaveValue('config:\n  port: 8080\n');
  });

  it('should disable the project selector for registry-sourced deploys', () => {
    renderModal({
      image: 'quay.io/mcp/weather:1.2.0',
      displayName: 'Weather MCP',
      registryServer: 'io.github.example/weather-server',
      registryVersion: '1.2.0',
      namespace: 'test-project',
    });

    const nsButton = screen.getByTestId('mcp-deploy-namespace-select');
    expect(nsButton).toBeDisabled();
    expect(nsButton).toHaveTextContent('test-project');
  });

  it('should forward registryServer and registryVersion when deploying from the MCP Registry flow', async () => {
    mockCreateMcpDeployment.mockReturnValue(jest.fn().mockResolvedValue(mockDeployment()));

    renderModal({
      image: 'quay.io/mcp/weather:1.2.0',
      displayName: 'Weather MCP',
      registryServer: 'io.github.example/weather-server',
      registryVersion: '1.2.0',
      namespace: 'test-project',
    });

    await userEvent.click(screen.getByTestId('modal-submit-button'));

    await waitFor(() => expect(mockCreateMcpDeployment).toHaveBeenCalled());
    const createCall = mockCreateMcpDeployment.mock.results[0].value as jest.Mock;
    expect(createCall).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        registryServer: 'io.github.example/weather-server',
        registryVersion: '1.2.0',
      }),
    );
  });

  it('should call onDeployed and navigate to the deployments page for registry-sourced deploys', async () => {
    const onDeployed = jest.fn();
    const created = mockDeployment();
    mockCreateMcpDeployment.mockReturnValue(jest.fn().mockResolvedValue(created));

    renderModal(
      {
        image: 'quay.io/mcp/weather:1.2.0',
        displayName: 'Weather MCP',
        registryServer: 'io.github.example/weather-server',
        registryVersion: '1.2.0',
        namespace: 'test-project',
      },
      onDeployed,
    );

    await userEvent.click(screen.getByTestId('modal-submit-button'));

    await waitFor(() => expect(onDeployed).toHaveBeenCalledWith(created));
    expect(mockNavigate).toHaveBeenCalledWith('/ai-hub/mcp-servers/deployments/test-project');
  });

  it('should still treat the deploy as successful if onDeployed rejects', async () => {
    const created = mockDeployment();
    mockCreateMcpDeployment.mockReturnValue(jest.fn().mockResolvedValue(created));
    const onDeployed = jest.fn().mockRejectedValue(new Error('registration failed'));
    const onClose = jest.fn();

    renderModal(
      {
        image: 'quay.io/mcp/weather:1.2.0',
        displayName: 'Weather MCP',
        registryServer: 'io.github.example/weather-server',
        registryVersion: '1.2.0',
        namespace: 'test-project',
      },
      onDeployed,
      onClose,
    );

    await userEvent.click(screen.getByTestId('modal-submit-button'));

    await waitFor(() => expect(onDeployed).toHaveBeenCalledWith(created));
    expect(onClose).toHaveBeenCalledWith(true);
    expect(mockNavigate).toHaveBeenCalledWith('/ai-hub/mcp-servers/deployments/test-project');
    expect(screen.queryByText('registration failed')).not.toBeInTheDocument();
  });

  it('should navigate to deployments page after a successful catalog deploy', async () => {
    mockCreateMcpDeployment.mockReturnValue(jest.fn().mockResolvedValue(mockDeployment()));

    renderModal({
      image: 'quay.io/mcp/weather:1.2.0',
      displayName: 'Weather MCP',
      serverName: 'weather',
    });

    await userEvent.click(screen.getByTestId('mcp-deploy-namespace-select'));
    await userEvent.click(screen.getByTestId('modal-submit-button'));

    await waitFor(() =>
      expect(mockNavigate).toHaveBeenCalledWith('/ai-hub/mcp-servers/deployments/test-project'),
    );
  });

  it('should call createMcpDeployment without registry fields for the catalog flow', async () => {
    mockCreateMcpDeployment.mockReturnValue(jest.fn().mockResolvedValue(mockDeployment()));

    renderModal({
      image: 'quay.io/mcp/weather:1.2.0',
      displayName: 'Weather MCP',
      serverName: 'weather',
    });

    await userEvent.click(screen.getByTestId('mcp-deploy-namespace-select'));
    await userEvent.click(screen.getByTestId('modal-submit-button'));

    await waitFor(() => expect(mockCreateMcpDeployment).toHaveBeenCalled());
    const createCall = mockCreateMcpDeployment.mock.results[0].value as jest.Mock;
    expect(createCall).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        serverName: 'weather',
        registryServer: undefined,
        registryVersion: undefined,
      }),
    );
  });

  it('should sync the OCI image field when data arrives after the modal has already mounted', () => {
    const onClose = jest.fn();
    const { rerender } = render(
      <MemoryRouter>
        <McpDeployModal data={undefined} onClose={onClose} isLoading />
      </MemoryRouter>,
    );

    rerender(
      <MemoryRouter>
        <McpDeployModal
          data={{ image: 'quay.io/mcp/weather:1.2.0', serverName: 'weather' }}
          onClose={onClose}
          isLoading={false}
        />
      </MemoryRouter>,
    );

    expect(screen.getByTestId('mcp-deploy-oci-image-input')).toHaveValue(
      'quay.io/mcp/weather:1.2.0',
    );
  });

  it('should sync the YAML field when data arrives after the modal has already mounted', () => {
    const onClose = jest.fn();
    const { rerender } = render(
      <MemoryRouter>
        <McpDeployModal data={undefined} onClose={onClose} isLoading />
      </MemoryRouter>,
    );

    rerender(
      <MemoryRouter>
        <McpDeployModal
          data={{
            image: 'quay.io/mcp/weather:1.2.0',
            yaml: 'config:\n  port: 8080\n',
            serverName: 'weather',
          }}
          onClose={onClose}
          isLoading={false}
        />
      </MemoryRouter>,
    );

    expect(screen.getByTestId('mcp-deploy-yaml-editor')).toHaveValue('config:\n  port: 8080\n');
  });

  it('should sync the image and yaml fields when they transition to an empty value', () => {
    const onClose = jest.fn();
    const { rerender } = render(
      <MemoryRouter>
        <McpDeployModal
          data={{
            image: 'quay.io/mcp/weather:1.2.0',
            yaml: 'config:\n  port: 8080\n',
            serverName: 'weather',
          }}
          onClose={onClose}
        />
      </MemoryRouter>,
    );

    expect(screen.getByTestId('mcp-deploy-oci-image-input')).toHaveValue(
      'quay.io/mcp/weather:1.2.0',
    );

    rerender(
      <MemoryRouter>
        <McpDeployModal data={{ image: '', yaml: '', serverName: 'weather' }} onClose={onClose} />
      </MemoryRouter>,
    );

    expect(screen.getByTestId('mcp-deploy-oci-image-input')).toHaveValue('');
    expect(screen.getByTestId('mcp-deploy-yaml-editor')).toHaveValue('');
  });

  it('should prefill empty image and yaml fields when missing from data, and leave the image field editable', () => {
    renderModal({
      image: '',
      yaml: '',
      displayName: 'Weather MCP',
      registryServer: 'io.github.example/weather-server',
      registryVersion: '1.2.0',
      namespace: 'test-project',
    });

    const imageInput = screen.getByTestId('mcp-deploy-oci-image-input') as HTMLInputElement;
    const yamlEditor = screen.getByTestId('mcp-deploy-yaml-editor') as HTMLTextAreaElement;

    expect(imageInput.value).toBe('');
    expect(yamlEditor.value).toBe('');
    // The PR's stated contract is "left empty AND user-editable" -- assert both halves
    // together so a regression that re-disables the field when it's empty (e.g. an
    // `isDisabled={!ociImageValue}` mistake) would be caught here, not just by the
    // separately-prefilled-value editability test above.
    expect(imageInput).not.toBeDisabled();
  });

  it('should show the project as a fixed, disabled field when editing an existing deployment', () => {
    renderModal({
      name: 'my-server',
      displayName: 'Weather MCP',
      image: 'quay.io/mcp/weather:1.2.0',
      namespace: 'test-project',
    });

    const nsButton = screen.getByTestId('mcp-deploy-namespace-select');
    expect(nsButton).toBeDisabled();
    expect(nsButton).toHaveTextContent('test-project');
  });

  it('should call updateMcpDeployment and close without navigating when saving an existing deployment', async () => {
    mockUpdateMcpDeployment.mockReturnValue(jest.fn().mockResolvedValue(mockDeployment()));
    const onClose = jest.fn();

    renderModal(
      {
        name: 'my-server',
        displayName: 'Weather MCP',
        image: 'quay.io/mcp/weather:1.2.0',
        yaml: '',
        namespace: 'test-project',
      },
      undefined,
      onClose,
    );

    expect(screen.getByTestId('mcp-deploy-modal-title')).toHaveTextContent(
      'Edit MCP server deployment',
    );

    await userEvent.click(screen.getByTestId('modal-submit-button'));

    await waitFor(() => expect(mockUpdateMcpDeployment).toHaveBeenCalled());
    const updateCall = mockUpdateMcpDeployment.mock.results[0].value as jest.Mock;
    expect(updateCall).toHaveBeenCalledWith(
      expect.anything(),
      'my-server',
      expect.objectContaining({
        displayName: 'Weather MCP',
        image: 'quay.io/mcp/weather:1.2.0',
        yaml: '',
      }),
    );

    expect(onClose).toHaveBeenCalledWith(true);
    expect(mockNavigate).not.toHaveBeenCalled();
    expect(mockCreateMcpDeployment).not.toHaveBeenCalled();
  });

  it('should surface an error and keep the modal open when updating an existing deployment fails', async () => {
    mockUpdateMcpDeployment.mockReturnValue(
      jest.fn().mockRejectedValue(new Error('update failed')),
    );
    const onClose = jest.fn();

    renderModal(
      {
        name: 'my-server',
        displayName: 'Weather MCP',
        image: 'quay.io/mcp/weather:1.2.0',
        namespace: 'test-project',
      },
      undefined,
      onClose,
    );

    await userEvent.click(screen.getByTestId('modal-submit-button'));

    await waitFor(() => expect(screen.getByText('update failed')).toBeInTheDocument());
    expect(onClose).not.toHaveBeenCalled();
  });

  it('should call onClose when the Cancel button is clicked', async () => {
    const onClose = jest.fn();
    renderModal({ image: 'quay.io/mcp/weather:1.2.0', serverName: 'weather' }, undefined, onClose);

    await userEvent.click(screen.getByTestId('modal-cancel-button'));

    expect(onClose).toHaveBeenCalledWith();
  });
});

const OCP_IMAGE = 'registry.redhat.io/openshift-mcp/openshift-mcp-server-rhel9:1.1';
const ocpCatalogData: McpDeployModalData = {
  image: OCP_IMAGE,
  displayName: 'OpenShift MCP',
  serverName: 'openshift-mcp-server',
  yaml: 'config:\n  port: 8080\n',
};

const listener = (name: string, hostname: string): McpGatewayListener => ({ name, hostname });
/** An extension named `<gateway>-extension` that targets the Gateway `<gateway>`. */
const gateway = (gatewayName: string, listeners: McpGatewayListener[]): McpAvailableGateway => ({
  name: `${gatewayName}-extension`,
  namespace: 'gateway-system',
  gateway: { name: gatewayName, namespace: 'gateway-system', listeners },
});
const publicAndWildcard = [
  listener('mcp', 'mcp.apps.example.com'),
  listener('mcps', '*.mcp.local'),
];

const getDeployButton = () => screen.getByTestId('modal-submit-button');

const lastCreateRequest = () => {
  const createCall = mockCreateMcpDeployment.mock.results[0].value as jest.Mock;
  return createCall.mock.calls[0][1];
};

describe('McpDeployModal MCP gateway', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockCreateMcpDeployment.mockReturnValue(jest.fn().mockResolvedValue(mockDeployment()));
  });

  it('should check readiness only once a project is selected in the catalog flow', async () => {
    setReadiness(null, false);
    renderModal(ocpCatalogData);

    expect(mockUseMcpImageDeployReadiness).toHaveBeenLastCalledWith(undefined, OCP_IMAGE);
    expect(screen.queryByTestId('mcp-deploy-gateway-readonly')).not.toBeInTheDocument();

    await userEvent.click(screen.getByTestId('mcp-deploy-namespace-select'));
    expect(mockUseMcpImageDeployReadiness).toHaveBeenLastCalledWith('test-project', OCP_IMAGE);
    expect(getDeployButton()).toBeDisabled();
  });

  it('should not check readiness when editing a deployment', () => {
    renderModal({ name: 'my-server', namespace: 'test-project', image: OCP_IMAGE });
    expect(mockUseMcpImageDeployReadiness).toHaveBeenLastCalledWith(undefined, undefined);
  });

  it('should show no gateway field and send no gatewayRef for an image that needs none', async () => {
    setReadiness({ gatewayRequired: false, deployable: true });
    renderModal({
      image: 'quay.io/mcp/weather:1.2.0',
      displayName: 'Weather',
      serverName: 'weather',
    });
    await userEvent.click(screen.getByTestId('mcp-deploy-namespace-select'));

    expect(screen.queryByText('MCP gateway')).not.toBeInTheDocument();
    await userEvent.click(getDeployButton());
    await waitFor(() => expect(mockCreateMcpDeployment).toHaveBeenCalled());
    expect(lastCreateRequest()).toEqual(expect.objectContaining({ gatewayRef: undefined }));
    expect(mockTrackSimpleEvent).not.toHaveBeenCalled();
  });

  it('should show the only Gateway read-only and send it with its only wildcard listener', async () => {
    setReadiness({
      gatewayRequired: true,
      deployable: true,
      gateways: [gateway('mcp-gateway', publicAndWildcard)],
    });
    renderModal(ocpCatalogData);
    await userEvent.click(screen.getByTestId('mcp-deploy-namespace-select'));

    expect(screen.getByTestId('mcp-deploy-gateway-readonly')).toHaveValue(
      'mcp-gateway (gateway-system)',
    );
    expect(screen.queryByTestId('mcp-deploy-listener-select')).not.toBeInTheDocument();

    await userEvent.click(getDeployButton());
    await waitFor(() => expect(mockCreateMcpDeployment).toHaveBeenCalled());
    expect(lastCreateRequest()).toEqual(
      expect.objectContaining({
        yaml: 'config:\n  port: 8080\n',
        gatewayRef: {
          extensionName: 'mcp-gateway-extension',
          extensionNamespace: 'gateway-system',
          listener: 'mcps',
        },
      }),
    );
    expect(mockTrackSimpleEvent).toHaveBeenCalledTimes(1);
    expect(mockTrackSimpleEvent).toHaveBeenCalledWith('MCP Deploy Gateway State Viewed', {
      state: McpGatewayFieldState.SINGLE,
      reason: undefined,
      gatewayCount: 1,
      source: 'catalog',
    });
  });

  it('should hide the listener select when the only gateway has one listener', async () => {
    setReadiness({
      gatewayRequired: true,
      deployable: true,
      gateways: [gateway('mcp-gateway', [listener('mcps', '*.mcp.local')])],
    });
    renderModal(ocpCatalogData);
    await userEvent.click(screen.getByTestId('mcp-deploy-namespace-select'));

    expect(screen.queryByTestId('mcp-deploy-listener-select')).not.toBeInTheDocument();
    expect(getDeployButton()).toBeEnabled();
  });

  it('should require picking a listener when no single wildcard listener can be preselected', async () => {
    setReadiness({
      gatewayRequired: true,
      deployable: true,
      gateways: [
        gateway('mcp-gateway', [
          listener('team-a', '*.a.mcp.local'),
          listener('team-b', '*.b.mcp.local'),
        ]),
      ],
    });
    renderModal(ocpCatalogData);
    await userEvent.click(screen.getByTestId('mcp-deploy-namespace-select'));

    expect(getDeployButton()).toBeDisabled();
    expect(screen.getByTestId('mcp-deploy-listener-helper-text')).toHaveTextContent(
      "The listener on this gateway that the MCP server's route attaches to.",
    );
    await userEvent.click(screen.getByTestId('mcp-deploy-listener-select'));
    await userEvent.click(await screen.findByRole('option', { name: /team-b/ }));
    expect(getDeployButton()).toBeEnabled();

    await userEvent.click(getDeployButton());
    await waitFor(() => expect(mockCreateMcpDeployment).toHaveBeenCalled());
    expect(lastCreateRequest().gatewayRef).toEqual(expect.objectContaining({ listener: 'team-b' }));
  });

  it('should require picking one of several gateways', async () => {
    setReadiness({
      gatewayRequired: true,
      deployable: true,
      gateways: [
        gateway('mcp-gateway-prod', [listener('mcps', '*.mcp.local')]),
        gateway('mcp-gateway-dev', publicAndWildcard),
      ],
    });
    renderModal(ocpCatalogData);
    await userEvent.click(screen.getByTestId('mcp-deploy-namespace-select'));

    expect(getDeployButton()).toBeDisabled();
    expect(screen.queryByTestId('mcp-deploy-listener-select')).not.toBeInTheDocument();

    await userEvent.click(screen.getByTestId('mcp-deploy-gateway-select'));
    expect(
      await screen.findAllByText('Namespace: gateway-system · Listener: mcps (*.mcp.local)'),
    ).toHaveLength(2);
    await userEvent.click(screen.getByRole('option', { name: /mcp-gateway-dev/ }));

    expect(screen.getByTestId('mcp-deploy-gateway-select')).toHaveTextContent('mcp-gateway-dev');
    expect(screen.queryByTestId('mcp-deploy-listener-select')).not.toBeInTheDocument();
    await userEvent.click(getDeployButton());
    await waitFor(() => expect(mockCreateMcpDeployment).toHaveBeenCalled());
    expect(lastCreateRequest().gatewayRef).toEqual({
      extensionName: 'mcp-gateway-dev-extension',
      extensionNamespace: 'gateway-system',
      listener: 'mcps',
    });
    expect(mockTrackSimpleEvent).toHaveBeenCalledWith(
      'MCP Deploy Gateway State Viewed',
      expect.objectContaining({ state: McpGatewayFieldState.MULTIPLE, gatewayCount: 2 }),
    );
  });

  it.each([
    [
      McpDeployReadinessReason.NO_GATEWAY_AVAILABLE,
      'No MCP gateway available on this cluster',
      'Contact a cluster administrator to make an MCP gateway available.',
    ],
    [
      McpDeployReadinessReason.OPERATOR_NOT_READY,
      'MCP lifecycle operator is not ready',
      'Try again later or contact your cluster administrator.',
    ],
  ])('should block Deploy and explain why for %s', async (reason, value, helper) => {
    setReadiness({ gatewayRequired: true, deployable: false, reason });
    renderModal(ocpCatalogData);
    await userEvent.click(screen.getByTestId('mcp-deploy-namespace-select'));

    expect(screen.getByTestId('mcp-deploy-gateway-unavailable')).toHaveValue(value);
    expect(screen.getByTestId('mcp-deploy-gateway-helper-text')).toHaveTextContent(helper);
    expect(screen.getByTestId('mcp-deploy-gateway-docs-link')).toHaveTextContent(
      'How to set up an MCP gateway',
    );
    expect(getDeployButton()).toBeDisabled();
    expect(mockTrackSimpleEvent).toHaveBeenCalledWith('MCP Deploy Gateway State Viewed', {
      state: McpGatewayFieldState.UNAVAILABLE,
      reason,
      gatewayCount: 0,
      source: 'catalog',
    });
  });

  it('should block Deploy when the readiness check fails', async () => {
    setReadiness(null, false, new Error('Forbidden'));
    renderModal(ocpCatalogData);
    await userEvent.click(screen.getByTestId('mcp-deploy-namespace-select'));

    expect(screen.getByTestId('mcp-deploy-gateway-unavailable')).toHaveValue(
      'Unable to check MCP gateway availability',
    );
    expect(screen.queryByTestId('mcp-deploy-gateway-docs-link')).not.toBeInTheDocument();
    expect(getDeployButton()).toBeDisabled();
  });

  it('should send the gateway selection from the registry flow', async () => {
    setReadiness({
      gatewayRequired: true,
      deployable: true,
      gateways: [gateway('mcp-gateway', [listener('mcps', '*.mcp.local')])],
    });
    renderModal({
      image: OCP_IMAGE,
      displayName: 'OpenShift MCP',
      registryServer: 'io.example/openshift',
      registryVersion: '1.0.0',
      namespace: 'test-project',
    });

    expect(mockUseMcpImageDeployReadiness).toHaveBeenLastCalledWith('test-project', OCP_IMAGE);
    await userEvent.click(getDeployButton());
    await waitFor(() => expect(mockCreateMcpDeployment).toHaveBeenCalled());
    expect(lastCreateRequest()).toEqual(
      expect.objectContaining({
        registryServer: 'io.example/openshift',
        gatewayRef: {
          extensionName: 'mcp-gateway-extension',
          extensionNamespace: 'gateway-system',
          listener: 'mcps',
        },
      }),
    );
    expect(mockTrackSimpleEvent).toHaveBeenCalledWith(
      'MCP Deploy Gateway State Viewed',
      expect.objectContaining({ source: 'registry' }),
    );
  });

  it('should check the typed image in the registry flow once typing stops', async () => {
    setReadiness({ gatewayRequired: false, deployable: true });
    renderModal({
      image: '',
      displayName: 'OpenShift MCP',
      registryServer: 'io.example/openshift',
      registryVersion: '1.0.0',
      namespace: 'test-project',
    });

    await userEvent.type(screen.getByTestId('mcp-deploy-oci-image-input'), OCP_IMAGE);
    expect(getDeployButton()).toBeDisabled();
    await waitFor(() =>
      expect(mockUseMcpImageDeployReadiness).toHaveBeenLastCalledWith('test-project', OCP_IMAGE),
    );
    await waitFor(() => expect(getDeployButton()).toBeEnabled());
  });
});
