import * as React from 'react';
import '@testing-library/jest-dom';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { useExtensions } from '@odh-dashboard/plugin-core';
import McpDeployModal from '~/odh/components/McpDeployModal';
import { createMcpDeployment, updateMcpDeployment } from '~/odh/api/mcpCatalogDeployment/service';
import useMcpImageDeployReadiness from '~/odh/hooks/useMcpImageDeployReadiness';
import useMcpDeployPrerequisitesStatus from '~/odh/hooks/useMcpDeployPrerequisitesStatus';
import useMcpDeploymentProgress from '~/odh/hooks/useMcpDeploymentProgress';
import { useUserInteraction } from '~/concepts/userInteraction';
import {
  McpAvailableGateway,
  McpDeployModalData,
  McpDeployReadinessReason,
  McpConditionStatus,
  McpConditionType,
  McpDeployment,
  McpDeploymentCondition,
  McpGatewayListener,
  McpPrerequisiteState,
  McpProgressState,
  McpServerDeployReadiness,
} from '~/odh/types/mcpDeploymentTypes';
import { McpGatewayFieldState } from '~/odh/utils/mcpGatewaySelection';
import { McpDeployForbiddenError } from '~/odh/utils/mcpDeployErrors';
import { isMcpDeployPrerequisiteRowExtension } from '~/odh/extension-points';
import { mockMcpDeployment } from '~/__mocks__/mockMcpDeployment';
import type { McpPrerequisites } from '~/app/mcpServerCatalogTypes';

jest.mock('~/odh/api/mcpCatalogDeployment/service', () => ({
  createMcpDeployment: jest.fn(),
  updateMcpDeployment: jest.fn(),
}));

jest.mock('~/odh/hooks/useMcpImageDeployReadiness', () => ({
  __esModule: true,
  default: jest.fn(),
}));

jest.mock('~/odh/hooks/useMcpDeployPrerequisitesStatus', () => ({
  __esModule: true,
  default: jest.fn(),
}));

jest.mock('~/odh/hooks/useMcpDeploymentProgress', () => ({
  __esModule: true,
  default: jest.fn(),
}));

jest.mock('~/concepts/userInteraction', () => ({
  useUserInteraction: jest.fn(),
}));

jest.mock('@odh-dashboard/plugin-core', () => ({
  useExtensions: jest.fn(() => []),
  // Stands in for another package's component and shows the props it was given.
  LazyCodeRefComponent: ({ props }: { props: unknown }) =>
    jest.requireActual<typeof import('react')>('react').createElement('div', {
      'data-testid': 'mock-extension',
      'data-props': JSON.stringify(props),
    }),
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
const mockUseMcpDeployPrerequisitesStatus = jest.mocked(useMcpDeployPrerequisitesStatus);
const mockUseMcpDeploymentProgress = jest.mocked(useMcpDeploymentProgress);
const mockUseExtensions = jest.mocked(useExtensions);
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

const RUNNING_CONDITIONS: McpDeploymentCondition[] = [
  { type: McpConditionType.ACCEPTED, status: McpConditionStatus.TRUE },
  { type: McpConditionType.AVAILABLE, status: McpConditionStatus.TRUE },
  { type: McpConditionType.VERIFIED, status: McpConditionStatus.TRUE },
];

/** A created deployment whose server is already running, unless other conditions are given. */
const mockDeployment = (conditions: McpDeploymentCondition[] = RUNNING_CONDITIONS) =>
  mockMcpDeployment({
    name: 'my-server',
    namespace: 'test-project',
    uid: 'uid-1',
    creationTimestamp: '2026-01-01T00:00:00Z',
    image: 'quay.io/mcp/weather:1.2.0',
    conditions,
  });

const deployWeather = async (created: McpDeployment) => {
  mockCreateMcpDeployment.mockReturnValue(jest.fn().mockResolvedValue(created));
  renderModal({
    image: 'quay.io/mcp/weather:1.2.0',
    displayName: 'Weather MCP',
    serverName: 'weather',
    catalogVersion: '0.4.0',
  });
  await userEvent.click(screen.getByTestId('mcp-deploy-namespace-select'));
  await userEvent.click(screen.getByTestId('modal-submit-button'));
};

const stepStatus = (key: string) =>
  screen.getByTestId(`mcp-deploy-step-${key}`).getAttribute('data-status');

const renderModal = (data?: McpDeployModalData, onDeployed?: jest.Mock, onClose = jest.fn()) =>
  render(
    <MemoryRouter>
      <McpDeployModal data={data} onClose={onClose} onDeployed={onDeployed} />
    </MemoryRouter>,
  );

const renderModalWithPrerequisites = (
  data: McpDeployModalData,
  prerequisites: McpPrerequisites,
): ReturnType<typeof render> => {
  // The BFF, mocked here, is what recognises the OpenShift MCP server image: it is the one
  // image that needs an MCP gateway.
  if (data.image === OPENSHIFT_MCP_IMAGE) {
    setReadiness({
      gatewayRequired: true,
      deployable: true,
      gateways: [
        {
          name: 'mcp-gateway-extension',
          namespace: 'gateway-system',
          gateway: {
            name: 'mcp-gateway',
            namespace: 'gateway-system',
            listeners: [{ name: 'mcps', hostname: '*.mcp.local' }],
          },
        },
      ],
    });
  }
  return render(
    <MemoryRouter>
      <McpDeployModal data={data} prerequisites={prerequisites} onClose={jest.fn()} />
    </MemoryRouter>,
  );
};

const OPENSHIFT_MCP_IMAGE =
  'registry.redhat.io/openshift-mcp-tech-preview/openshift-mcp-server-rhel9:0.4';

describe('McpDeployModal', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    setReadiness({ gatewayRequired: false, deployable: true });
    mockUseMcpDeployPrerequisitesStatus.mockReturnValue(undefined);
    mockUseExtensions.mockImplementation(() => []);
    mockUseMcpDeploymentProgress.mockImplementation((created) => ({
      deployment: created,
      details: undefined,
      timedOut: false,
    }));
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
    expect(await screen.findByTestId('mcp-deploy-complete-alert')).toHaveTextContent(
      'Your MCP server was deployed.',
    );
    expect(screen.getByTestId('mcp-deploy-complete-version')).toHaveTextContent('Version: 1.2.0');
    expect(mockNavigate).not.toHaveBeenCalled();

    await userEvent.click(screen.getByTestId('mcp-deploy-view-deployments-button'));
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
    expect(await screen.findByTestId('mcp-deploy-complete-alert')).toBeInTheDocument();
    expect(screen.queryByText('registration failed')).not.toBeInTheDocument();

    await userEvent.click(screen.getByTestId('mcp-deploy-view-deployments-button'));
    expect(onClose).toHaveBeenCalledWith(true);
    expect(mockNavigate).toHaveBeenCalledWith('/ai-hub/mcp-servers/deployments/test-project');
  });

  it('should show the deploying view while the deployment is created', async () => {
    mockCreateMcpDeployment.mockReturnValue(
      jest.fn(
        () =>
          new Promise<never>(() => {
            // never settles
          }),
      ),
    );

    renderModal({ image: 'quay.io/mcp/weather:1.2.0', serverName: 'weather' });

    await userEvent.type(screen.getByTestId('mcp-deploy-name'), 'Weather MCP');
    await userEvent.click(screen.getByTestId('mcp-deploy-namespace-select'));
    await userEvent.click(screen.getByTestId('modal-submit-button'));

    expect(screen.getByTestId('mcp-deploy-modal-title')).toHaveTextContent('Deploying MCP server');
    expect(screen.getByTestId('mcp-deploy-step-create')).toHaveTextContent('Create the MCP server');
    expect(stepStatus('create')).toBe('inProgress');
    expect(stepStatus('accepted')).toBe('pending');
    expect(stepStatus('ready')).toBe('pending');
    expect(screen.queryByTestId('mcp-deploy-step-gateway')).not.toBeInTheDocument();
    expect(screen.getByTestId('mcp-deploy-working-button')).toBeDisabled();
    expect(screen.queryByTestId('modal-submit-button')).not.toBeInTheDocument();
  });

  describe('after the deployment is created', () => {
    it('should follow the server while it starts and let the user leave', async () => {
      const onClose = jest.fn();
      const created = mockDeployment([
        { type: McpConditionType.ACCEPTED, status: McpConditionStatus.TRUE },
        {
          type: McpConditionType.AVAILABLE,
          status: McpConditionStatus.FALSE,
          message: 'No ready replicas',
        },
      ]);
      mockCreateMcpDeployment.mockReturnValue(jest.fn().mockResolvedValue(created));
      renderModal(
        { image: 'quay.io/mcp/weather:1.2.0', displayName: 'Weather MCP', serverName: 'weather' },
        undefined,
        onClose,
      );
      await userEvent.click(screen.getByTestId('mcp-deploy-namespace-select'));
      await userEvent.click(screen.getByTestId('modal-submit-button'));

      expect(await screen.findByTestId('mcp-deploy-progress-note')).toBeInTheDocument();
      expect(mockUseMcpDeploymentProgress).toHaveBeenLastCalledWith(created, false);
      expect(screen.getByTestId('mcp-deploy-modal-title')).toHaveTextContent(
        'Deploying MCP server',
      );
      expect(stepStatus('create')).toBe('done');
      expect(stepStatus('accepted')).toBe('done');
      expect(stepStatus('ready')).toBe('inProgress');
      expect(screen.getByTestId('mcp-deploy-step-ready-message')).toHaveTextContent(
        'No ready replicas',
      );
      expect(screen.queryByTestId('mcp-deploy-complete-alert')).not.toBeInTheDocument();
      expect(screen.queryByTestId('mcp-deploy-working-button')).not.toBeInTheDocument();

      await userEvent.click(screen.getByTestId('mcp-deploy-close-button'));
      expect(onClose).toHaveBeenCalledWith(true);
    });

    it('should show the latest state the progress hook reports', async () => {
      mockUseMcpDeploymentProgress.mockImplementation((created) => ({
        deployment: created ? mockDeployment() : undefined,
        details: undefined,
        timedOut: false,
      }));
      await deployWeather(mockDeployment([]));

      expect(await screen.findByTestId('mcp-deploy-complete-alert')).toHaveTextContent(
        'MCP server is running',
      );
      expect(screen.getByTestId('mcp-deploy-modal-title')).toHaveTextContent('Deployment complete');
      expect(stepStatus('ready')).toBe('done');
      expect(screen.queryByTestId('mcp-deploy-progress-note')).not.toBeInTheDocument();
    });

    it('should show a rejected configuration with the reason', async () => {
      await deployWeather(
        mockDeployment([
          {
            type: McpConditionType.ACCEPTED,
            status: McpConditionStatus.FALSE,
            message: 'ConfigMap "settings" not found',
          },
        ]),
      );

      expect(await screen.findByTestId('mcp-deploy-substep-operator-message')).toHaveTextContent(
        'ConfigMap "settings" not found',
      );
      expect(screen.getByTestId('mcp-deploy-substep-operator')).toHaveTextContent(
        'MCP lifecycle operator status: Rejected',
      );
      expect(stepStatus('accepted')).toBe('failed');
      expect(stepStatus('ready')).toBe('pending');
    });

    it('should stop waiting after the timeout and point to the deployments page', async () => {
      mockUseMcpDeploymentProgress.mockImplementation((created) => ({
        deployment: created,
        details: undefined,
        timedOut: !!created,
      }));
      await deployWeather(
        mockDeployment([{ type: McpConditionType.ACCEPTED, status: McpConditionStatus.TRUE }]),
      );

      expect(await screen.findByTestId('mcp-deploy-pending-alert')).toHaveTextContent(
        "The MCP server hasn't started yet",
      );
      expect(screen.getByTestId('mcp-deploy-modal-title')).toHaveTextContent('Deployment created');
      expect(stepStatus('ready')).toBe('inProgress');
      expect(screen.queryByTestId('mcp-deploy-progress-note')).not.toBeInTheDocument();

      await userEvent.click(screen.getByTestId('mcp-deploy-view-deployments-button'));
      expect(mockNavigate).toHaveBeenCalledWith('/ai-hub/mcp-servers/deployments/test-project');
    });

    it('should add the gateway step for a deployment with an MCP gateway', async () => {
      const created: McpDeployment = {
        ...mockDeployment([
          { type: McpConditionType.ACCEPTED, status: McpConditionStatus.TRUE },
          {
            type: McpConditionType.GATEWAY_REGISTERED,
            status: McpConditionStatus.FALSE,
            message: 'Waiting for gateway to accept HTTPRoute',
          },
        ]),
        gateway: { provider: 'kuadrant', configRef: 'my-server-gateway-1a2b' },
      };
      await deployWeather(created);

      expect(await screen.findByTestId('mcp-deploy-step-gateway')).toHaveTextContent(
        'Register with the MCP gateway',
      );
      expect(mockUseMcpDeploymentProgress).toHaveBeenLastCalledWith(created, true);
      expect(stepStatus('gateway')).toBe('inProgress');
      expect(screen.getByTestId('mcp-deploy-step-gateway-message')).toHaveTextContent(
        'Waiting for gateway to accept HTTPRoute',
      );
      expect(stepStatus('ready')).toBe('inProgress');
      expect(screen.getByTestId('mcp-deploy-substep-gateway-configmap')).toHaveTextContent(
        'Gateway ConfigMap: my-server-gateway-1a2b',
      );
    });

    it('should list what was created and follow the gateway and the pod', async () => {
      const created: McpDeployment = {
        ...mockDeployment([{ type: McpConditionType.ACCEPTED, status: McpConditionStatus.TRUE }]),
        gateway: { provider: 'kuadrant', configRef: 'my-server-gateway-1a2b' },
        configMaps: [{ name: 'openshift-mcp-server-config', created: true }],
      };
      mockUseMcpDeploymentProgress.mockImplementation((deployed) => ({
        deployment: deployed,
        details: deployed
          ? {
              eventsReadable: true,
              events: [
                { type: 'Normal', reason: 'Scheduled', kind: 'Pod', name: 'my-server-abc' },
                {
                  type: 'Warning',
                  reason: 'Failed',
                  kind: 'Pod',
                  name: 'my-server-abc',
                  message: 'Failed to pull image "quay.io/mcp/weather:1.2.0"',
                },
              ],
              gateway: {
                route: { state: McpProgressState.DONE },
                registration: { state: McpProgressState.PENDING, message: 'NotReady' },
              },
            }
          : undefined,
        timedOut: false,
      }));
      await deployWeather(created);

      expect(await screen.findByTestId('mcp-deploy-substep-server')).toHaveTextContent(
        'MCP server: my-server',
      );
      expect(
        screen.getByTestId('mcp-deploy-substep-configmap-openshift-mcp-server-config'),
      ).toHaveTextContent('ConfigMap: openshift-mcp-server-config (created)');
      expect(screen.getByTestId('mcp-deploy-substep-operator')).toHaveTextContent(
        'MCP lifecycle operator status: Accepted',
      );
      expect(screen.getByTestId('mcp-deploy-substep-route')).toHaveAttribute('data-status', 'done');
      expect(screen.getByTestId('mcp-deploy-substep-registration')).toHaveAttribute(
        'data-status',
        'inProgress',
      );
      expect(screen.getByTestId('mcp-deploy-substep-pod-assigned')).toHaveAttribute(
        'data-status',
        'done',
      );
      expect(screen.getByTestId('mcp-deploy-substep-image-pulled')).toHaveAttribute(
        'data-status',
        'failed',
      );
      expect(screen.getByTestId('mcp-deploy-substep-image-pulled-message')).toHaveTextContent(
        'Failed to pull image "quay.io/mcp/weather:1.2.0"',
      );
      expect(screen.getByTestId('mcp-deploy-substep-handshake')).toHaveAttribute(
        'data-status',
        'pending',
      );
    });
  });

  it('should show the deployment complete view after a successful catalog deploy', async () => {
    mockCreateMcpDeployment.mockReturnValue(jest.fn().mockResolvedValue(mockDeployment()));

    renderModal({
      image: 'quay.io/mcp/weather:1.2.0',
      displayName: 'Weather MCP',
      serverName: 'weather',
      catalogVersion: '0.4.0',
    });

    await userEvent.click(screen.getByTestId('mcp-deploy-namespace-select'));
    await userEvent.click(screen.getByTestId('modal-submit-button'));

    expect(await screen.findByTestId('mcp-deploy-modal-title')).toHaveTextContent(
      'Deployment complete',
    );
    expect(screen.queryByTestId('mcp-deploy-progress-note')).not.toBeInTheDocument();
    expect(screen.getByTestId('mcp-deploy-complete-alert')).toHaveTextContent(
      'Your MCP server was deployed with the default catalog version.',
    );
    expect(screen.getByTestId('mcp-deploy-complete-version')).toHaveTextContent('Version: 0.4.0');
    expect(mockNavigate).not.toHaveBeenCalled();

    await userEvent.click(screen.getByTestId('mcp-deploy-view-deployments-button'));
    expect(mockNavigate).toHaveBeenCalledWith('/ai-hub/mcp-servers/deployments/test-project');
  });

  it('should close without navigating from the deployment complete view', async () => {
    mockCreateMcpDeployment.mockReturnValue(jest.fn().mockResolvedValue(mockDeployment()));
    const onClose = jest.fn();

    renderModal(
      { image: 'quay.io/mcp/weather:1.2.0', displayName: 'Weather MCP', serverName: 'weather' },
      undefined,
      onClose,
    );

    await userEvent.click(screen.getByTestId('mcp-deploy-namespace-select'));
    await userEvent.click(screen.getByTestId('modal-submit-button'));
    await userEvent.click(await screen.findByTestId('mcp-deploy-close-button'));

    expect(onClose).toHaveBeenCalledWith(true);
    expect(mockNavigate).not.toHaveBeenCalled();
    expect(screen.queryByTestId('mcp-deploy-complete-version')).not.toBeInTheDocument();
  });

  it('should return to the form with the error when the deploy fails', async () => {
    mockCreateMcpDeployment.mockReturnValue(
      jest.fn().mockRejectedValue(new Error('mcpservers is forbidden')),
    );

    renderModal({
      image: 'quay.io/mcp/weather:1.2.0',
      displayName: 'Weather MCP',
      serverName: 'weather',
    });

    await userEvent.click(screen.getByTestId('mcp-deploy-namespace-select'));
    await userEvent.click(screen.getByTestId('modal-submit-button'));

    expect(await screen.findByText('mcpservers is forbidden')).toBeInTheDocument();
    expect(screen.getByTestId('mcp-deploy-modal-title')).toHaveTextContent('Deploy MCP server');
    expect(screen.queryByTestId('mcp-deploy-progress')).not.toBeInTheDocument();
    expect(screen.getByTestId('modal-submit-button')).toBeInTheDocument();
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
    expect(panel).toHaveTextContent('Prerequisite');
    expect(
      panel.compareDocumentPosition(screen.getByTestId('mcp-deploy-namespace-select')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(screen.getByTestId('mcp-deploy-prerequisite-service-account')).toHaveTextContent(
      'Service accountmcp-viewerRequiredNeeds view',
    );
    expect(
      screen.getByTestId('mcp-deploy-prerequisite-configmap-openshift-mcp-server-config'),
    ).toHaveTextContent('ConfigMapopenshift-mcp-server-configOptionalOptional configuration');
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
      });

      await userEvent.click(screen.getByTestId('mcp-deploy-namespace-select'));
      expect(mockUseMcpDeployPrerequisitesStatus).toHaveBeenLastCalledWith('test-project', {
        serviceAccounts: ['mcp-viewer'],
        configMaps: ['openshift-mcp-server-config'],
      });
    });

    it('should not check prerequisites for MCP servers other than OpenShift', async () => {
      renderModalWithPrerequisites(
        { image: 'quay.io/mcp/weather:1.2.0', serverName: 'weather' },
        openShiftPrerequisites,
      );
      await userEvent.click(screen.getByTestId('mcp-deploy-namespace-select'));
      expect(mockUseMcpDeployPrerequisitesStatus).toHaveBeenLastCalledWith(
        undefined,
        expect.anything(),
      );
    });

    it('should show a missing service account and a ConfigMap the project already has', () => {
      mockUseMcpDeployPrerequisitesStatus.mockReturnValue({
        serviceAccounts: [{ name: 'mcp-viewer', state: McpPrerequisiteState.MISSING }],
        configMaps: [{ name: 'openshift-mcp-server-config', state: McpPrerequisiteState.FOUND }],
      });
      renderModalWithPrerequisites(
        { image: OPENSHIFT_MCP_IMAGE, serverName: 'openshift' },
        openShiftPrerequisites,
      );

      expect(screen.getByTestId('mcp-deploy-prerequisite-service-account-state')).toHaveTextContent(
        'Missing',
      );
      expect(
        screen.getByTestId('mcp-deploy-prerequisite-configmap-openshift-mcp-server-config-state'),
      ).toHaveTextContent('Found');
      expect(
        screen.getByTestId('mcp-deploy-prerequisite-configmap-openshift-mcp-server-config'),
      ).toHaveTextContent('The project already has it, so deploying uses it as is.');
    });

    it('should show a found service account and a ConfigMap that will be created', () => {
      mockUseMcpDeployPrerequisitesStatus.mockReturnValue({
        serviceAccounts: [{ name: 'mcp-viewer', state: McpPrerequisiteState.FOUND }],
        configMaps: [{ name: 'openshift-mcp-server-config', state: McpPrerequisiteState.MISSING }],
      });
      renderModalWithPrerequisites(
        { image: OPENSHIFT_MCP_IMAGE, serverName: 'openshift' },
        openShiftPrerequisites,
      );

      expect(screen.getByTestId('mcp-deploy-prerequisite-service-account')).toHaveTextContent(
        'Service accountmcp-viewerRequiredFound',
      );
      expect(
        screen.getByTestId('mcp-deploy-prerequisite-configmap-openshift-mcp-server-config'),
      ).toHaveTextContent(
        "Will be createdCreated with the catalog's default settings when you deploy.",
      );
    });

    it('should show only the requirements when the status is unknown', () => {
      mockUseMcpDeployPrerequisitesStatus.mockReturnValue({
        serviceAccounts: [{ name: 'mcp-viewer', state: McpPrerequisiteState.UNKNOWN }],
        configMaps: [],
      });
      renderModalWithPrerequisites(
        { image: OPENSHIFT_MCP_IMAGE, serverName: 'openshift' },
        openShiftPrerequisites,
      );

      expect(
        screen.queryByTestId('mcp-deploy-prerequisite-service-account-state'),
      ).not.toBeInTheDocument();
      expect(
        screen.getByTestId('mcp-deploy-prerequisite-configmap-openshift-mcp-server-config-state'),
      ).toHaveTextContent('Created if missing');
    });
  });

  describe('rows added by other packages', () => {
    const rowExtension = {
      type: 'mcp-deploy.prerequisites/row',
      pluginName: 'another-package',
      uid: 'guardrails-row',
      properties: { id: 'guardrails', component: () => Promise.resolve({ default: () => null }) },
    };
    const withRowExtension = () =>
      mockUseExtensions.mockImplementation((guard) =>
        guard === isMcpDeployPrerequisiteRowExtension ? [rowExtension] : [],
      );

    it('should render them in the panel with the project and image', async () => {
      withRowExtension();
      renderModalWithPrerequisites(
        { image: OPENSHIFT_MCP_IMAGE, serverName: 'openshift' },
        { serviceAccount: { required: true, suggestedName: 'mcp-viewer' } },
      );
      await userEvent.click(screen.getByTestId('mcp-deploy-namespace-select'));

      const row = within(screen.getByTestId('mcp-deploy-prerequisites')).getByTestId(
        'mock-extension',
      );
      expect(JSON.parse(row.getAttribute('data-props') ?? '')).toEqual({
        namespace: 'test-project',
        image: OPENSHIFT_MCP_IMAGE,
      });
    });

    it('should not show the panel for them alone', () => {
      withRowExtension();
      renderModalWithPrerequisites({ image: OPENSHIFT_MCP_IMAGE, serverName: 'openshift' }, {});
      expect(screen.queryByTestId('mcp-deploy-prerequisites')).not.toBeInTheDocument();
      expect(screen.queryByTestId('mock-extension')).not.toBeInTheDocument();
    });
  });

  it('should not show the prerequisites panel until the BFF recognises the image', () => {
    // No second copy of the image rule in the frontend: without the BFF's answer, no panel.
    setReadiness(null, false);
    render(
      <MemoryRouter>
        <McpDeployModal
          data={{ image: OPENSHIFT_MCP_IMAGE, serverName: 'openshift' }}
          prerequisites={{ serviceAccount: { required: true, suggestedName: 'mcp-viewer' } }}
          onClose={jest.fn()}
        />
      </MemoryRouter>,
    );
    expect(screen.queryByTestId('mcp-deploy-prerequisites')).not.toBeInTheDocument();
  });

  it('should not show the prerequisites panel when the server has none', () => {
    renderModalWithPrerequisites({ image: OPENSHIFT_MCP_IMAGE, serverName: 'openshift' }, {});
    expect(screen.queryByTestId('mcp-deploy-prerequisites')).not.toBeInTheDocument();
  });

  it('should not show the prerequisites panel for MCP servers other than OpenShift', () => {
    renderModalWithPrerequisites(
      { image: 'quay.io/mcp/mariadb:1.0', serverName: 'mariadb' },
      { secrets: [{ name: 'mariadb-credentials', description: 'Database credentials' }] },
    );
    expect(screen.queryByTestId('mcp-deploy-prerequisites')).not.toBeInTheDocument();
  });

  it('should send the default ConfigMaps of the OpenShift MCP server with the deploy request', async () => {
    mockCreateMcpDeployment.mockReturnValue(jest.fn().mockResolvedValue(mockDeployment()));
    const prerequisites: McpPrerequisites = {
      configMaps: [
        {
          name: 'openshift-mcp-server-config',
          description: 'Optional configuration for MCP server settings',
          keys: [{ key: 'config.toml', description: 'Config', defaultContent: 'port = "8080"\n' }],
        },
      ],
    };

    renderModalWithPrerequisites(
      { image: OPENSHIFT_MCP_IMAGE, displayName: 'OpenShift MCP', serverName: 'openshift' },
      prerequisites,
    );
    expect(
      screen.getByTestId('mcp-deploy-prerequisite-configmap-openshift-mcp-server-config'),
    ).toHaveTextContent('Created if missing');

    await userEvent.click(screen.getByTestId('mcp-deploy-namespace-select'));
    await userEvent.click(screen.getByTestId('modal-submit-button'));

    await waitFor(() => expect(mockCreateMcpDeployment).toHaveBeenCalled());
    const createCall = mockCreateMcpDeployment.mock.results[0].value as jest.Mock;
    expect(createCall).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        configMaps: [
          { name: 'openshift-mcp-server-config', data: { 'config.toml': 'port = "8080"\n' } },
        ],
      }),
    );
  });

  it('should not send default ConfigMaps for MCP servers other than OpenShift', async () => {
    mockCreateMcpDeployment.mockReturnValue(jest.fn().mockResolvedValue(mockDeployment()));

    renderModalWithPrerequisites(
      { image: 'quay.io/mcp/weather:1.2.0', displayName: 'Weather MCP', serverName: 'weather' },
      {
        configMaps: [
          {
            name: 'weather-config',
            description: 'Weather settings',
            keys: [
              { key: 'config.toml', description: 'Config', defaultContent: 'units = "metric"' },
            ],
          },
        ],
      },
    );

    await userEvent.click(screen.getByTestId('mcp-deploy-namespace-select'));
    await userEvent.click(screen.getByTestId('modal-submit-button'));

    await waitFor(() => expect(mockCreateMcpDeployment).toHaveBeenCalled());
    const createCall = mockCreateMcpDeployment.mock.results[0].value as jest.Mock;
    expect(createCall).not.toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ configMaps: expect.anything() }),
    );
  });

  it('should not show the prerequisites panel when editing a deployment', () => {
    renderModalWithPrerequisites(
      { name: 'my-server', image: OPENSHIFT_MCP_IMAGE, namespace: 'test-project' },
      { serviceAccount: { required: true, suggestedName: 'mcp-viewer' } },
    );
    expect(screen.queryByTestId('mcp-deploy-prerequisites')).not.toBeInTheDocument();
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
    mockUseMcpDeployPrerequisitesStatus.mockReturnValue(undefined);
    mockUseExtensions.mockImplementation(() => []);
    mockUseMcpDeploymentProgress.mockImplementation((created) => ({
      deployment: created,
      details: undefined,
      timedOut: false,
    }));
    mockCreateMcpDeployment.mockReturnValue(jest.fn().mockResolvedValue(mockDeployment()));
  });

  it('should check readiness only once a project is selected in the catalog flow', async () => {
    setReadiness(null, false);
    renderModal(ocpCatalogData);

    expect(mockUseMcpImageDeployReadiness).toHaveBeenLastCalledWith(undefined, OCP_IMAGE);
    expect(screen.queryByTestId('mcp-deploy-gateway-select')).not.toBeInTheDocument();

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

  it('should preselect the only Gateway and send it with its only wildcard listener', async () => {
    setReadiness({
      gatewayRequired: true,
      deployable: true,
      gateways: [gateway('mcp-gateway', publicAndWildcard)],
    });
    renderModal(ocpCatalogData);
    await userEvent.click(screen.getByTestId('mcp-deploy-namespace-select'));

    // A select with a single option shows it preselected and disabled.
    expect(screen.getByTestId('mcp-deploy-gateway-select')).toBeDisabled();
    expect(screen.getByTestId('mcp-deploy-gateway-select')).toHaveClass('pf-m-success');
    expect(screen.getByTestId('mcp-deploy-gateway-select')).toHaveTextContent('mcp-gateway');
    expect(screen.getByText(/^Namespace: gateway-system/)).toBeInTheDocument();
    expect(screen.getByTestId('mcp-deploy-listener-select')).toBeDisabled();
    expect(screen.getByTestId('mcp-deploy-listener-select')).toHaveTextContent('mcps');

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

  it('should preselect the listener when the only gateway has one listener', async () => {
    setReadiness({
      gatewayRequired: true,
      deployable: true,
      gateways: [gateway('mcp-gateway', [listener('mcps', '*.mcp.local')])],
    });
    renderModal(ocpCatalogData);
    await userEvent.click(screen.getByTestId('mcp-deploy-namespace-select'));

    expect(screen.getByTestId('mcp-deploy-listener-select')).toBeDisabled();
    expect(screen.getByTestId('mcp-deploy-listener-select')).toHaveTextContent('mcps');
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
    await userEvent.click(
      within(screen.getByTestId('mcp-deploy-listener-group')).getByRole('button', {
        name: 'More info',
      }),
    );
    expect(
      await screen.findByText(
        "The listener on this gateway that the MCP server's route attaches to. The server gets its own hostname under the listener's domain.",
      ),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByTestId('mcp-deploy-listener-select'));
    await userEvent.click(await screen.findByRole('option', { name: /team-b/ }));
    expect(getDeployButton()).toBeEnabled();

    await userEvent.click(getDeployButton());
    await waitFor(() => expect(mockCreateMcpDeployment).toHaveBeenCalled());
    expect(lastCreateRequest().gatewayRef).toEqual(expect.objectContaining({ listener: 'team-b' }));
  });

  it('should keep the chosen listener when the form comes back after a failed deploy', async () => {
    // The gateway select reports its only option again when it remounts; that must not
    // count as a new gateway choice, which would reset the listener.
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
    mockCreateMcpDeployment.mockReturnValue(jest.fn().mockRejectedValue(new Error('name taken')));
    renderModal(ocpCatalogData);
    await userEvent.click(screen.getByTestId('mcp-deploy-namespace-select'));
    await userEvent.click(screen.getByTestId('mcp-deploy-listener-select'));
    await userEvent.click(await screen.findByRole('option', { name: /team-b/ }));

    await userEvent.click(getDeployButton());
    expect(await screen.findByText('name taken')).toBeInTheDocument();

    expect(screen.getByTestId('mcp-deploy-listener-select')).toHaveTextContent('team-b');
    expect(getDeployButton()).toBeEnabled();
  });

  it('should say so when the chosen gateway is no longer available', async () => {
    const prod = gateway('mcp-gateway-prod', [listener('mcps', '*.mcp.local')]);
    const dev = gateway('mcp-gateway-dev', [listener('mcps', '*.dev.mcp.local')]);
    const team = gateway('mcp-gateway-team', [listener('mcps', '*.team.mcp.local')]);
    setReadiness({ gatewayRequired: true, deployable: true, gateways: [prod, dev, team] });
    const view = renderModal(ocpCatalogData);
    await userEvent.click(screen.getByTestId('mcp-deploy-namespace-select'));
    await userEvent.click(screen.getByTestId('mcp-deploy-gateway-select'));
    await userEvent.click(screen.getByRole('option', { name: /mcp-gateway-dev/ }));
    expect(screen.queryByTestId('mcp-deploy-gateway-lost')).not.toBeInTheDocument();

    // A later check no longer lists the chosen gateway: nothing is picked for the user.
    setReadiness({ gatewayRequired: true, deployable: true, gateways: [prod, team] });
    view.rerender(
      <MemoryRouter>
        <McpDeployModal data={ocpCatalogData} onClose={jest.fn()} />
      </MemoryRouter>,
    );
    expect(screen.getByTestId('mcp-deploy-gateway-lost')).toHaveTextContent(
      'The gateway you selected is no longer available. Check the selection before deploying.',
    );
    expect(screen.getByTestId('mcp-deploy-gateway-select')).toHaveTextContent('Select a gateway');
    expect(getDeployButton()).toBeDisabled();

    // Only one gateway is left: it is the selection now, and the user is told it changed.
    setReadiness({ gatewayRequired: true, deployable: true, gateways: [prod] });
    view.rerender(
      <MemoryRouter>
        <McpDeployModal data={ocpCatalogData} onClose={jest.fn()} />
      </MemoryRouter>,
    );
    expect(screen.getByTestId('mcp-deploy-gateway-select')).toHaveTextContent('mcp-gateway-prod');
    expect(screen.getByTestId('mcp-deploy-gateway-lost')).toBeInTheDocument();
  });

  it('should stop checking gateways once the deployment exists', async () => {
    setReadiness({
      gatewayRequired: true,
      deployable: true,
      gateways: [gateway('mcp-gateway', [listener('mcps', '*.mcp.local')])],
    });
    mockCreateMcpDeployment.mockReturnValue(jest.fn().mockResolvedValue(mockDeployment()));
    renderModal(ocpCatalogData);
    await userEvent.click(screen.getByTestId('mcp-deploy-namespace-select'));
    expect(mockUseMcpImageDeployReadiness).toHaveBeenLastCalledWith('test-project', OCP_IMAGE);

    await userEvent.click(getDeployButton());
    expect(await screen.findByTestId('mcp-deploy-progress')).toBeInTheDocument();
    expect(mockUseMcpImageDeployReadiness).toHaveBeenLastCalledWith(undefined, OCP_IMAGE);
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
    expect(screen.getByTestId('mcp-deploy-listener-select')).toBeDisabled();
    expect(screen.getByTestId('mcp-deploy-listener-select')).toHaveTextContent(
      'Select a gateway first',
    );

    await userEvent.click(screen.getByTestId('mcp-deploy-gateway-select'));
    expect(
      await screen.findAllByText('Namespace: gateway-system · Listener: mcps (*.mcp.local)'),
    ).toHaveLength(2);
    await userEvent.click(screen.getByRole('option', { name: /mcp-gateway-dev/ }));

    expect(screen.getByTestId('mcp-deploy-gateway-select')).toHaveTextContent('mcp-gateway-dev');
    expect(screen.getByTestId('mcp-deploy-listener-select')).toHaveTextContent('mcps');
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

    expect(screen.getByTestId('mcp-deploy-gateway-unavailable')).toBeDisabled();
    expect(screen.getByTestId('mcp-deploy-gateway-unavailable')).toHaveTextContent(value);
    expect(screen.getByTestId('mcp-deploy-listener-select')).toBeDisabled();
    expect(screen.getByTestId('mcp-deploy-listener-select')).toHaveTextContent(
      'No listener available',
    );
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

    expect(screen.getByTestId('mcp-deploy-gateway-unavailable')).toHaveTextContent(
      'Unable to check MCP gateway availability',
    );
    expect(screen.queryByTestId('mcp-deploy-gateway-docs-link')).not.toBeInTheDocument();
    expect(getDeployButton()).toBeDisabled();
  });

  it('should say so when the user may not deploy to the selected project', async () => {
    setReadiness(null, false, new McpDeployForbiddenError());
    renderModal(ocpCatalogData);
    await userEvent.click(screen.getByTestId('mcp-deploy-namespace-select'));

    expect(screen.getByTestId('mcp-deploy-gateway-unavailable')).toHaveTextContent(
      'No permission to deploy in this project',
    );
    expect(screen.getByTestId('mcp-deploy-gateway-helper-text')).toHaveTextContent(
      "You don't have permission to create MCP servers in this project. Select another project or contact your administrator.",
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
