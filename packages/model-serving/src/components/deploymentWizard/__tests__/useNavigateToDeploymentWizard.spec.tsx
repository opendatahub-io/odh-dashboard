import { act, renderHook } from '@testing-library/react';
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
    act(() => result.current('project'));

    expect(navigate).toHaveBeenCalledWith('/wizard', expect.objectContaining({ replace: true }));
  });

  it.each(['deleted', 'replacement'])(
    'should cancel queued edit navigation when the target is %s',
    (change) => {
      const navigate = jest.fn();
      jest.mocked(useNavigate).mockReturnValue(navigate);
      jest
        .mocked(useExtractFormDataFromDeployment)
        .mockReturnValue({ formData: {}, loaded: false, errors: [] });
      const replacement = {
        ...deployment,
        model: {
          ...deployment.model,
          metadata: { ...deployment.model.metadata, uid: 'replacement' },
        },
      };
      const { result, rerender } = renderHook(
        ({ target }: { target?: Deployment }) => useNavigateToDeploymentWizard(target),
        { initialProps: { target: deployment } as { target?: Deployment } },
      );
      result.current('project');
      jest
        .mocked(useExtractFormDataFromDeployment)
        .mockReturnValue({ formData: {}, loaded: true, errors: [] });
      const target: Deployment | undefined = change === 'replacement' ? replacement : undefined;
      act(() => rerender({ target }));
      expect(navigate).not.toHaveBeenCalled();
    },
  );
});
