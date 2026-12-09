import {
  DeploymentDiagnosticsEvent,
  fireDeploymentDiagnosticsEvent,
  getDiagnosticsTabProperties,
} from '../deploymentDiagnosticsTracking';

it('should allowlist tab categories and replace all identifying page context', () => {
  const track = jest.fn();
  const properties = getDiagnosticsTabProperties('private-model', 'private-status');
  fireDeploymentDiagnosticsEvent(track, DeploymentDiagnosticsEvent.LOGS_TAB_SELECTED, properties);

  expect(track).toHaveBeenCalledWith(
    'Model Deploying Status Logs Tab Selected',
    { deploymentKind: 'unknown', primaryDeploymentStatus: 'Unknown' },
    { pageContextPolicy: expect.any(Function) },
  );
  const privatePage = {
    path: '/projects/private-project',
    url: 'https://private-host/projects/private-project',
    referrer: 'https://private-host/private-referrer',
    search: '?q=private-query',
    title: 'private-model',
  };
  const options = track.mock.calls[0][2];
  expect(options.pageContextPolicy(privatePage)).toEqual({
    path: '/ai-hub/models/deployments',
    url: '/ai-hub/models/deployments',
    referrer: '',
    search: '',
    title: 'Model deployment diagnostics',
  });
});

it('should not let delivery failures interrupt an interaction', () => {
  expect(() =>
    fireDeploymentDiagnosticsEvent(
      () => {
        throw new Error('delivery failed');
      },
      DeploymentDiagnosticsEvent.EVENT_AUTO_REFRESH_TOGGLED,
      { enabled: false },
    ),
  ).not.toThrow();
});
