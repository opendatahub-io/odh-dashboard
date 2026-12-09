import * as React from 'react';
import '@testing-library/jest-dom';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import McpDeployModal from '~/odh/components/McpDeployModal';
import { createMcpDeployment, updateMcpDeployment } from '~/odh/api/mcpCatalogDeployment/service';
import McpGatewayField from '~/odh/components/McpGatewayField';
import useMcpDeployGateway from '~/odh/hooks/useMcpDeployGateway';
import useMcpDeployPrerequisitesStatus from '~/odh/components/mcpDeployPrerequisites/useMcpDeployPrerequisitesStatus';
import {
  McpAccessState,
  McpDeployModalData,
  McpDeployPrerequisitesStatus,
  McpDeployReadinessReason,
  McpDeploymentCreateRequest,
  McpPrerequisiteState,
} from '~/odh/types/mcpDeploymentTypes';
import { McpGatewayState } from '~/odh/utils/mcpGatewaySelection';
import {
  mockMariadbMcpPrerequisites,
  mockMcpDeployment,
  mockMcpDeployPrerequisitesStatus,
  mockMcpPrerequisiteConfigMap,
  mockMcpPrerequisiteSecret,
} from '~/__mocks__/mockMcpDeployment';
import { mockMcpAvailableGateway } from '~/__mocks__/mockMcpDeployReadiness';
import type { McpPrerequisites } from '~/app/mcpServerCatalogTypes';

jest.mock('~/odh/api/mcpCatalogDeployment/service', () => ({
  createMcpDeployment: jest.fn(),
  updateMcpDeployment: jest.fn(),
}));

jest.mock('~/odh/hooks/useMcpDeployGateway', () => ({
  __esModule: true,
  default: jest.fn(),
}));

jest.mock('~/odh/components/mcpDeployPrerequisites/useMcpDeployPrerequisitesStatus', () => ({
  __esModule: true,
  default: jest.fn(),
}));

jest.mock('~/odh/components/McpGatewayField', () => ({
  __esModule: true,
  default: jest.fn(() => null),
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

jest.mock('~/odh/components/mcpDeployProgress/useMcpDeploymentProgress', () => ({
  __esModule: true,
  default: (created?: unknown) => ({
    deployment: created,
    details: undefined,
    timedOut: false,
    readFailure: undefined,
  }),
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
const mockUseMcpDeployGateway = jest.mocked(useMcpDeployGateway);
const mockMcpGatewayField = jest.mocked(McpGatewayField);
const mockSelectGateway = jest.fn();
const mockRefreshGateway = jest.fn();

const setGatewayState = (state: McpGatewayState): void => {
  mockUseMcpDeployGateway.mockReturnValue({
    state,
    select: mockSelectGateway,
    refresh: mockRefreshGateway,
  });
};

const mockUseMcpDeployPrerequisitesStatus = jest.mocked(useMcpDeployPrerequisitesStatus);
const mockRefreshPrerequisites = jest.fn();
/** No status and no error is a check that has not answered; an error is a check that failed. */
const setPrerequisitesStatus = (status?: McpDeployPrerequisitesStatus, error?: Error) =>
  mockUseMcpDeployPrerequisitesStatus.mockReturnValue([
    status ?? null,
    !!status,
    error,
    mockRefreshPrerequisites,
  ]);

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

const modalWithPrerequisites = (
  data: McpDeployModalData,
  prerequisites: McpPrerequisites,
  onClose = jest.fn(),
): React.ReactElement => (
  <MemoryRouter>
    <McpDeployModal data={data} prerequisites={prerequisites} onClose={onClose} />
  </MemoryRouter>
);

const renderModalWithPrerequisites = (
  data: McpDeployModalData,
  prerequisites: McpPrerequisites,
  onClose?: jest.Mock,
): ReturnType<typeof render> => render(modalWithPrerequisites(data, prerequisites, onClose));

const OPENSHIFT_MCP_IMAGE =
  'registry.redhat.io/openshift-mcp-tech-preview/openshift-mcp-server-rhel9:0.4';

describe('McpDeployModal', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    setGatewayState({ type: 'not-applicable' });
    setPrerequisitesStatus(undefined);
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

  describe('placeholder values left in the YAML', () => {
    const withPlaceholders = (yaml: string): McpDeployModalData => ({
      image: 'quay.io/mcp/weather:1.2.0',
      displayName: 'Weather MCP',
      registryServer: 'io.github.example/weather-server',
      namespace: 'test-project',
      yaml,
    });

    it('should block Deploy and name the variables that still hold a placeholder', () => {
      renderModal(
        withPlaceholders(
          'config:\n  port: 8080\n  env:\n    - name: HOST\n      value: <HOST>\n    - name: MODE\n      value: <MODE>\n    - name: LEVEL\n      value: info\n',
        ),
      );

      expect(screen.getByTestId('modal-submit-button')).toBeDisabled();
      expect(screen.getByTestId('mcp-deploy-yaml-placeholders')).toHaveTextContent(
        'These variables still have a placeholder in the YAML: HOST, MODE.',
      );
    });

    it('should allow Deploy once the placeholder is replaced and typing has stopped', async () => {
      renderModal(
        withPlaceholders('config:\n  port: 8080\n  env:\n    - name: HOST\n      value: <HOST>\n'),
      );

      expect(screen.getByTestId('mcp-deploy-yaml-placeholders')).toHaveTextContent(
        'Replace the placeholder values to deploy',
      );

      fireEvent.change(screen.getByTestId('mcp-deploy-yaml-editor'), {
        target: {
          value: 'config:\n  port: 8080\n  env:\n    - name: HOST\n      value: 0.0.0.0\n',
        },
      });

      await waitFor(() =>
        expect(screen.queryByTestId('mcp-deploy-yaml-placeholders')).not.toBeInTheDocument(),
      );
      expect(screen.getByTestId('modal-submit-button')).toBeEnabled();
    });

    it('should not deploy a placeholder typed just before the click', async () => {
      renderModal(withPlaceholders('config:\n  port: 8080\n'));
      expect(screen.getByTestId('modal-submit-button')).toBeEnabled();

      fireEvent.change(screen.getByTestId('mcp-deploy-yaml-editor'), {
        target: { value: 'config:\n  env:\n    - name: HOST\n      value: <HOST>\n' },
      });
      fireEvent.click(screen.getByTestId('modal-submit-button'));

      expect(mockCreateMcpDeployment).not.toHaveBeenCalled();
      expect(screen.getByTestId('mcp-deploy-yaml-placeholders')).toHaveTextContent('HOST');
    });

    it('should block Deploy for a placeholder in YAML that arrives after the modal has mounted', async () => {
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
              yaml: 'config:\n  env:\n    - name: HOST\n      value: <HOST>\n',
              serverName: 'weather',
            }}
            onClose={onClose}
            isLoading={false}
          />
        </MemoryRouter>,
      );
      await userEvent.click(screen.getByTestId('mcp-deploy-namespace-select'));
      await userEvent.type(screen.getByTestId('mcp-deploy-name'), 'Weather MCP');

      expect(screen.getByTestId('mcp-deploy-yaml-placeholders')).toHaveTextContent(
        'These variables still have a placeholder in the YAML: HOST.',
      );
      expect(screen.getByTestId('modal-submit-button')).toBeDisabled();
    });

    it('should not block Deploy while the YAML cannot be read', () => {
      renderModal(withPlaceholders('config:\n  env: [\n'));

      expect(screen.queryByTestId('mcp-deploy-yaml-placeholders')).not.toBeInTheDocument();
      expect(screen.getByTestId('modal-submit-button')).toBeEnabled();
    });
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

  it('should call onDeployed and show the deploy progress for registry-sourced deploys', async () => {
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
    expect(await screen.findByTestId('mcp-deploy-progress')).toBeInTheDocument();
    expect(screen.getByTestId('mcp-deploy-view-deployments-button')).toHaveAttribute(
      'href',
      '/ai-hub/mcp-servers/deployments/test-project',
    );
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
    expect(await screen.findByTestId('mcp-deploy-progress')).toBeInTheDocument();
    expect(screen.queryByText('registration failed')).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();

    await userEvent.click(screen.getByTestId('mcp-deploy-view-deployments-button'));
    expect(onClose).toHaveBeenCalledWith(true);
  });

  it('should follow the server after a successful catalog deploy and let the user leave', async () => {
    mockCreateMcpDeployment.mockReturnValue(jest.fn().mockResolvedValue(mockDeployment()));
    const onClose = jest.fn();

    renderModal(
      { image: 'quay.io/mcp/weather:1.2.0', displayName: 'Weather MCP', serverName: 'weather' },
      undefined,
      onClose,
    );

    await userEvent.click(screen.getByTestId('mcp-deploy-namespace-select'));
    await userEvent.click(screen.getByTestId('modal-submit-button'));

    expect(await screen.findByTestId('mcp-deploy-progress-note')).toBeInTheDocument();
    expect(screen.getByTestId('mcp-deploy-modal-title')).toHaveTextContent('Deploying MCP server');
    expect(screen.getByTestId('mcp-deploy-substep-server')).toHaveTextContent(
      'MCP server: my-server',
    );
    expect(screen.queryByTestId('modal-submit-button')).not.toBeInTheDocument();
    expect(screen.getByTestId('mcp-deploy-view-deployments-button')).toHaveAttribute(
      'href',
      '/ai-hub/mcp-servers/deployments/test-project',
    );

    await userEvent.click(screen.getByTestId('mcp-deploy-close-button'));
    expect(onClose).toHaveBeenCalledWith(true);
  });

  it('should say a catalog deploy is complete, with the catalog version', async () => {
    mockCreateMcpDeployment.mockReturnValue(
      jest.fn().mockResolvedValue(mockMcpDeployment({ namespace: 'test-project' })),
    );

    renderModal({
      image: 'quay.io/mcp/weather:1.2.0',
      displayName: 'Weather MCP',
      serverName: 'weather',
      catalogVersion: '0.4.0',
    });

    await userEvent.click(screen.getByTestId('mcp-deploy-namespace-select'));
    await userEvent.click(screen.getByTestId('modal-submit-button'));

    expect(await screen.findByTestId('mcp-deploy-complete-alert')).toHaveTextContent(
      'Your MCP server was deployed with the default catalog version.',
    );
    expect(screen.getByTestId('mcp-deploy-modal-title')).toHaveTextContent('Deployment complete');
    expect(screen.getByTestId('mcp-deploy-complete-version')).toHaveTextContent('Version: 0.4.0');
  });

  it('should say a registry deploy is complete, with the registry version', async () => {
    mockCreateMcpDeployment.mockReturnValue(
      jest.fn().mockResolvedValue(mockMcpDeployment({ namespace: 'test-project' })),
    );

    renderModal({
      image: 'quay.io/mcp/weather:1.2.0',
      displayName: 'Weather MCP',
      registryServer: 'io.github.example/weather-server',
      registryVersion: '1.2.0',
      namespace: 'test-project',
    });

    await userEvent.click(screen.getByTestId('modal-submit-button'));

    expect(await screen.findByTestId('mcp-deploy-complete-alert')).toHaveTextContent(
      'Your MCP server was deployed.',
    );
    expect(screen.getByTestId('mcp-deploy-complete-version')).toHaveTextContent('Version: 1.2.0');
  });

  it('should show the create step in progress and not close while the deployment is created', async () => {
    const onClose = jest.fn();
    mockCreateMcpDeployment.mockReturnValue(jest.fn(() => new Promise<never>(jest.fn())));

    renderModal(
      { image: 'quay.io/mcp/weather:1.2.0', displayName: 'Weather MCP', serverName: 'weather' },
      undefined,
      onClose,
    );
    await userEvent.click(screen.getByTestId('mcp-deploy-namespace-select'));
    expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument();

    await userEvent.click(screen.getByTestId('modal-submit-button'));

    expect(screen.getByTestId('mcp-deploy-modal-title')).toHaveTextContent('Deploying MCP server');
    expect(screen.getByTestId('mcp-deploy-step-create')).toHaveAttribute(
      'data-status',
      'inProgress',
    );
    expect(screen.getByTestId('mcp-deploy-working-button')).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    expect(screen.queryByTestId('modal-submit-button')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Close' })).not.toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    expect(onClose).not.toHaveBeenCalled();
  });

  it('should return to the form with the error and what was typed when the deploy fails', async () => {
    mockCreateMcpDeployment.mockReturnValue(
      jest.fn().mockRejectedValue(new Error('mcpservers is forbidden')),
    );

    renderModal({ image: 'quay.io/mcp/weather:1.2.0', serverName: 'weather' });

    await userEvent.type(screen.getByTestId('mcp-deploy-name'), 'Weather MCP');
    await userEvent.click(screen.getByTestId('mcp-deploy-namespace-select'));
    await userEvent.click(screen.getByTestId('modal-submit-button'));

    expect(await screen.findByText('mcpservers is forbidden')).toBeInTheDocument();
    expect(screen.getByTestId('mcp-deploy-modal-title')).toHaveTextContent('Deploy MCP server');
    expect(screen.queryByTestId('mcp-deploy-progress')).not.toBeInTheDocument();
    expect(screen.getByTestId('mcp-deploy-name')).toHaveValue('Weather MCP');
    expect(screen.getByTestId('modal-submit-button')).toBeEnabled();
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

  it('should list the catalog prerequisites above the fields', () => {
    renderModalWithPrerequisites(
      { image: OPENSHIFT_MCP_IMAGE, serverName: 'openshift' },
      {
        serviceAccount: { required: true, suggestedName: 'mcp-viewer', hint: 'Needs view' },
        configMaps: [
          {
            name: 'openshift-mcp-server-config',
            description: 'Optional configuration',
            keys: [{ key: 'config.toml', description: 'Config', required: false }],
          },
        ],
      },
    );

    const panel = screen.getByTestId('mcp-deploy-prerequisites');
    expect(panel).toHaveTextContent('Prerequisites');
    expect(
      panel.compareDocumentPosition(screen.getByTestId('mcp-deploy-namespace-select')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  describe('prerequisite status in the selected project', () => {
    const openShiftPrerequisites: McpPrerequisites = {
      serviceAccount: { required: true, suggestedName: 'mcp-viewer', hint: 'Needs view' },
      configMaps: [
        {
          name: 'openshift-mcp-server-config',
          description: 'Optional configuration',
          keys: [{ key: 'config.toml', description: 'Config', defaultContent: 'port = "8080"\n' }],
        },
      ],
    };

    it('should check the named prerequisites in the selected project', async () => {
      renderModalWithPrerequisites(
        { image: OPENSHIFT_MCP_IMAGE, serverName: 'openshift' },
        openShiftPrerequisites,
      );
      expect(mockUseMcpDeployPrerequisitesStatus).toHaveBeenLastCalledWith(undefined, {
        serviceAccounts: ['mcp-viewer'],
        configMaps: ['openshift-mcp-server-config'],
        secrets: [],
      });

      await userEvent.click(screen.getByTestId('mcp-deploy-namespace-select'));
      expect(mockUseMcpDeployPrerequisitesStatus).toHaveBeenLastCalledWith('test-project', {
        serviceAccounts: ['mcp-viewer'],
        configMaps: ['openshift-mcp-server-config'],
        secrets: [],
      });
    });

    describe('while and after the selected project is asked', () => {
      const SERVICE_ACCOUNT = 'mcp-deploy-prerequisite-service-account';
      const CONFIG_MAP = 'mcp-deploy-prerequisite-configmap-openshift-mcp-server-config';
      const data = { image: OPENSHIFT_MCP_IMAGE, serverName: 'openshift' };
      const dataWithProject = { ...data, namespace: 'test-project' };
      const answer = mockMcpDeployPrerequisitesStatus();
      const expectNoAnswer = () => {
        expect(screen.queryByTestId(`${SERVICE_ACCOUNT}-checking`)).not.toBeInTheDocument();
        expect(screen.queryByTestId(`${CONFIG_MAP}-checking`)).not.toBeInTheDocument();
        expect(screen.queryByTestId(`${SERVICE_ACCOUNT}-state`)).not.toBeInTheDocument();
        expect(screen.queryByTestId(`${CONFIG_MAP}-state`)).not.toBeInTheDocument();
      };
      const expectNoStatus = () => {
        expect(screen.queryByTestId(`${SERVICE_ACCOUNT}-checking`)).not.toBeInTheDocument();
        expect(screen.queryByTestId(`${CONFIG_MAP}-checking`)).not.toBeInTheDocument();
        expect(screen.queryByTestId(`${SERVICE_ACCOUNT}-state`)).not.toBeInTheDocument();
        expect(screen.getByTestId(`${CONFIG_MAP}-state`)).toHaveTextContent('Created if missing');
      };
      const expectAnswer = () => {
        expect(screen.queryByTestId(`${SERVICE_ACCOUNT}-checking`)).not.toBeInTheDocument();
        expect(screen.queryByTestId(`${CONFIG_MAP}-checking`)).not.toBeInTheDocument();
        expect(screen.getByTestId(`${SERVICE_ACCOUNT}-state`)).toHaveTextContent('Missing');
        expect(screen.getByTestId(`${CONFIG_MAP}-state`)).toHaveTextContent('Will be created');
      };

      it('should say it is checking until the selected project has answered', () => {
        renderModalWithPrerequisites(dataWithProject, openShiftPrerequisites);

        expect(screen.getByTestId(`${SERVICE_ACCOUNT}-checking`)).toHaveTextContent('Checking');
        expect(screen.getByTestId(`${CONFIG_MAP}-checking`)).toHaveTextContent('Checking');
      });

      it('should not say it is checking for a name the answer says nothing about', () => {
        setPrerequisitesStatus({
          serviceAccounts: [{ name: 'mcp-viewer', state: McpPrerequisiteState.UNKNOWN }],
          configMaps: [],
          secrets: [],
          configMapCreateAccess: McpAccessState.ALLOWED,
        });
        renderModalWithPrerequisites(dataWithProject, openShiftPrerequisites);

        expectNoStatus();
      });

      it('should not say it is checking before a project is selected', () => {
        renderModalWithPrerequisites(data, openShiftPrerequisites);

        expectNoStatus();
      });

      it('should stop saying it is checking after a check that failed, and show no status', () => {
        setPrerequisitesStatus(undefined, new Error('unavailable'));
        renderModalWithPrerequisites(dataWithProject, openShiftPrerequisites);

        expectNoAnswer();
        expect(screen.getByTestId('mcp-deploy-prerequisites')).not.toHaveTextContent('unavailable');
      });

      it('should keep showing the last answer after a later check that failed', () => {
        setPrerequisitesStatus(answer);
        const { rerender } = renderModalWithPrerequisites(dataWithProject, openShiftPrerequisites);
        expectAnswer();

        setPrerequisitesStatus(answer, new Error('unavailable'));
        rerender(modalWithPrerequisites(dataWithProject, openShiftPrerequisites));

        expectAnswer();
      });
    });
  });

  describe('Escape with a popover of the panel open', () => {
    const data = { image: 'quay.io/mcp/example:1.0', serverName: 'example' };
    const prerequisites: McpPrerequisites = {
      secrets: [mockMcpPrerequisiteSecret],
      configMaps: [mockMcpPrerequisiteConfigMap],
    };
    const statusWithConfigMap = (state: McpPrerequisiteState): McpDeployPrerequisitesStatus => ({
      serviceAccounts: [],
      configMaps: [{ name: 'server-config', state }],
      secrets: [{ name: 'db-credentials', state: McpPrerequisiteState.MISSING }],
      configMapCreateAccess: McpAccessState.ALLOWED,
    });
    const CONTENT = 'mcp-deploy-prerequisite-configmap-server-config';
    const COMMAND = 'mcp-deploy-prerequisite-secret-db-credentials';

    it.each([
      ['View content', `${CONTENT}-view-content`, `${CONTENT}-content-popover`],
      ['View create command', `${COMMAND}-view-command`, `${COMMAND}-popover`],
    ])(
      'should close only the "%s" popover and put focus back on its link',
      async (_name, link, popover) => {
        setPrerequisitesStatus(statusWithConfigMap(McpPrerequisiteState.MISSING));
        const onClose = jest.fn();
        renderModalWithPrerequisites(data, prerequisites, onClose);
        await userEvent.click(screen.getByTestId(link));
        await screen.findByTestId(popover);

        await userEvent.keyboard('{Escape}');
        await waitFor(() => expect(screen.queryByTestId(popover)).not.toBeInTheDocument());
        expect(onClose).not.toHaveBeenCalled();
        expect(screen.getByTestId(link)).toHaveFocus();

        await userEvent.keyboard('{Escape}');
        expect(onClose).toHaveBeenCalledTimes(1);
      },
    );
  });

  describe('grouped prerequisites', () => {
    const mariadb: McpPrerequisites = mockMariadbMcpPrerequisites;
    const data = { image: 'quay.io/mcp/mariadb:1.0', serverName: 'mariadb' };

    it('should say which variables the YAML sets, and follow the YAML as it is edited', async () => {
      renderModalWithPrerequisites(
        {
          ...data,
          yaml: 'config:\n  env:\n    - name: DB_HOST\n      value: <DB_HOST>\n    - name: DB_PORT\n      value: "3306"\n',
        },
        mariadb,
      );
      const state = (name: string) =>
        screen.getByTestId(`mcp-deploy-prerequisite-env-${name}-state`);

      // A placeholder and a variable left out both count as missing.
      expect(state('DB_HOST')).toHaveTextContent('Missing');
      expect(state('ALLOWED_HOSTS')).toHaveTextContent('Missing');
      expect(state('DB_NAME')).toHaveTextContent('Missing');
      expect(state('DB_NAME')).toHaveClass('pf-m-outline');
      expect(state('DB_PORT')).toHaveTextContent('Set');

      fireEvent.change(screen.getByTestId('mcp-deploy-yaml-editor'), {
        target: {
          value: 'config:\n  env:\n    - name: DB_HOST\n      value: db.example.com\n',
        },
      });

      await waitFor(() => expect(state('DB_HOST')).toHaveTextContent('Set'));
      expect(state('DB_PORT')).toHaveTextContent('Missing');
    });
  });

  describe('default ConfigMaps in the deploy request', () => {
    const data = { image: 'quay.io/mcp/weather:1.2.0', displayName: 'Weather', serverName: 'w' };
    const twoDefaults: McpPrerequisites = {
      configMaps: ['first-config', 'second-config'].map((name) => ({
        name,
        description: `Settings in ${name}`,
        keys: [{ key: 'config.toml', description: 'Config', defaultContent: `name = "${name}"` }],
      })),
    };
    const [firstConfigMap, secondConfigMap] = ['first-config', 'second-config'].map((name) => ({
      name,
      data: { 'config.toml': `name = "${name}"` },
    }));
    const statusOf = (
      first: McpPrerequisiteState,
      second: McpPrerequisiteState,
      configMapCreateAccess = McpAccessState.ALLOWED,
    ) => ({
      serviceAccounts: [],
      configMaps: [
        { name: 'first-config', state: first },
        { name: 'second-config', state: second },
      ],
      secrets: [],
      configMapCreateAccess,
    });
    const deployAndGetRequest = async (): Promise<McpDeploymentCreateRequest> => {
      mockCreateMcpDeployment.mockReturnValue(jest.fn().mockResolvedValue(mockDeployment()));
      renderModalWithPrerequisites(data, twoDefaults);
      await userEvent.click(screen.getByTestId('mcp-deploy-namespace-select'));
      await userEvent.click(screen.getByTestId('modal-submit-button'));
      await waitFor(() => expect(mockCreateMcpDeployment).toHaveBeenCalled());
      const createCall = mockCreateMcpDeployment.mock.results[0].value as jest.Mock;
      return createCall.mock.calls[0][1];
    };

    it.each([
      [
        'only the ConfigMaps the project does not have',
        statusOf(McpPrerequisiteState.FOUND, McpPrerequisiteState.MISSING),
        [secondConfigMap],
      ],
      [
        'the missing ConfigMap of a user who may not create ConfigMaps',
        statusOf(McpPrerequisiteState.FOUND, McpPrerequisiteState.MISSING, McpAccessState.DENIED),
        [secondConfigMap],
      ],
      [
        'no ConfigMaps when the project has them all',
        statusOf(McpPrerequisiteState.FOUND, McpPrerequisiteState.FOUND),
        undefined,
      ],
      [
        'every default ConfigMap when the project has not answered',
        undefined,
        [firstConfigMap, secondConfigMap],
      ],
    ])('should send %s with the deploy request', async (_name, status, configMaps) => {
      setPrerequisitesStatus(status);

      // The request is only sent when the Deploy button can be clicked.
      const request = await deployAndGetRequest();

      expect(request.configMaps).toEqual(configMaps);
    });
  });

  it('should not show the prerequisites panel, or check the project, when editing a deployment', () => {
    renderModalWithPrerequisites(
      { name: 'my-server', image: OPENSHIFT_MCP_IMAGE, namespace: 'test-project' },
      { serviceAccount: { required: true, suggestedName: 'mcp-viewer' } },
    );
    expect(screen.queryByTestId('mcp-deploy-prerequisites')).not.toBeInTheDocument();
    expect(mockUseMcpDeployPrerequisitesStatus).toHaveBeenLastCalledWith(undefined, {
      serviceAccounts: ['mcp-viewer'],
      configMaps: [],
      secrets: [],
    });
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
    expect(screen.queryByTestId('mcp-deploy-progress')).not.toBeInTheDocument();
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

  it('should check the prerequisites again after a deploy that failed', async () => {
    mockCreateMcpDeployment.mockReturnValue(
      jest.fn().mockRejectedValue(new Error('deploy failed')),
    );
    renderModal({
      image: 'quay.io/mcp/weather:1.2.0',
      displayName: 'Weather MCP',
      namespace: 'test-project',
    });
    expect(mockRefreshPrerequisites).not.toHaveBeenCalled();

    await userEvent.click(screen.getByTestId('modal-submit-button'));

    await waitFor(() => expect(screen.getByText('deploy failed')).toBeInTheDocument());
    expect(mockRefreshPrerequisites).toHaveBeenCalledTimes(1);
  });

  describe('closing while a request is out', () => {
    const pendingRequest = () => {
      let resolve: (deployment: ReturnType<typeof mockDeployment>) => void = () => undefined;
      let reject: (error: Error) => void = () => undefined;
      const call = jest.fn(
        () =>
          new Promise<ReturnType<typeof mockDeployment>>((res, rej) => {
            resolve = res;
            reject = rej;
          }),
      );
      return {
        call,
        resolve: (deployment: ReturnType<typeof mockDeployment>) =>
          act(async () => resolve(deployment)),
        reject: (error: Error) => act(async () => reject(error)),
      };
    };
    const newDeployment = {
      image: 'quay.io/mcp/weather:1.2.0',
      displayName: 'Weather MCP',
      namespace: 'test-project',
    };

    it('should offer no way to close the modal while a new deployment is being created', async () => {
      const request = pendingRequest();
      mockCreateMcpDeployment.mockReturnValue(request.call);
      const onClose = jest.fn();
      renderModal(newDeployment, undefined, onClose);
      expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument();
      expect(screen.getByTestId('modal-cancel-button')).toBeEnabled();

      await userEvent.click(screen.getByTestId('modal-submit-button'));
      await waitFor(() => expect(request.call).toHaveBeenCalled());

      expect(screen.queryByRole('button', { name: 'Close' })).not.toBeInTheDocument();
      expect(screen.queryByTestId('modal-cancel-button')).not.toBeInTheDocument();
      await userEvent.keyboard('{Escape}');
      expect(onClose).not.toHaveBeenCalled();

      await request.resolve(mockDeployment());
      await userEvent.click(await screen.findByTestId('mcp-deploy-close-button'));
      expect(onClose).toHaveBeenCalledWith(true);
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('should let the modal be closed again after a create that failed', async () => {
      const request = pendingRequest();
      mockCreateMcpDeployment.mockReturnValue(request.call);
      const onClose = jest.fn();
      renderModal(newDeployment, undefined, onClose);
      await userEvent.click(screen.getByTestId('modal-submit-button'));
      await waitFor(() => expect(request.call).toHaveBeenCalled());

      await request.reject(new Error('deploy failed'));
      await waitFor(() => expect(screen.getByText('deploy failed')).toBeInTheDocument());

      expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument();
      expect(screen.getByTestId('modal-cancel-button')).toBeEnabled();
      await userEvent.keyboard('{Escape}');
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(onClose).toHaveBeenCalledWith();
    });

    it('should still let the modal be closed while an edit is being saved', async () => {
      const request = pendingRequest();
      mockUpdateMcpDeployment.mockReturnValue(request.call);
      const onClose = jest.fn();
      renderModal({ ...newDeployment, name: 'my-server' }, undefined, onClose);
      await userEvent.click(screen.getByTestId('modal-submit-button'));
      await waitFor(() => expect(request.call).toHaveBeenCalled());

      expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument();
      expect(screen.getByTestId('modal-cancel-button')).toBeEnabled();
      await userEvent.click(screen.getByTestId('modal-cancel-button'));
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(onClose).toHaveBeenCalledWith();
    });
  });

  it('should call onClose when the Cancel button is clicked', async () => {
    const onClose = jest.fn();
    renderModal({ image: 'quay.io/mcp/weather:1.2.0', serverName: 'weather' }, undefined, onClose);

    await userEvent.click(screen.getByTestId('modal-cancel-button'));

    expect(onClose).toHaveBeenCalledWith();
  });

  it('should stay closable while an existing deployment is being saved', async () => {
    mockUpdateMcpDeployment.mockReturnValue(
      jest.fn(
        () =>
          new Promise<never>(() => {
            // Never settles: the save stays in flight.
          }),
      ),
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
    await waitFor(() => expect(mockUpdateMcpDeployment).toHaveBeenCalled());

    expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument();
    expect(screen.getByTestId('modal-cancel-button')).toBeEnabled();
    await userEvent.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledWith();
  });

  describe('while the deployment is being created', () => {
    const renderCreating = async (onClose: jest.Mock) => {
      let failCreate: (error: Error) => void = () => undefined;
      mockCreateMcpDeployment.mockReturnValue(
        jest.fn(
          () =>
            new Promise<never>((_resolve, reject) => {
              failCreate = reject;
            }),
        ),
      );
      const { unmount } = renderModal(
        { image: 'quay.io/mcp/weather:1.2.0', displayName: 'Weather MCP', serverName: 'weather' },
        undefined,
        onClose,
      );
      await userEvent.click(screen.getByTestId('mcp-deploy-namespace-select'));
      expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument();
      await userEvent.click(screen.getByTestId('modal-submit-button'));
      return { failCreate: (error: Error) => failCreate(error), unmount };
    };

    it('should not close on Escape and offer no close or Cancel button', async () => {
      const onClose = jest.fn();
      await renderCreating(onClose);

      expect(screen.queryByRole('button', { name: 'Close' })).not.toBeInTheDocument();
      expect(screen.queryByTestId('modal-cancel-button')).not.toBeInTheDocument();
      await userEvent.keyboard('{Escape}');
      expect(onClose).not.toHaveBeenCalled();
    });

    it('should show a failure and let the user close again', async () => {
      const onClose = jest.fn();
      const { failCreate } = await renderCreating(onClose);

      failCreate(new Error('create failed'));

      expect(await screen.findByTestId('error-message-alert')).toHaveTextContent('create failed');
      expect(mockRefreshGateway).toHaveBeenCalledTimes(1);
      expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument();
      await userEvent.click(screen.getByTestId('modal-cancel-button'));
      expect(onClose).toHaveBeenCalledWith();
    });

    it('should not check the gateways again when the modal is gone before the create fails', async () => {
      const { failCreate, unmount } = await renderCreating(jest.fn());

      unmount();
      failCreate(new Error('The user aborted a request.'));
      await act(
        () =>
          new Promise<void>((resolve) => {
            setTimeout(resolve, 0);
          }),
      );

      expect(mockRefreshGateway).not.toHaveBeenCalled();
    });
  });
});

const OCP_IMAGE = 'registry.redhat.io/openshift-mcp/openshift-mcp-server-rhel9:1.1';
const ocpCatalogData: McpDeployModalData = {
  image: OCP_IMAGE,
  displayName: 'OpenShift MCP',
  serverName: 'openshift-mcp-server',
  yaml: 'config:\n  port: 8080\n',
};
const ocpRegistryData: McpDeployModalData = {
  image: OCP_IMAGE,
  displayName: 'OpenShift MCP',
  registryServer: 'io.example/openshift',
  registryVersion: '1.0.0',
  namespace: 'test-project',
};

const gateway = mockMcpAvailableGateway();
const gatewaySelected: McpGatewayState = {
  type: 'selectable',
  gateways: [gateway],
  selection: {
    extensionName: 'mcp-gateway-extension',
    extensionNamespace: 'mcp-system',
    listener: 'mcps',
  },
};

const getDeployButton = () => screen.getByTestId('modal-submit-button');

const lastCreateRequest = () => {
  const createCall = mockCreateMcpDeployment.mock.results[0].value as jest.Mock;
  return createCall.mock.calls[0][1];
};

describe('McpDeployModal MCP gateway', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    setGatewayState({ type: 'not-applicable' });
    mockCreateMcpDeployment.mockReturnValue(jest.fn().mockResolvedValue(mockDeployment()));
  });

  describe('what is checked', () => {
    it('should check the image only once a project is selected in the catalog flow', async () => {
      renderModal(ocpCatalogData);
      expect(mockUseMcpDeployGateway).toHaveBeenLastCalledWith(undefined, OCP_IMAGE, 'catalog');

      await userEvent.click(screen.getByTestId('mcp-deploy-namespace-select'));
      expect(mockUseMcpDeployGateway).toHaveBeenLastCalledWith(
        'test-project',
        OCP_IMAGE,
        'catalog',
      );
    });

    it('should check the fixed project in the registry flow', () => {
      renderModal(ocpRegistryData);
      expect(mockUseMcpDeployGateway).toHaveBeenLastCalledWith(
        'test-project',
        OCP_IMAGE,
        'registry',
      );
    });

    it('should check the typed image in the registry flow once typing stops', async () => {
      jest.useFakeTimers();
      try {
        const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
        renderModal({ ...ocpRegistryData, image: '' });

        await user.type(screen.getByTestId('mcp-deploy-oci-image-input'), OCP_IMAGE);
        // The state still belongs to the image checked before.
        expect(mockUseMcpDeployGateway).toHaveBeenLastCalledWith(
          'test-project',
          undefined,
          'registry',
        );
        expect(getDeployButton()).toBeDisabled();

        act(() => {
          jest.advanceTimersByTime(500);
        });
        expect(mockUseMcpDeployGateway).toHaveBeenLastCalledWith(
          'test-project',
          OCP_IMAGE,
          'registry',
        );
        expect(getDeployButton()).toBeEnabled();
      } finally {
        jest.useRealTimers();
      }
    });

    it('should check nothing when editing a deployment', () => {
      renderModal({ name: 'my-server', namespace: 'test-project', image: OCP_IMAGE });
      expect(mockUseMcpDeployGateway).toHaveBeenLastCalledWith(undefined, undefined, 'catalog');
      expect(mockMcpGatewayField).not.toHaveBeenCalled();
    });
  });

  describe('the gateway field', () => {
    it('should get the state and report selections to the hook', () => {
      setGatewayState(gatewaySelected);
      renderModal(ocpCatalogData);

      expect(mockMcpGatewayField.mock.lastCall?.[0]).toEqual({
        state: gatewaySelected,
        isProjectFixed: false,
        onSelect: mockSelectGateway,
      });
    });

    it('should be told that the project is fixed in the registry flow', () => {
      renderModal(ocpRegistryData);
      expect(mockMcpGatewayField.mock.lastCall?.[0].isProjectFixed).toBe(true);
    });
  });

  describe('announcing the gateway state', () => {
    const noPermission = "You don't have permission to create ConfigMaps in this project.";
    const getRegion = () => screen.getByTestId('mcp-deploy-gateway-announcement');
    const rerenderWith = (view: ReturnType<typeof renderModal>, state: McpGatewayState) => {
      setGatewayState(state);
      view.rerender(
        <MemoryRouter>
          <McpDeployModal data={ocpRegistryData} onClose={jest.fn()} />
        </MemoryRouter>,
      );
    };

    it('should have an empty live region before the first check answers', () => {
      setGatewayState({ type: 'checking', isGatewayExpected: false });
      renderModal(ocpRegistryData);

      expect(getRegion()).toHaveAttribute('aria-live', 'polite');
      expect(getRegion().textContent).toBe('');
    });

    it('should have the region while the server configuration is still loading', () => {
      render(
        <MemoryRouter>
          <McpDeployModal isLoading onClose={jest.fn()} />
        </MemoryRouter>,
      );

      expect(getRegion().textContent).toBe('');
    });

    it('should put the first block reason into the region that was already there', () => {
      setGatewayState({ type: 'checking', isGatewayExpected: false });
      const view = renderModal(ocpRegistryData);
      const region = getRegion();

      rerenderWith(view, {
        type: 'blocked',
        reason: { type: 'forbidden', message: noPermission },
      });

      expect(getRegion()).toBe(region);
      expect(region.textContent).toBe(
        `No permission to deploy in this project. ${noPermission} Contact your administrator.`,
      );
    });

    it('should put a lost selection into the same region and empty it when one is made again', () => {
      setGatewayState(gatewaySelected);
      const view = renderModal(ocpRegistryData);
      const region = getRegion();
      expect(region.textContent).toBe('');

      rerenderWith(view, { type: 'selectable', gateways: [gateway], lost: 'gateway' });
      expect(getRegion()).toBe(region);
      expect(region).toHaveTextContent('The selected gateway became unavailable');

      rerenderWith(view, gatewaySelected);
      expect(region.textContent).toBe('');
    });

    it('should have no region when editing a deployment', () => {
      renderModal({ name: 'my-server', namespace: 'test-project', image: OCP_IMAGE });
      expect(screen.queryByTestId('mcp-deploy-gateway-announcement')).not.toBeInTheDocument();
    });
  });

  describe('Deploy', () => {
    it.each<[string, McpGatewayState]>([
      ['the check is running', { type: 'checking', isGatewayExpected: false }],
      [
        'no gateway can be used',
        {
          type: 'blocked',
          reason: { type: 'unavailable', reason: McpDeployReadinessReason.NO_GATEWAY_AVAILABLE },
        },
      ],
      ['the user may not deploy', { type: 'blocked', reason: { type: 'forbidden' } }],
      ['the check failed', { type: 'blocked', reason: { type: 'check-failed' } }],
      ['no gateway is selected', { type: 'selectable', gateways: [gateway] }],
      [
        'the selected listener was lost',
        {
          type: 'selectable',
          gateways: [gateway],
          selection: {
            extensionName: 'mcp-gateway-extension',
            extensionNamespace: 'mcp-system',
          },
          lost: 'listener',
        },
      ],
    ])('should be blocked when %s', async (_name, state) => {
      setGatewayState(state);
      renderModal(ocpCatalogData);
      await userEvent.click(screen.getByTestId('mcp-deploy-namespace-select'));

      expect(getDeployButton()).toBeDisabled();
    });

    it('should send the selected gateway and listener', async () => {
      setGatewayState(gatewaySelected);
      renderModal(ocpCatalogData);
      await userEvent.click(screen.getByTestId('mcp-deploy-namespace-select'));

      await userEvent.click(getDeployButton());
      await waitFor(() => expect(mockCreateMcpDeployment).toHaveBeenCalled());
      expect(lastCreateRequest()).toEqual(
        expect.objectContaining({
          yaml: 'config:\n  port: 8080\n',
          gatewayRef: {
            extensionName: 'mcp-gateway-extension',
            extensionNamespace: 'mcp-system',
            listener: 'mcps',
          },
        }),
      );
    });

    it('should send the selected gateway and a missing default ConfigMap in one request, then show the progress', async () => {
      setGatewayState(gatewaySelected);
      setPrerequisitesStatus(
        mockMcpDeployPrerequisitesStatus({
          serviceAccounts: [],
          configMaps: [{ name: 'server-config', state: McpPrerequisiteState.MISSING }],
          secrets: [],
          configMapCreateAccess: McpAccessState.ALLOWED,
        }),
      );
      mockCreateMcpDeployment.mockReturnValue(jest.fn().mockResolvedValue(mockDeployment()));
      renderModalWithPrerequisites(ocpCatalogData, {
        configMaps: [
          {
            name: 'server-config',
            description: 'Settings',
            keys: [{ key: 'config.toml', description: 'Config', defaultContent: 'port = "8080"' }],
          },
        ],
      });
      await userEvent.click(screen.getByTestId('mcp-deploy-namespace-select'));

      await userEvent.click(getDeployButton());
      await waitFor(() => expect(mockCreateMcpDeployment).toHaveBeenCalled());
      expect(lastCreateRequest()).toEqual(
        expect.objectContaining({
          gatewayRef: {
            extensionName: 'mcp-gateway-extension',
            extensionNamespace: 'mcp-system',
            listener: 'mcps',
          },
          configMaps: [{ name: 'server-config', data: { 'config.toml': 'port = "8080"' } }],
        }),
      );
      expect(await screen.findByTestId('mcp-deploy-progress-note')).toBeInTheDocument();
      expect(mockRefreshGateway).not.toHaveBeenCalled();
      expect(mockRefreshPrerequisites).not.toHaveBeenCalled();
    });

    it('should send the selected gateway from the registry flow', async () => {
      setGatewayState(gatewaySelected);
      renderModal(ocpRegistryData);

      await userEvent.click(getDeployButton());
      await waitFor(() => expect(mockCreateMcpDeployment).toHaveBeenCalled());
      expect(lastCreateRequest()).toEqual(
        expect.objectContaining({
          registryServer: 'io.example/openshift',
          gatewayRef: {
            extensionName: 'mcp-gateway-extension',
            extensionNamespace: 'mcp-system',
            listener: 'mcps',
          },
        }),
      );
    });

    it('should send no gateway for an image that needs none', async () => {
      renderModal({
        image: 'quay.io/mcp/weather:1.2.0',
        displayName: 'Weather',
        serverName: 'weather',
      });
      await userEvent.click(screen.getByTestId('mcp-deploy-namespace-select'));

      await userEvent.click(getDeployButton());
      await waitFor(() => expect(mockCreateMcpDeployment).toHaveBeenCalled());
      expect(lastCreateRequest()).toEqual(expect.objectContaining({ gatewayRef: undefined }));
    });

    it('should show why a deploy failed and keep the form usable', async () => {
      const serverKept =
        'The gateway configuration of the MCP server could not be created. The MCP server was created without its gateway configuration, so delete it from the MCP deployments page before you deploy again.';
      setGatewayState(gatewaySelected);
      mockCreateMcpDeployment.mockReturnValue(jest.fn().mockRejectedValue(new Error(serverKept)));
      renderModal(ocpCatalogData);
      await userEvent.click(screen.getByTestId('mcp-deploy-namespace-select'));

      await userEvent.click(getDeployButton());

      expect(await screen.findByTestId('error-message-alert')).toHaveTextContent(serverKept);
      expect(getDeployButton()).toBeEnabled();
    });

    it('should check the gateways again at once when a deploy fails', async () => {
      setGatewayState(gatewaySelected);
      mockCreateMcpDeployment.mockReturnValue(
        jest
          .fn()
          .mockRejectedValue(
            new Error('The selected MCP gateway or listener is no longer available.'),
          ),
      );
      renderModal(ocpCatalogData);
      await userEvent.click(screen.getByTestId('mcp-deploy-namespace-select'));
      expect(mockRefreshGateway).not.toHaveBeenCalled();

      await userEvent.click(getDeployButton());

      await screen.findByTestId('error-message-alert');
      expect(mockRefreshGateway).toHaveBeenCalledTimes(1);
    });
  });
});
