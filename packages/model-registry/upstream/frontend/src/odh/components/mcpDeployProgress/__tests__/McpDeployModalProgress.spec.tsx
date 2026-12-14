import * as React from 'react';
import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { Modal } from '@patternfly/react-core';
import McpDeployModalProgress from '~/odh/components/mcpDeployProgress/McpDeployModalProgress';
import useMcpDeploymentProgress from '~/odh/components/mcpDeployProgress/useMcpDeploymentProgress';
import {
  McpAvailableReason,
  McpConditionStatus,
  McpConditionType,
  type McpDeployment,
  type McpDeploymentCondition,
  type McpDeploymentProgress,
} from '~/odh/types/mcpDeploymentTypes';
import { McpDeployReadFailure } from '~/odh/components/mcpDeployProgress/const';
import {
  mockCrashLoopingConditions,
  mockMcpDeployment,
  mockReadyConditions,
  mockScaledToZeroConditions,
} from '~/__mocks__/mockMcpDeployment';

jest.mock('~/odh/components/mcpDeployProgress/useMcpDeploymentProgress', () => ({
  __esModule: true,
  default: jest.fn(),
}));

const mockUseMcpDeploymentProgress = jest.mocked(useMcpDeploymentProgress);

const ACCEPTED: McpDeploymentCondition = {
  type: McpConditionType.ACCEPTED,
  status: McpConditionStatus.TRUE,
};

const mockDeployment = (conditions: McpDeploymentCondition[]): McpDeployment =>
  mockMcpDeployment({ name: 'my-server', namespace: 'test-project', uid: 'uid-1', conditions });

const renderProgress = (created?: McpDeployment, onClose = jest.fn()) =>
  render(
    <MemoryRouter>
      <Modal isOpen>
        <McpDeployModalProgress
          created={created}
          description="Your MCP server was deployed."
          version="1.2.0"
          deploymentsUrl="/ai-hub/mcp-servers/deployments/test-project"
          onClose={onClose}
        />
      </Modal>
    </MemoryRouter>,
  );

const stepStatus = (key: string) =>
  screen.getByTestId(`mcp-deploy-step-${key}`).getAttribute('data-status');

const substepStatus = (key: string) =>
  screen.getByTestId(`mcp-deploy-substep-${key}`).getAttribute('data-status');

const title = () => screen.getByTestId('mcp-deploy-modal-title');

const mockProgress = (result: Partial<ReturnType<typeof useMcpDeploymentProgress>>): void => {
  mockUseMcpDeploymentProgress.mockImplementation((created) => ({
    deployment: created,
    details: undefined,
    timedOut: false,
    readFailure: undefined,
    ...result,
  }));
};

describe('McpDeployModalProgress', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockProgress({});
  });

  it('should show the create step in progress and no way out before the deployment exists', async () => {
    renderProgress(undefined);

    expect(mockUseMcpDeploymentProgress).toHaveBeenLastCalledWith(undefined);
    expect(title()).toHaveTextContent('Deploying MCP server');
    expect(screen.getByTestId('mcp-deploy-step-create')).toHaveTextContent('Create the MCP server');
    expect(stepStatus('create')).toBe('inProgress');
    expect(stepStatus('accepted')).toBe('pending');
    expect(stepStatus('ready')).toBe('pending');
    expect(screen.queryByTestId('mcp-deploy-step-gateway')).not.toBeInTheDocument();
    expect(screen.queryByTestId('mcp-deploy-view-deployments-button')).not.toBeInTheDocument();
    expect(screen.queryByTestId('mcp-deploy-progress-note')).not.toBeInTheDocument();

    // aria-disabled rather than disabled, so focus stays in the dialog.
    const working = screen.getByTestId('mcp-deploy-working-button');
    expect(working).toHaveAttribute('aria-disabled', 'true');
    expect(working).toBeEnabled();
    await userEvent.tab();
    expect(working).toHaveFocus();
    await userEvent.tab();
    expect(working).toHaveFocus();
  });

  it('should follow the server while it starts and let the user leave', async () => {
    const onClose = jest.fn();
    const created = mockDeployment([
      ACCEPTED,
      {
        type: McpConditionType.AVAILABLE,
        status: McpConditionStatus.FALSE,
        message: 'No ready replicas',
      },
    ]);
    renderProgress(created, onClose);

    expect(mockUseMcpDeploymentProgress).toHaveBeenLastCalledWith(created);
    expect(title()).toHaveTextContent('Deploying MCP server');
    expect(screen.getByTestId('mcp-deploy-progress-note')).toBeInTheDocument();
    expect(stepStatus('create')).toBe('done');
    expect(stepStatus('accepted')).toBe('done');
    expect(stepStatus('ready')).toBe('inProgress');
    expect(screen.getByTestId('mcp-deploy-step-ready-message')).toHaveTextContent(
      'No ready replicas',
    );
    expect(screen.queryByTestId('mcp-deploy-complete-alert')).not.toBeInTheDocument();
    expect(screen.queryByTestId('mcp-deploy-working-button')).not.toBeInTheDocument();
    expect(screen.getByTestId('mcp-deploy-view-deployments-button')).toHaveAttribute(
      'href',
      '/ai-hub/mcp-servers/deployments/test-project',
    );

    await userEvent.click(screen.getByTestId('mcp-deploy-close-button'));
    expect(onClose).toHaveBeenCalledTimes(1);
    await userEvent.click(screen.getByTestId('mcp-deploy-view-deployments-button'));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('should say the server is running once the latest read says so', () => {
    mockProgress({ deployment: mockDeployment(mockReadyConditions()) });
    renderProgress(mockDeployment([]));

    expect(title()).toHaveTextContent('Deployment complete');
    expect(screen.getByTestId('mcp-deploy-complete-alert')).toHaveTextContent(
      'MCP server is running',
    );
    expect(screen.getByTestId('mcp-deploy-complete-alert')).toHaveAttribute('aria-live', 'polite');
    expect(screen.getByTestId('mcp-deploy-complete-alert')).toHaveTextContent(
      'Your MCP server was deployed.',
    );
    expect(screen.getByTestId('mcp-deploy-complete-version')).toHaveTextContent('Version: 1.2.0');
    expect(stepStatus('ready')).toBe('done');
    expect(screen.queryByTestId('mcp-deploy-progress-note')).not.toBeInTheDocument();
  });

  it('should say the configuration was rejected, with the reason, in place of telling the user to wait', () => {
    renderProgress(
      mockDeployment([
        {
          type: McpConditionType.ACCEPTED,
          status: McpConditionStatus.FALSE,
          message: "Secret 'weather-credentials' not found in namespace 'test-project'",
        },
      ]),
    );

    expect(title()).toHaveTextContent('Deployment created');
    expect(screen.getByTestId('mcp-deploy-invalid-alert')).toHaveTextContent(
      'Configuration invalid',
    );
    expect(screen.getByTestId('mcp-deploy-invalid-alert')).toHaveAttribute('aria-live', 'polite');
    expect(stepStatus('accepted')).toBe('failed');
    expect(stepStatus('ready')).toBe('pending');
    expect(screen.getByTestId('mcp-deploy-substep-operator')).toHaveTextContent(
      'MCP lifecycle operator status: Rejected',
    );
    expect(screen.getByTestId('mcp-deploy-substep-operator-message')).toHaveTextContent(
      "Secret 'weather-credentials' not found in namespace 'test-project'",
    );
    expect(screen.queryByTestId('mcp-deploy-progress-note')).not.toBeInTheDocument();
    expect(screen.getByTestId('mcp-deploy-view-deployments-button')).toBeInTheDocument();
  });

  it('should say the configuration is invalid when the workload reports it, as the deployments table does', () => {
    mockProgress({ timedOut: true });
    renderProgress(
      mockDeployment([
        ACCEPTED,
        {
          type: McpConditionType.AVAILABLE,
          status: McpConditionStatus.FALSE,
          reason: McpAvailableReason.CONFIGURATION_INVALID,
          message: 'port 8080 is not exposed',
        },
      ]),
    );

    expect(title()).toHaveTextContent('Deployment created');
    expect(screen.getByTestId('mcp-deploy-invalid-alert')).toHaveTextContent(
      'Configuration invalid',
    );
    expect(stepStatus('accepted')).toBe('done');
    expect(stepStatus('ready')).toBe('failed');
    expect(screen.getByTestId('mcp-deploy-step-ready-message')).toHaveTextContent(
      'port 8080 is not exposed',
    );
    expect(screen.queryByTestId('mcp-deploy-progress-note')).not.toBeInTheDocument();
    expect(screen.queryByTestId('mcp-deploy-pending-alert')).not.toBeInTheDocument();
  });

  it('should say a server is scaled to zero and not show it as starting', () => {
    mockProgress({ timedOut: true });
    renderProgress(
      mockDeployment(mockScaledToZeroConditions('Server is ready (scaled to 0 replicas)')),
    );

    expect(title()).toHaveTextContent('Deployment created');
    const alert = screen.getByTestId('mcp-deploy-scaled-to-zero-alert');
    expect(alert).toHaveTextContent('Scaled to zero');
    expect(alert).toHaveTextContent('The server starts when it is scaled up.');
    expect(screen.queryByText(/Server is ready/)).not.toBeInTheDocument();
    expect(alert).toHaveAttribute('aria-live', 'polite');
    expect(stepStatus('ready')).toBe('pending');
    expect(screen.queryByTestId('mcp-deploy-progress-note')).not.toBeInTheDocument();
    expect(screen.queryByTestId('mcp-deploy-pending-alert')).not.toBeInTheDocument();
  });

  it('should say the server has not started after the timeout', () => {
    mockProgress({ timedOut: true });
    renderProgress(mockDeployment([ACCEPTED]));

    expect(title()).toHaveTextContent('Deployment created');
    expect(screen.getByTestId('mcp-deploy-pending-alert')).toHaveTextContent(
      "The MCP server hasn't started yet",
    );
    expect(screen.getByTestId('mcp-deploy-pending-alert')).toHaveAttribute('aria-live', 'polite');
    expect(stepStatus('ready')).toBe('inProgress');
    expect(screen.queryByTestId('mcp-deploy-progress-note')).not.toBeInTheDocument();
  });

  it.each([
    [McpDeployReadFailure.NOT_FOUND, 'The MCP server no longer exists'],
    [McpDeployReadFailure.NOT_ALLOWED, "The MCP server can't be read"],
  ])('should stop showing steps and say why when the read failure is %s', (readFailure, text) => {
    mockProgress({ readFailure });
    renderProgress(mockDeployment([ACCEPTED]));

    expect(title()).toHaveTextContent('Deployment created');
    const alert = screen.getByTestId('mcp-deploy-read-failure-alert');
    expect(alert).toHaveTextContent(text);
    expect(alert).toHaveTextContent('This dialog has stopped checking.');
    expect(alert).toHaveAttribute('aria-live', 'polite');
    expect(screen.queryByTestId('mcp-deploy-step-ready')).not.toBeInTheDocument();
    expect(screen.queryByTestId('mcp-deploy-progress-note')).not.toBeInTheDocument();
    expect(screen.getByTestId('mcp-deploy-view-deployments-button')).toBeInTheDocument();
    expect(screen.getByTestId('mcp-deploy-close-button')).toBeInTheDocument();
  });

  describe('with the startup details', () => {
    const gatewayMessage =
      'Waiting for gateway integration controller to register binding; ' +
      'if this persists, verify that a controller for provider "kuadrant" is running';
    const gatewayConditions: McpDeploymentCondition[] = [
      ACCEPTED,
      {
        type: McpConditionType.GATEWAY_REGISTERED,
        status: McpConditionStatus.FALSE,
        reason: 'GatewayNotRegistered',
        message: gatewayMessage,
      },
    ];
    const withDetails = (details: McpDeploymentProgress) => mockProgress({ details });

    it('should not show a gateway step for a server the details report no gateway for', () => {
      withDetails({ hasGateway: false, eventsReadable: true, events: [] });
      renderProgress(mockDeployment(gatewayConditions));

      expect(screen.queryByTestId('mcp-deploy-step-gateway')).not.toBeInTheDocument();
    });

    it('should add the gateway step with the message of its condition', () => {
      withDetails({ hasGateway: true, eventsReadable: false, events: [] });
      renderProgress(mockDeployment(gatewayConditions));

      expect(screen.getByTestId('mcp-deploy-step-gateway')).toHaveTextContent(
        'Register with the MCP gateway',
      );
      expect(stepStatus('gateway')).toBe('inProgress');
      const message = screen.getByTestId('mcp-deploy-step-gateway-message');
      expect(message).toHaveTextContent(gatewayMessage);
      expect(message).not.toHaveTextContent('GatewayNotRegistered');
      expect(stepStatus('ready')).toBe('inProgress');
    });

    it('should say the deployment is complete while the gateway step still waits', () => {
      withDetails({ hasGateway: true, eventsReadable: true, events: [] });
      renderProgress(mockDeployment([...mockReadyConditions(), gatewayConditions[1]]));

      expect(title()).toHaveTextContent('Deployment complete');
      expect(screen.getByTestId('mcp-deploy-complete-alert')).toBeInTheDocument();
      expect(stepStatus('ready')).toBe('done');
      expect(stepStatus('gateway')).toBe('inProgress');
    });

    it('should follow the pod', () => {
      withDetails({
        hasGateway: false,
        eventsReadable: true,
        events: [
          {
            type: 'Normal',
            reason: 'Scheduled',
            kind: 'Pod',
            name: 'my-server-abc',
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
      });
      renderProgress(mockDeployment(mockCrashLoopingConditions()));

      expect(screen.getByTestId('mcp-deploy-substep-server')).toHaveTextContent(
        'MCP server: my-server',
      );
      expect(screen.getByTestId('mcp-deploy-substep-operator')).toHaveTextContent(
        'MCP lifecycle operator status: Accepted',
      );
      expect(substepStatus('pod-assigned')).toBe('done');
      expect(substepStatus('image-pulled')).toBe('failed');
      expect(screen.getByTestId('mcp-deploy-substep-image-pulled-message')).toHaveTextContent(
        'Failed to pull image "quay.io/mcp/weather:1.2.0"',
      );
      expect(substepStatus('handshake')).toBe('pending');
    });
  });
});
