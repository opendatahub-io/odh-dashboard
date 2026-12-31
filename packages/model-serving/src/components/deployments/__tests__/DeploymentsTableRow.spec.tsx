import * as React from 'react';
import '@testing-library/jest-dom';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { mockUseAssignHardwareProfileResult } from '@odh-dashboard/hardware-profiles/__mocks__/mockUseAssignHardwareProfileResult';
import { useAssignHardwareProfile } from '@odh-dashboard/hardware-profiles/shared/useAssignHardwareProfile';
import { useAccessReview } from '@odh-dashboard/plugin-core';
import { ModelDeploymentState } from '@odh-dashboard/model-serving/shared';
import { Deployment } from '../../../../extension-points';
import { mockExtensions } from '../../../__tests__/mockUtils';
import { DeploymentRow } from '../row/DeploymentsTableRow';

jest.mock('@odh-dashboard/plugin-core');

// Mock the useModelDeploymentNotification hook
jest.mock('../../../concepts/useModelDeploymentNotification', () => ({
  useModelDeploymentNotification: () => ({
    watchDeployment: jest.fn(),
  }),
}));

// Mock the useStopModalPreference hook
jest.mock('../../../concepts/useStopModalPreference', () => ({
  __esModule: true,
  default: () => [false, jest.fn()],
}));

// Mock the useDeploymentExtension hook
const mockUseDeploymentExtension = jest.fn().mockReturnValue(null);
const mockAvailabilityEditor = jest.fn();
jest.mock('../../../concepts/extensionUtils', () => ({
  useDeploymentExtension: (...args: unknown[]) => mockUseDeploymentExtension(...args),
  useResolvedDeploymentExtension: (predicate: (extension: { type: string }) => boolean) => [
    predicate({ type: 'model-serving.deployment/form-data' })
      ? {
          properties: {
            hardwareProfilePaths: {
              containerResourcesPath: 'spec.predictor.model.resources',
              tolerationsPath: 'spec.predictor.tolerations',
              nodeSelectorPath: 'spec.predictor.nodeSelector',
            },
          },
        }
      : predicate({ type: 'model-serving.deployment/availability-editor' })
      ? mockAvailabilityEditor()
      : null,
    true,
    [],
  ],
}));

// Mock the useExtractFormDataFromDeployment hook
jest.mock('../../deploymentWizard/useExtractFormDataFromDeployment', () => ({
  useExtractFormDataFromDeployment: () => ({
    formData: undefined,
    loaded: true,
    error: undefined,
  }),
}));

// Mock the useAssignHardwareProfile hook
jest.mock('@odh-dashboard/hardware-profiles/shared/useAssignHardwareProfile', () => ({
  useAssignHardwareProfile: jest.fn(),
}));

// Mock the DeploymentHardwareProfileCell component
jest.mock('../row/DeploymentHardwareProfileCell', () => ({
  DeploymentHardwareProfileCell: () => <td>Hardware Profile</td>,
}));

// Mock useHardwareProfileBindingState (invoked directly in DeploymentsTableRow)
jest.mock('@odh-dashboard/hardware-profiles/shared', () => {
  const actual = jest.requireActual('@odh-dashboard/hardware-profiles/shared');
  return {
    ...actual,
    useHardwareProfileBindingState: () => [null, true, undefined],
  };
});

const mockDeployment = (partial: Partial<Deployment> = {}) => ({
  modelServingPlatformId: 'test-platform',
  model: {
    apiVersion: 'v1',
    kind: 'TestModelKind',
    metadata: {
      name: 'test-deployment',
      namespace: 'test-project',
    },
  },
  server: partial.server,
  status: partial.status,
  endpoints: partial.endpoints,
  apiProtocol: partial.apiProtocol,
});

// Helper function to wrap components with Router for testing
const renderWithRouter = (component: React.ReactElement) => {
  return render(<MemoryRouter>{component}</MemoryRouter>);
};

describe('DeploymentsTableRow', () => {
  let onDelete: jest.Mock;

  beforeEach(() => {
    onDelete = jest.fn();
    mockExtensions();
    jest.mocked(useAccessReview).mockReturnValue([false, false]);
    mockAvailabilityEditor.mockReturnValue(null);
    mockUseDeploymentExtension.mockReturnValue(null);
    (useAssignHardwareProfile as jest.Mock).mockReturnValue(mockUseAssignHardwareProfileResult());
  });

  it('should render the basic row', async () => {
    renderWithRouter(
      <table>
        <tbody>
          <DeploymentRow
            deployment={mockDeployment({})}
            platformColumns={[]}
            onDelete={onDelete}
            rowIndex={0}
          />
        </tbody>
      </table>,
    );

    // Name Column
    expect(screen.getByRole('cell', { name: 'test-deployment' })).toBeInTheDocument();
    // Name Column - More info button
    expect(screen.getByRole('button', { name: 'More info' })).toBeInTheDocument();
    // Inference endpoint Column
    expect(screen.getByText('Failed to get endpoint for this deployed model.')).toBeInTheDocument();
    // Status Column
    expect(screen.getByText('Inference Service Status')).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Kebab toggle' }));
    });
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }));
    expect(onDelete).toHaveBeenCalled();
  });

  it('should render with platform columns', () => {
    renderWithRouter(
      <table>
        <tbody>
          <DeploymentRow
            deployment={mockDeployment({})}
            platformColumns={[
              {
                label: 'Platform',
                field: 'platform',
                sortable: false,
                cellRenderer: () => 'test-data',
              },
            ]}
            onDelete={onDelete}
            rowIndex={0}
          />
        </tbody>
      </table>,
    );

    expect(screen.getByText('test-data')).toBeInTheDocument();
  });

  it('should keep user access read-only when patch permission is denied', () => {
    mockAvailabilityEditor.mockReturnValue({
      properties: { model: { apiGroup: 'serving.kserve.io', plural: 'llminferenceservices' } },
    });
    jest.mocked(useAccessReview).mockReturnValue([false, true]);

    renderWithRouter(
      <table>
        <tbody>
          <DeploymentRow
            deployment={mockDeployment()}
            platformColumns={[]}
            onDelete={onDelete}
            rowIndex={0}
            showUserAccess
            onEditUserAccess={jest.fn()}
          />
        </tbody>
      </table>,
    );

    expect(screen.getByText('Project members')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /edit user access/i })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Kebab toggle' }));
    expect(screen.queryByRole('menuitem', { name: 'User access' })).not.toBeInTheDocument();
  });

  it('should distinguish the pencil and the row menu when opening user access', () => {
    const editor = {
      model: { apiGroup: 'serving.kserve.io', plural: 'llminferenceservices' },
    };
    const deployment = mockDeployment();
    const onEditUserAccess = jest.fn();
    mockAvailabilityEditor.mockReturnValue({ properties: editor });
    jest.mocked(useAccessReview).mockReturnValue([true, true]);

    renderWithRouter(
      <table>
        <tbody>
          <DeploymentRow
            deployment={deployment}
            platformColumns={[]}
            onDelete={onDelete}
            rowIndex={0}
            showUserAccess
            onEditUserAccess={onEditUserAccess}
          />
        </tbody>
      </table>,
    );

    fireEvent.click(screen.getByTestId('edit-model-user-access'));
    expect(onEditUserAccess).toHaveBeenNthCalledWith(1, {
      deployment,
      editor,
      entryPoint: 'pencil',
    });

    fireEvent.click(screen.getByRole('button', { name: 'Kebab toggle' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'User access' }));
    expect(onEditUserAccess).toHaveBeenNthCalledWith(2, {
      deployment,
      editor,
      entryPoint: 'row_menu',
    });
  });

  it('should render the row with a status', () => {
    renderWithRouter(
      <table>
        <tbody>
          <DeploymentRow
            deployment={mockDeployment({
              status: { state: ModelDeploymentState.LOADED },
            })}
            platformColumns={[]}
            onDelete={onDelete}
            rowIndex={0}
          />
        </tbody>
      </table>,
    );

    expect(screen.getByText('Ready')).toBeInTheDocument();
  });

  it('should disable lifecycle actions and hide stale endpoints while deleting', () => {
    mockUseDeploymentExtension.mockReturnValue({ properties: { platform: 'test-platform' } });
    const deployment: Deployment = mockDeployment({
      status: {
        state: ModelDeploymentState.DELETING,
        stoppedStates: { isRunning: true, isStopped: false },
      },
      endpoints: [{ type: 'external', name: 'endpoint', url: 'https://old-endpoint.example.com' }],
    });
    deployment.model.metadata.deletionTimestamp = '2026-11-16T12:00:00Z';
    renderWithRouter(
      <table>
        <tbody>
          <DeploymentRow
            deployment={deployment}
            platformColumns={[]}
            onDelete={onDelete}
            rowIndex={0}
          />
        </tbody>
      </table>,
    );
    expect(screen.getByText('Deleting')).toBeVisible();
    expect(screen.getByTestId('state-action-toggle')).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Kebab toggle' })).toBeNull();
    expect(screen.getByText('Not available')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Internal and external endpoint' })).toBeNull();
    expect(screen.queryByTestId('metrics-link-test-deployment')).toBeNull();
    expect(onDelete).not.toHaveBeenCalled();
  });

  describe('Metrics link', () => {
    it('should not render metrics link when deployment state is FAILED_TO_LOAD', () => {
      mockUseDeploymentExtension.mockReturnValue({ properties: { platform: 'test-platform' } });

      renderWithRouter(
        <table>
          <tbody>
            <DeploymentRow
              deployment={mockDeployment({
                status: {
                  state: ModelDeploymentState.FAILED_TO_LOAD,
                  stoppedStates: {
                    isRunning: true,
                    isStopped: false,
                    isStarting: false,
                    isStopping: false,
                  },
                },
              })}
              platformColumns={[]}
              onDelete={onDelete}
              rowIndex={0}
            />
          </tbody>
        </table>,
      );

      expect(screen.getByTestId('deployed-model-name')).toBeInTheDocument();
      expect(screen.queryByTestId('metrics-link-test-deployment')).not.toBeInTheDocument();
    });

    it('should render metrics link when deployment state is LOADED and running', () => {
      mockUseDeploymentExtension.mockReturnValue({ properties: { platform: 'test-platform' } });

      renderWithRouter(
        <table>
          <tbody>
            <DeploymentRow
              deployment={mockDeployment({
                status: {
                  state: ModelDeploymentState.LOADED,
                  stoppedStates: {
                    isRunning: true,
                    isStopped: false,
                    isStarting: false,
                    isStopping: false,
                  },
                },
              })}
              platformColumns={[]}
              onDelete={onDelete}
              rowIndex={0}
            />
          </tbody>
        </table>,
      );

      expect(screen.getByTestId('metrics-link-test-deployment')).toBeInTheDocument();
      expect(screen.getByTestId('deployed-model-name')).toBeInTheDocument();
    });
  });

  describe('Inference endpoints', () => {
    it('should render the row with internal inference endpoint', async () => {
      renderWithRouter(
        <table>
          <tbody>
            <DeploymentRow
              deployment={mockDeployment({
                endpoints: [
                  {
                    type: 'internal',
                    name: 'test-endpoint',
                    url: 'https://internal-endpoint.com',
                  },
                ],
              })}
              platformColumns={[]}
              onDelete={onDelete}
              rowIndex={0}
            />
          </tbody>
        </table>,
      );

      const button = screen.getByRole('button', { name: 'Internal endpoint' });
      expect(button).toBeInTheDocument();
      await act(async () => {
        fireEvent.click(button);
      });
      expect(screen.getByText('https://internal-endpoint.com')).toBeInTheDocument();
    });

    it('should render the row with external inference endpoint', async () => {
      renderWithRouter(
        <table>
          <tbody>
            <DeploymentRow
              deployment={mockDeployment({
                endpoints: [
                  {
                    type: 'external',
                    name: 'test-endpoint',
                    url: 'https://external-endpoint.com',
                  },
                ],
              })}
              platformColumns={[]}
              onDelete={onDelete}
              rowIndex={0}
            />
          </tbody>
        </table>,
      );

      const button = screen.getByRole('button', { name: 'Internal and external endpoint' });
      expect(button).toBeInTheDocument();
      await act(async () => {
        fireEvent.click(button);
      });
      expect(screen.getByText('https://external-endpoint.com')).toBeInTheDocument();
    });

    it('should render the row with multiple inference endpoints', async () => {
      renderWithRouter(
        <table>
          <tbody>
            <DeploymentRow
              deployment={mockDeployment({
                endpoints: [
                  {
                    type: 'internal',
                    name: 'test-endpoint',
                    url: 'https://internal-endpoint.com',
                  },
                  {
                    type: 'external',
                    name: 'test-endpoint',
                    url: 'https://external-endpoint.com',
                  },
                ],
              })}
              platformColumns={[]}
              onDelete={onDelete}
              rowIndex={0}
            />
          </tbody>
        </table>,
      );

      const button = screen.getByRole('button', { name: 'Internal and external endpoint' });
      expect(button).toBeInTheDocument();
      await act(async () => {
        fireEvent.click(button);
      });
      expect(screen.getByText('https://internal-endpoint.com')).toBeInTheDocument();
      expect(screen.getByText('https://external-endpoint.com')).toBeInTheDocument();
    });

    it('should render the row with API protocol', async () => {
      renderWithRouter(
        <table>
          <tbody>
            <DeploymentRow
              deployment={mockDeployment({
                apiProtocol: 'REST',
                endpoints: [
                  {
                    type: 'internal',
                    name: 'test-endpoint',
                    url: 'https://internal-endpoint.com',
                  },
                ],
              })}
              platformColumns={[]}
              onDelete={onDelete}
              rowIndex={0}
            />
          </tbody>
        </table>,
      );

      const button = screen.getByRole('button', { name: 'Internal endpoint' });
      expect(button).toBeInTheDocument();
      await act(async () => {
        fireEvent.click(button);
      });
      expect(screen.getByText('https://internal-endpoint.com')).toBeInTheDocument();
      expect(screen.getByTestId('api-protocol-label')).toBeInTheDocument();
      expect(screen.getByTestId('api-protocol-label')).toHaveTextContent('REST');
    });
  });
});
