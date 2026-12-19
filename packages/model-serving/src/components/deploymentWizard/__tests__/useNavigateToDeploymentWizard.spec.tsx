import { renderHook } from '@testing-library/react';
import { useNavigate } from 'react-router-dom';
import { useExtractFormDataFromDeployment } from '../useExtractFormDataFromDeployment';
import { useNavigateToDeploymentWizard } from '../useNavigateToDeploymentWizard';
import { mockInferenceServiceK8sResource } from '../../../__mocks__/mockInferenceServiceK8sResource';
import type { Deployment } from '../../../../extension-points';

jest.mock('react-router-dom', () => ({
  useNavigate: jest.fn(),
  useLocation: () => ({ pathname: '/projects/project' }),
}));
jest.mock('../useExtractFormDataFromDeployment', () => ({
  useExtractFormDataFromDeployment: jest.fn(),
}));
jest.mock('@odh-dashboard/analytics/react', () => ({ useTrackEvent: () => jest.fn() }));
jest.mock('@odh-dashboard/plugin-core/areas', () => ({
  SupportedArea: { YAML_VIEWER: 'yaml' },
  useIsAreaAvailable: () => ({ status: false }),
}));
jest.mock('../utils', () => ({ getDeploymentWizardRoute: () => '/wizard' }));
jest.mock('../../../shared/tracking/deployWizardTracking', () => ({
  fireDeployWizardStarted: jest.fn(),
  getDeployWizardStartedProperties: jest.fn(),
}));

const deployment: Deployment = {
  modelServingPlatformId: 'kserve',
  model: mockInferenceServiceK8sResource({ namespace: 'project' }),
};

describe('useNavigateToDeploymentWizard', () => {
  it('should forward replace option when navigating to the wizard', () => {
    const navigate = jest.fn();
    jest.mocked(useNavigate).mockReturnValue(navigate);
    jest
      .mocked(useExtractFormDataFromDeployment)
      .mockReturnValue({ formData: {}, loaded: true, errors: [] });

    const { result } = renderHook(() =>
      useNavigateToDeploymentWizard(deployment, undefined, undefined, undefined, undefined, {
        replace: true,
      }),
    );
    result.current('project');

    expect(navigate).toHaveBeenCalledWith('/wizard', expect.objectContaining({ replace: true }));
  });
});
