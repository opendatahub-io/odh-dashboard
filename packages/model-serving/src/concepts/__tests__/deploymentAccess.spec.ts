import { SupportedArea } from '@odh-dashboard/plugin-core/areas';
import { GATED_DEPLOYMENT_PLATFORMS, getDeploymentResourceAttributes } from '../deploymentAccess';

describe('deploymentAccess', () => {
  it('maps each gated platform to its model resource', () => {
    expect(
      getDeploymentResourceAttributes(SupportedArea.K_SERVE, 'create', 'test-project'),
    ).toEqual({
      group: 'serving.kserve.io',
      resource: 'inferenceservices',
      verb: 'create',
      namespace: 'test-project',
    });
    expect(
      getDeploymentResourceAttributes(SupportedArea.LLMD_SERVING, 'patch', 'test-project'),
    ).toEqual({
      group: 'serving.kserve.io',
      resource: 'llminferenceservices',
      verb: 'patch',
      namespace: 'test-project',
    });
  });

  it('includes the resource name for named reviews so resourceNames-scoped grants match', () => {
    expect(
      getDeploymentResourceAttributes(SupportedArea.K_SERVE, 'patch', 'test-project', 'model-a'),
    ).toEqual({
      group: 'serving.kserve.io',
      resource: 'inferenceservices',
      verb: 'patch',
      namespace: 'test-project',
      name: 'model-a',
    });
  });

  it('omits the name for create reviews', () => {
    expect(
      getDeploymentResourceAttributes(SupportedArea.K_SERVE, 'create', 'test-project'),
    ).not.toHaveProperty('name');
  });

  it('gates exactly the platforms with a model resource', () => {
    expect(GATED_DEPLOYMENT_PLATFORMS).toEqual(
      new Set([SupportedArea.K_SERVE, SupportedArea.LLMD_SERVING]),
    );
  });

  it('returns undefined for platforms without a model resource', () => {
    expect(getDeploymentResourceAttributes('nim', 'create', 'test-project')).toBeUndefined();
    expect(getDeploymentResourceAttributes('nim', 'create')).toBeUndefined();
  });
});
