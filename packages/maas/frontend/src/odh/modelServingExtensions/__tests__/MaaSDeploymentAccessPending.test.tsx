import React from 'react';
import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';
import { mockLLMInferenceServiceK8sResource } from '@odh-dashboard/llmd-serving/__mocks__/mockLLMInferenceServiceK8sResource';
import useK8sWatchResourceList from '@odh-dashboard/ui-core/hooks/useK8sWatchResourceList';
import MaaSDeploymentAccessPending from '~/odh/modelServingExtensions/MaaSDeploymentAccessPending';

jest.mock('@odh-dashboard/ui-core/hooks/useK8sWatchResourceList');

const mockWatch = jest.mocked(useK8sWatchResourceList);
const deployment = {
  modelServingPlatformId: 'llmd-serving',
  model: mockLLMInferenceServiceK8sResource({ isMaaS: true }),
};

const reference = (conditions: { type: string; status: string }[]) => ({
  kind: 'MaaSModelRef',
  apiVersion: 'maas.opendatahub.io/v1alpha1',
  metadata: deployment.model.metadata,
  spec: { modelRef: { name: deployment.model.metadata.name, kind: deployment.model.kind } },
  status: { phase: 'Ready', conditions },
});

describe('MaaSDeploymentAccessPending', () => {
  it.each(['False', 'Unknown', undefined])(
    'should show Pending when the route is ready and governance is %s',
    (governance) => {
      const conditions = [{ type: 'Ready', status: 'True' }];
      if (governance) {
        conditions.push({ type: 'GovernanceAttached', status: governance });
      }
      mockWatch.mockReturnValue([[reference(conditions)], true, undefined]);

      render(<MaaSDeploymentAccessPending deployment={deployment} />);

      expect(screen.getByTestId('maas-access-pending')).toBeVisible();
    },
  );

  it('should clear Pending once both routing and governance are ready', () => {
    const governance = { type: 'GovernanceAttached', status: 'True' };
    mockWatch.mockReturnValue([
      [reference([{ type: 'Ready', status: 'False' }, governance])],
      true,
      undefined,
    ]);
    const { rerender } = render(<MaaSDeploymentAccessPending deployment={deployment} />);
    expect(screen.getByTestId('maas-access-pending')).toBeVisible();

    mockWatch.mockReturnValue([
      [reference([{ type: 'Ready', status: 'True' }, governance])],
      true,
      undefined,
    ]);
    rerender(<MaaSDeploymentAccessPending deployment={deployment} />);

    expect(screen.queryByTestId('maas-access-pending')).not.toBeInTheDocument();
  });

  it('should show unavailable status when the watch fails', () => {
    mockWatch.mockReturnValue([[], false, new Error('Forbidden')]);

    render(<MaaSDeploymentAccessPending deployment={deployment} />);

    expect(screen.getByText('Status unavailable')).toBeVisible();
    expect(screen.queryByTestId('maas-access-pending')).not.toBeInTheDocument();
  });
});
