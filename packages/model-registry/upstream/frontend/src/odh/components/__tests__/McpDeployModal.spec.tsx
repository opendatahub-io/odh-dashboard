import * as React from 'react';
import '@testing-library/jest-dom';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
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
  McpDeployPrerequisitesStatus,
  McpGatewayListener,
  McpPrerequisiteState,
  McpProgressState,
  McpServerDeployReadiness,
} from '~/odh/types/mcpDeploymentTypes';
import { McpGatewayFieldState } from '~/odh/utils/mcpGatewaySelection';
import { McpDeployForbiddenError } from '~/odh/utils/mcpDeployErrors';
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

jest.mock('@odh-dashboard/ui-core', () => ({
  ...jest.requireActual('@odh-dashboard/ui-core'),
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
const setPrerequisitesStatus = (status?: McpDeployPrerequisitesStatus, isChecking = false) =>
  mockUseMcpDeployPrerequisitesStatus.mockReturnValue({ status, isChecking });
const mockUseMcpDeploymentProgress = jest.mocked(useMcpDeploymentProgress);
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
    setPrerequisitesStatus(undefined);
    mockUseMcpDeploymentProgress.mockImplementation((created) => ({
      deployment: created,
      details: undefined,
      timedOut: false,
      checkedAt: Date.now(),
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

    await userEvent.click(screen.getByTestId('mcp-deploy-view-deployments-button'));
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
    expect(await screen.findByTestId('mcp-deploy-complete-alert')).toBeInTheDocument();
    expect(screen.queryByText('registration failed')).not.toBeInTheDocument();

    await userEvent.click(screen.getByTestId('mcp-deploy-view-deployments-button'));
    expect(onClose).toHaveBeenCalledWith(true);
    expect(screen.getByTestId('mcp-deploy-view-deployments-button')).toHaveAttribute(
      'href',
      '/ai-hub/mcp-servers/deployments/test-project',
    );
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

  it('should not close while the deployment is being created', async () => {
    const onClose = jest.fn();
    mockCreateMcpDeployment.mockReturnValue(
      jest.fn(
        () =>
          new Promise<never>(() => {
            // never settles
          }),
      ),
    );
    renderModal(
      { image: 'quay.io/mcp/weather:1.2.0', displayName: 'Weather MCP', serverName: 'weather' },
      undefined,
      onClose,
    );
    await userEvent.click(screen.getByTestId('mcp-deploy-namespace-select'));
    expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument();

    await userEvent.click(screen.getByTestId('modal-submit-button'));
    expect(screen.getByTestId('mcp-deploy-working-button')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Close' })).not.toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    expect(onClose).not.toHaveBeenCalled();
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

    it('should say the configuration was rejected in place of telling the user to wait', async () => {
      await deployWeather(
        mockDeployment([
          {
            type: McpConditionType.ACCEPTED,
            status: McpConditionStatus.FALSE,
            message: "Secret 'weather-credentials' not found in namespace 'test-project'",
          },
        ]),
      );

      expect(await screen.findByTestId('mcp-deploy-rejected-alert')).toHaveTextContent(
        'The configuration is invalid',
      );
      expect(screen.getByTestId('mcp-deploy-modal-title')).toHaveTextContent('Deployment created');
      expect(stepStatus('accepted')).toBe('failed');
      expect(screen.getByTestId('mcp-deploy-substep-operator-message')).toHaveTextContent(
        "Secret 'weather-credentials' not found in namespace 'test-project'",
      );
      expect(screen.queryByTestId('mcp-deploy-progress-note')).not.toBeInTheDocument();
      expect(screen.getByTestId('mcp-deploy-view-deployments-button')).toBeInTheDocument();
    });

    it('should show the latest state the progress hook reports', async () => {
      mockUseMcpDeploymentProgress.mockImplementation((created) => ({
        deployment: created ? mockDeployment() : undefined,
        details: undefined,
        timedOut: false,
        checkedAt: Date.now(),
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

    it('should say the server has not started after the timeout and point to the deployments page', async () => {
      mockUseMcpDeploymentProgress.mockImplementation((created) => ({
        deployment: created,
        details: undefined,
        timedOut: !!created,
        checkedAt: Date.now(),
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
      expect(screen.getByTestId('mcp-deploy-view-deployments-button')).toHaveAttribute(
        'href',
        '/ai-hub/mcp-servers/deployments/test-project',
      );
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
                {
                  type: 'Normal',
                  reason: 'Scheduled',
                  kind: 'Pod',
                  name: 'my-server-abc',
                  // Long enough ago for the warning after it to count as stuck.
                  timestamp: '2026-01-01T00:00:00Z',
                },
                {
                  type: 'Warning',
                  reason: 'Failed',
                  kind: 'Pod',
                  name: 'my-server-abc',
                  message: 'Failed to pull image "quay.io/mcp/weather:1.2.0"',
                  firstTimestamp: '2026-01-01T00:00:02Z',
                  timestamp: '2026-01-01T00:05:00Z',
                },
              ],
              gateway: {
                route: { state: McpProgressState.DONE },
                registration: { state: McpProgressState.PENDING, message: 'NotReady' },
              },
            }
          : undefined,
        timedOut: false,
        checkedAt: Date.now(),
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

    await userEvent.click(screen.getByTestId('mcp-deploy-view-deployments-button'));
    expect(screen.getByTestId('mcp-deploy-view-deployments-button')).toHaveAttribute(
      'href',
      '/ai-hub/mcp-servers/deployments/test-project',
    );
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
    expect(panel).toHaveTextContent('Prerequisites');
    expect(
      panel.compareDocumentPosition(screen.getByTestId('mcp-deploy-namespace-select')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(panel).toHaveTextContent('Service accountmcp-viewerRequiredNeeds view');
    expect(screen.getByTestId('mcp-deploy-prerequisite-service-account')).toHaveTextContent(
      /^mcp-viewerRequiredNeeds view/,
    );
    expect(panel).toHaveTextContent('ConfigMapopenshift-mcp-server-config');
    expect(
      screen.getByTestId('mcp-deploy-prerequisite-configmap-openshift-mcp-server-config'),
    ).toHaveTextContent(/^openshift-mcp-server-configOptionalOptional configuration$/);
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

    // Deploying creates this ConfigMap, so the check does not wait for it.
    const CREATED_ON_DEPLOY = ['openshift-mcp-server-config'];

    it('should check the named prerequisites in the selected project', async () => {
      renderModalWithPrerequisites(
        { image: OPENSHIFT_MCP_IMAGE, serverName: 'openshift' },
        openShiftPrerequisites,
      );
      expect(mockUseMcpDeployPrerequisitesStatus).toHaveBeenLastCalledWith(
        undefined,
        {
          serviceAccounts: ['mcp-viewer'],
          configMaps: ['openshift-mcp-server-config'],
          secrets: [],
        },
        CREATED_ON_DEPLOY,
      );

      await userEvent.click(screen.getByTestId('mcp-deploy-namespace-select'));
      expect(mockUseMcpDeployPrerequisitesStatus).toHaveBeenLastCalledWith(
        'test-project',
        {
          serviceAccounts: ['mcp-viewer'],
          configMaps: ['openshift-mcp-server-config'],
          secrets: [],
        },
        CREATED_ON_DEPLOY,
      );
    });

    it('should check prerequisites for a server that needs no gateway', async () => {
      renderModalWithPrerequisites(
        { image: 'quay.io/mcp/weather:1.2.0', serverName: 'weather' },
        openShiftPrerequisites,
      );
      await userEvent.click(screen.getByTestId('mcp-deploy-namespace-select'));
      expect(mockUseMcpDeployPrerequisitesStatus).toHaveBeenLastCalledWith(
        'test-project',
        {
          serviceAccounts: ['mcp-viewer'],
          configMaps: ['openshift-mcp-server-config'],
          secrets: [],
        },
        CREATED_ON_DEPLOY,
      );
    });

    it('should show a missing service account and a ConfigMap the project already has', () => {
      setPrerequisitesStatus({
        serviceAccounts: [{ name: 'mcp-viewer', state: McpPrerequisiteState.MISSING }],
        configMaps: [{ name: 'openshift-mcp-server-config', state: McpPrerequisiteState.FOUND }],
        secrets: [],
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
      setPrerequisitesStatus({
        serviceAccounts: [{ name: 'mcp-viewer', state: McpPrerequisiteState.FOUND }],
        configMaps: [{ name: 'openshift-mcp-server-config', state: McpPrerequisiteState.MISSING }],
        secrets: [],
      });
      renderModalWithPrerequisites(
        { image: OPENSHIFT_MCP_IMAGE, serverName: 'openshift' },
        openShiftPrerequisites,
      );

      expect(screen.getByTestId('mcp-deploy-prerequisite-service-account')).toHaveTextContent(
        /^mcp-viewerRequiredFound/,
      );
      expect(
        screen.getByTestId('mcp-deploy-prerequisite-service-account-description'),
      ).toHaveTextContent('Needs view. The MCP server runs as this service account.');
      const configMap = 'mcp-deploy-prerequisite-configmap-openshift-mcp-server-config';
      expect(screen.getByTestId(`${configMap}-state`)).toHaveTextContent('Will be created');
      expect(screen.getByTestId(`${configMap}-description`)).toHaveTextContent(
        "Created with the catalog's default settings when you deploy.",
      );
    });

    it('should show the content a ConfigMap will be created with, on request', async () => {
      setPrerequisitesStatus({
        serviceAccounts: [],
        configMaps: [{ name: 'openshift-mcp-server-config', state: McpPrerequisiteState.MISSING }],
        secrets: [],
      });
      renderModalWithPrerequisites(
        { image: OPENSHIFT_MCP_IMAGE, serverName: 'openshift' },
        openShiftPrerequisites,
      );
      const configMap = 'mcp-deploy-prerequisite-configmap-openshift-mcp-server-config';
      expect(screen.queryByTestId(`${configMap}-content-popover`)).not.toBeInTheDocument();

      await userEvent.click(screen.getByTestId(`${configMap}-view-content`));
      const popover = await screen.findByTestId(`${configMap}-content-popover`);
      expect(popover).toHaveTextContent('ConfigMap content');
      expect(popover).toHaveTextContent('Deploying creates the ConfigMap with this content.');
      expect(popover).toHaveTextContent('config.toml: |');
      expect(within(popover).getByTestId(`${configMap}-content-copy`)).toBeInTheDocument();
    });

    it('should not offer the default content of a ConfigMap the project already has', () => {
      setPrerequisitesStatus({
        serviceAccounts: [],
        configMaps: [{ name: 'openshift-mcp-server-config', state: McpPrerequisiteState.FOUND }],
        secrets: [],
      });
      renderModalWithPrerequisites(
        { image: OPENSHIFT_MCP_IMAGE, serverName: 'openshift' },
        openShiftPrerequisites,
      );
      expect(
        screen.queryByTestId(
          'mcp-deploy-prerequisite-configmap-openshift-mcp-server-config-view-content',
        ),
      ).not.toBeInTheDocument();
    });

    it('should show only the requirements when the status is unknown', () => {
      setPrerequisitesStatus({
        serviceAccounts: [{ name: 'mcp-viewer', state: McpPrerequisiteState.UNKNOWN }],
        configMaps: [],
        secrets: [],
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

  it('should show the prerequisites panel before the gateway check has answered', () => {
    // The panel comes from the catalog entry; only the gateway field waits for the BFF.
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
    expect(screen.getByTestId('mcp-deploy-prerequisites')).toBeInTheDocument();
  });

  it('should not show the prerequisites panel when the server has none', () => {
    renderModalWithPrerequisites({ image: OPENSHIFT_MCP_IMAGE, serverName: 'openshift' }, {});
    expect(screen.queryByTestId('mcp-deploy-prerequisites')).not.toBeInTheDocument();
  });

  describe('grouped prerequisites', () => {
    const variable = (name: string, required = false) => ({
      name,
      description: `About ${name}`,
      required,
    });
    const mariadb: McpPrerequisites = {
      secrets: [
        {
          name: 'mariadb-credentials',
          description:
            'kubectl create secret generic mariadb-credentials --from-literal=db-user=<DB_USER> --from-literal=db-host=db.example.com',
          keys: [{ key: 'db-user', description: 'User', required: true }],
        },
      ],
      environmentVariables: [
        variable('DB_NAME'),
        variable('DB_HOST', true),
        variable('DB_PORT'),
        variable('ALLOWED_HOSTS', true),
      ],
    };
    const data = { image: 'quay.io/mcp/mariadb:1.0', serverName: 'mariadb' };

    it('should list project objects first and environment variables under their own heading', () => {
      renderModalWithPrerequisites(data, mariadb);

      const panel = screen.getByTestId('mcp-deploy-prerequisites');
      expect(panel).toHaveTextContent('Prerequisites');
      expect(panel).toHaveTextContent(
        'This MCP server needs the following in the selected project. Set them up before deploying.',
      );
      const project = screen.getByTestId('mcp-deploy-prerequisites-project');
      expect(project).toHaveTextContent('Secretmariadb-credentialsRequired');
      expect(
        within(project).getByTestId('mcp-deploy-prerequisite-secret-mariadb-credentials'),
      ).toHaveTextContent(/^mariadb-credentialsRequired/);
      const environment = screen.getByTestId('mcp-deploy-prerequisites-environment');
      expect(environment).toHaveTextContent('Set the following in the YAML configuration below.');
      // The kind is said once for all the variables, then each reads name, label, what it is for.
      expect(within(environment).getAllByText('Environment variable')).toHaveLength(1);
      expect(
        within(environment).getByTestId('mcp-deploy-prerequisite-env-DB_HOST'),
      ).toHaveTextContent(/^DB_HOSTRequiredMissingAbout DB_HOST$/);
    });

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
      expect(state('DB_HOST')).toHaveClass('pf-m-warning');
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

    it('should show no state for the variables while the YAML cannot be read', () => {
      renderModalWithPrerequisites({ ...data, yaml: 'config:\n  env: [\n' }, mariadb);

      expect(
        screen.queryByTestId('mcp-deploy-prerequisite-env-DB_HOST-state'),
      ).not.toBeInTheDocument();
      expect(screen.getByTestId('mcp-deploy-prerequisite-env-DB_HOST')).toHaveTextContent(
        /^DB_HOSTRequiredAbout DB_HOST$/,
      );
    });

    it('should say that nothing is required when every prerequisite is optional', () => {
      renderModalWithPrerequisites(data, {
        environmentVariables: [variable('LOG_LEVEL'), variable('TIMEOUT')],
      });
      expect(screen.getByTestId('mcp-deploy-prerequisites-intro')).toHaveTextContent(
        'This MCP server can use the following. None of them is required to deploy.',
      );
    });

    it('should say what the server needs when a prerequisite is required', () => {
      renderModalWithPrerequisites(data, mariadb);
      expect(screen.getByTestId('mcp-deploy-prerequisites-intro')).toHaveTextContent(
        'This MCP server needs the following in the selected project. Set them up before deploying.',
      );
    });

    it('should list required variables before optional ones', () => {
      renderModalWithPrerequisites(data, mariadb);
      const rows = within(screen.getByTestId('mcp-deploy-prerequisites-environment'))
        .getAllByTestId(/^mcp-deploy-prerequisite-env-[A-Z_]+$/)
        .map((row) => row.getAttribute('data-testid'));
      expect(rows).toEqual([
        'mcp-deploy-prerequisite-env-DB_HOST',
        'mcp-deploy-prerequisite-env-ALLOWED_HOSTS',
        'mcp-deploy-prerequisite-env-DB_NAME',
        'mcp-deploy-prerequisite-env-DB_PORT',
      ]);
    });

    it('should show a secret as found or missing, with its command in a popover', async () => {
      setPrerequisitesStatus({
        serviceAccounts: [],
        configMaps: [],
        secrets: [{ name: 'mariadb-credentials', state: McpPrerequisiteState.MISSING }],
      });
      renderModalWithPrerequisites(data, mariadb);

      expect(mockUseMcpDeployPrerequisitesStatus).toHaveBeenLastCalledWith(
        undefined,
        {
          serviceAccounts: [],
          configMaps: [],
          secrets: ['mariadb-credentials'],
        },
        [],
      );
      expect(
        screen.getByTestId('mcp-deploy-prerequisite-secret-mariadb-credentials-state'),
      ).toHaveTextContent('Missing');
      // The command stays out of the way until it is asked for.
      expect(
        screen.queryByTestId('mcp-deploy-prerequisite-secret-mariadb-credentials-popover'),
      ).not.toBeInTheDocument();
      await userEvent.click(
        screen.getByTestId('mcp-deploy-prerequisite-secret-mariadb-credentials-view-command'),
      );
      const popover = await screen.findByTestId(
        'mcp-deploy-prerequisite-secret-mariadb-credentials-popover',
      );
      expect(
        screen.getByTestId('mcp-deploy-prerequisite-secret-mariadb-credentials-view-command'),
      ).toHaveTextContent('View create command');
      expect(popover).toHaveTextContent('Create the secret');
      expect(popover).toHaveTextContent(
        'Run this in the selected project, with your own values in place of the examples.',
      );
      expect(popover).toHaveTextContent(
        'kubectl create secret generic mariadb-credentials --from-literal=db-user=<DB_USER> --from-literal=db-host=db.example.com',
      );
      expect(
        within(popover).getByTestId('mcp-deploy-prerequisite-secret-mariadb-credentials-copy'),
      ).toBeInTheDocument();
    });

    it('should say it is checking the project until the answer arrives', () => {
      setPrerequisitesStatus(undefined, true);
      renderModalWithPrerequisites(data, mariadb);

      const secret = screen.getByTestId('mcp-deploy-prerequisite-secret-mariadb-credentials');
      expect(secret).toHaveTextContent('mariadb-credentialsRequiredChecking');
      expect(
        screen.getByTestId('mcp-deploy-prerequisite-secret-mariadb-credentials-checking'),
      ).toBeInTheDocument();
      expect(
        screen.queryByTestId('mcp-deploy-prerequisite-secret-mariadb-credentials-state'),
      ).not.toBeInTheDocument();
      // A variable is set in the YAML, so the project is never asked about it.
      expect(
        screen.queryByTestId('mcp-deploy-prerequisite-env-DB_HOST-checking'),
      ).not.toBeInTheDocument();
    });

    it('should show the answer in place of the checking label once it is in', () => {
      setPrerequisitesStatus({
        serviceAccounts: [],
        configMaps: [],
        secrets: [{ name: 'mariadb-credentials', state: McpPrerequisiteState.FOUND }],
      });
      renderModalWithPrerequisites(data, mariadb);

      expect(
        screen.queryByTestId('mcp-deploy-prerequisite-secret-mariadb-credentials-checking'),
      ).not.toBeInTheDocument();
      expect(
        screen.getByTestId('mcp-deploy-prerequisite-secret-mariadb-credentials-state'),
      ).toHaveTextContent('Found');
    });

    it('should warn about a missing required prerequisite and only note a missing optional one', () => {
      setPrerequisitesStatus({
        serviceAccounts: [],
        configMaps: [],
        secrets: [
          { name: 'mariadb-credentials', state: McpPrerequisiteState.MISSING },
          { name: 'mariadb-extras', state: McpPrerequisiteState.MISSING },
        ],
      });
      renderModalWithPrerequisites(data, {
        secrets: [
          ...(mariadb.secrets ?? []),
          {
            name: 'mariadb-extras',
            description: 'kubectl create secret generic mariadb-extras --from-literal=tls=x',
            keys: [{ key: 'tls', description: 'TLS', required: false }],
          },
        ],
      });

      // Two secrets, one label for both.
      expect(
        within(screen.getByTestId('mcp-deploy-prerequisites-project')).getAllByText('Secret'),
      ).toHaveLength(1);
      const required = screen.getByTestId('mcp-deploy-prerequisite-secret-mariadb-credentials');
      const optional = screen.getByTestId('mcp-deploy-prerequisite-secret-mariadb-extras');
      expect(required).toHaveTextContent('Required');
      expect(optional).toHaveTextContent('Optional');
      const requiredState = screen.getByTestId(
        'mcp-deploy-prerequisite-secret-mariadb-credentials-state',
      );
      const optionalState = screen.getByTestId(
        'mcp-deploy-prerequisite-secret-mariadb-extras-state',
      );
      expect(requiredState).toHaveTextContent('Missing');
      expect(optionalState).toHaveTextContent('Missing');
      expect(requiredState).toHaveClass('pf-m-warning');
      expect(optionalState).not.toHaveClass('pf-m-warning');
    });

    it('should list the first four variables and put the rest behind Show more', async () => {
      renderModalWithPrerequisites(data, mariadb);
      // Four variables: all listed, nothing to show more of.
      expect(screen.getByTestId('mcp-deploy-prerequisite-env-DB_PORT')).toBeInTheDocument();
      expect(
        screen.queryByTestId('mcp-deploy-prerequisites-environment-toggle'),
      ).not.toBeInTheDocument();

      cleanup();
      renderModalWithPrerequisites(data, {
        environmentVariables: [
          ...(mariadb.environmentVariables ?? []),
          variable('MCP_READ_ONLY'),
          variable('LOG_LEVEL'),
        ],
      });
      // Six variables: the two required ones and the first two optional ones are listed.
      expect(screen.getByTestId('mcp-deploy-prerequisite-env-DB_HOST')).toBeInTheDocument();
      expect(screen.getByTestId('mcp-deploy-prerequisite-env-ALLOWED_HOSTS')).toBeInTheDocument();
      expect(screen.getByTestId('mcp-deploy-prerequisite-env-DB_NAME')).toBeInTheDocument();
      expect(screen.getByTestId('mcp-deploy-prerequisite-env-DB_PORT')).toBeInTheDocument();
      expect(
        screen.queryByTestId('mcp-deploy-prerequisite-env-MCP_READ_ONLY'),
      ).not.toBeInTheDocument();
      expect(screen.queryByTestId('mcp-deploy-prerequisite-env-LOG_LEVEL')).not.toBeInTheDocument();

      const toggle = screen.getByTestId('mcp-deploy-prerequisites-environment-toggle');
      expect(toggle).toHaveTextContent('Show 2 more');
      expect(toggle).toHaveAttribute('aria-expanded', 'false');

      await userEvent.click(toggle);
      expect(screen.getByTestId('mcp-deploy-prerequisite-env-MCP_READ_ONLY')).toBeInTheDocument();
      expect(screen.getByTestId('mcp-deploy-prerequisite-env-LOG_LEVEL')).toBeInTheDocument();
      expect(toggle).toHaveTextContent('Show less');
      expect(toggle).toHaveAttribute('aria-expanded', 'true');

      await userEvent.click(toggle);
      expect(screen.queryByTestId('mcp-deploy-prerequisite-env-LOG_LEVEL')).not.toBeInTheDocument();
    });

    it('should leave out a heading that has nothing under it', () => {
      renderModalWithPrerequisites(data, { secrets: mariadb.secrets });
      expect(screen.getByTestId('mcp-deploy-prerequisites-project')).toBeInTheDocument();
      expect(screen.queryByTestId('mcp-deploy-prerequisites-environment')).not.toBeInTheDocument();

      cleanup();
      renderModalWithPrerequisites(data, { environmentVariables: mariadb.environmentVariables });
      expect(screen.queryByTestId('mcp-deploy-prerequisites-project')).not.toBeInTheDocument();
      expect(screen.getByTestId('mcp-deploy-prerequisites-environment')).toBeInTheDocument();
    });
  });

  it('should show the prerequisites panel for a server that needs no gateway', () => {
    renderModalWithPrerequisites(
      { image: 'quay.io/mcp/mariadb:1.0', serverName: 'mariadb' },
      { secrets: [{ name: 'mariadb-credentials', description: 'Database credentials' }] },
    );
    expect(screen.getByTestId('mcp-deploy-prerequisites')).toBeInTheDocument();
    expect(
      screen.getByTestId('mcp-deploy-prerequisite-secret-mariadb-credentials'),
    ).toHaveTextContent('mariadb-credentials');
    expect(screen.queryByText('MCP gateway')).not.toBeInTheDocument();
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

  it('should send the default ConfigMaps of a server that needs no gateway', async () => {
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
    expect(createCall).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        configMaps: [{ name: 'weather-config', data: { 'config.toml': 'units = "metric"' } }],
      }),
    );
    expect(createCall).not.toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ gatewayRef: expect.anything() }),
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
    // Nothing checked yet. A test that needs an answer sets its own.
    setReadiness(null, false);
    setPrerequisitesStatus(undefined);
    mockUseMcpDeploymentProgress.mockImplementation((created) => ({
      deployment: created,
      details: undefined,
      timedOut: false,
      checkedAt: Date.now(),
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

    // The select is disabled with one gateway, so dismissing the warning is how it is accepted.
    await userEvent.click(screen.getByTestId('mcp-deploy-gateway-lost-dismiss'));
    expect(screen.queryByTestId('mcp-deploy-gateway-lost')).not.toBeInTheDocument();
    expect(screen.getByTestId('mcp-deploy-gateway-select')).toHaveTextContent('mcp-gateway-prod');
    expect(getDeployButton()).toBeEnabled();
  });

  it('should say so when the chosen listener is no longer available', async () => {
    const teamA = listener('team-a', '*.a.mcp.local');
    const teamB = listener('team-b', '*.b.mcp.local');
    const teamC = listener('team-c', '*.c.mcp.local');
    const withListeners = (...listeners: McpGatewayListener[]) =>
      setReadiness({
        gatewayRequired: true,
        deployable: true,
        gateways: [gateway('mcp-gateway', listeners)],
      });
    const rerender = (view: ReturnType<typeof renderModal>) =>
      view.rerender(
        <MemoryRouter>
          <McpDeployModal data={ocpCatalogData} onClose={jest.fn()} />
        </MemoryRouter>,
      );
    withListeners(teamA, teamB, teamC);
    const view = renderModal(ocpCatalogData);
    await userEvent.click(screen.getByTestId('mcp-deploy-namespace-select'));
    await userEvent.click(screen.getByTestId('mcp-deploy-listener-select'));
    await userEvent.click(await screen.findByRole('option', { name: /team-b/ }));
    expect(screen.queryByTestId('mcp-deploy-listener-lost')).not.toBeInTheDocument();
    expect(getDeployButton()).toBeEnabled();

    // A later check no longer lists the chosen listener: nothing is picked for the user.
    withListeners(teamA, teamC);
    rerender(view);
    expect(screen.getByTestId('mcp-deploy-listener-lost')).toHaveTextContent(
      'The listener you selected is no longer available. Check the selection before deploying.',
    );
    expect(screen.getByTestId('mcp-deploy-listener-select')).not.toHaveTextContent('team-b');
    expect(getDeployButton()).toBeDisabled();

    // Picking another one settles it.
    await userEvent.click(screen.getByTestId('mcp-deploy-listener-select'));
    await userEvent.click(await screen.findByRole('option', { name: /team-c/ }));
    expect(screen.queryByTestId('mcp-deploy-listener-lost')).not.toBeInTheDocument();
    expect(getDeployButton()).toBeEnabled();

    // Only one listener is left: it is the selection now, and the user is told it changed.
    withListeners(teamA);
    rerender(view);
    expect(screen.getByTestId('mcp-deploy-listener-select')).toHaveTextContent('team-a');
    expect(screen.getByTestId('mcp-deploy-listener-lost')).toBeInTheDocument();

    await userEvent.click(screen.getByTestId('mcp-deploy-listener-lost-dismiss'));
    expect(screen.queryByTestId('mcp-deploy-listener-lost')).not.toBeInTheDocument();
    expect(screen.getByTestId('mcp-deploy-listener-select')).toHaveTextContent('team-a');
    expect(getDeployButton()).toBeEnabled();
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
      'Contact your administrator to make an MCP gateway available.',
    ],
    [
      McpDeployReadinessReason.NO_WILDCARD_LISTENER,
      'No MCP gateway with a wildcard listener on this cluster',
      'An MCP gateway is available, but none of its listeners has a wildcard hostname. Contact your administrator.',
    ],
    [
      McpDeployReadinessReason.OPERATOR_NOT_READY,
      'MCP lifecycle operator is not ready',
      'Try again later or contact your administrator.',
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

  it('should keep the gateway field when a later check fails', async () => {
    const answer: McpServerDeployReadiness = {
      gatewayRequired: true,
      deployable: true,
      gateways: [gateway('mcp-gateway', [listener('mcps', '*.mcp.local')])],
    };
    setReadiness(answer);
    const view = renderModal(ocpCatalogData);
    await userEvent.click(screen.getByTestId('mcp-deploy-namespace-select'));
    expect(getDeployButton()).toBeEnabled();

    // The hook keeps its last answer and reports the failed re-check beside it.
    setReadiness(answer, true, new Error('timeout'));
    view.rerender(
      <MemoryRouter>
        <McpDeployModal data={ocpCatalogData} onClose={jest.fn()} />
      </MemoryRouter>,
    );
    expect(screen.queryByTestId('mcp-deploy-gateway-unavailable')).not.toBeInTheDocument();
    expect(screen.getByTestId('mcp-deploy-gateway-select')).toHaveTextContent('mcp-gateway');
    expect(getDeployButton()).toBeEnabled();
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
