import { isModelServingEventsDiscovery } from '@odh-dashboard/model-serving/extension-points';
import { DataScienceStackComponent, SupportedArea } from '@odh-dashboard/plugin-core/areas';
import extensions, { KSERVE_ID } from '../../extensions';
import { SERVING_RUNTIME_TEMPLATES_TAB_PATH } from '../../src/settings/servingRuntimeTemplates/paths';

const routeExtensions = extensions.filter((extension) => extension.type === 'app.route');

const servingRuntimeTemplatesTab = extensions.find(
  (extension) =>
    extension.type === 'app.tab-route/tab' &&
    extension.properties.id === 'serving-runtime-templates',
);

describe('KServe UI capability gating', () => {
  it('should register the Standard KServe Events discovery inputs', () => {
    const inputs = extensions.filter(isModelServingEventsDiscovery);
    expect(inputs).toEqual([
      expect.objectContaining({
        flags: { required: [SupportedArea.K_SERVE] },
        properties: {
          platform: KSERVE_ID,
          modelNameLabel: 'serving.kserve.io/inferenceservice',
          resources: [
            {
              apiGroup: 'apps',
              apiVersion: 'v1',
              kind: 'Deployment',
              plural: 'deployments',
              scope: 'model',
            },
            {
              apiGroup: 'apps',
              apiVersion: 'v1',
              kind: 'ReplicaSet',
              plural: 'replicasets',
              scope: 'model',
            },
          ],
        },
      }),
    ]);
  });
  const kserveArea = extensions.find(
    (extension) =>
      extension.type === 'app.area' && extension.properties.id === SupportedArea.K_SERVE,
  );
  const watchDeployments = extensions.find(
    (extension) => extension.type === 'model-serving.platform/watch-deployments',
  );
  const deleteDeployment = extensions.find(
    (extension) => extension.type === 'model-serving.platform/delete-deployment',
  );

  it('should preserve the platform ID as a string literal', () => {
    const id: typeof KSERVE_ID = 'kserve';
    expect(KSERVE_ID).toBe(id);
    expect(KSERVE_ID).toBe(SupportedArea.K_SERVE);
  });

  it('should keep the KServe area gated on the disableKServe flag and DSC component', () => {
    expect(kserveArea).toBeDefined();
    expect(kserveArea?.properties).toEqual(
      expect.objectContaining({
        id: SupportedArea.K_SERVE,
        featureFlags: ['disableKServe'],
        requiredComponents: [DataScienceStackComponent.K_SERVE],
        reliantAreas: [SupportedArea.MODEL_SERVING],
      }),
    );
  });

  it('should not register the shared single-model platform shell', () => {
    // The platform shell is shared by KServe and LLMD and belongs to model-serving.
    expect(extensions.map((extension) => extension.type)).not.toContain('model-serving.platform');
  });

  it('should keep InferenceService watch/delete capabilities behind the KServe area', () => {
    expect(watchDeployments?.properties).toEqual(
      expect.objectContaining({
        platform: KSERVE_ID,
      }),
    );
    expect(watchDeployments?.flags).toEqual({
      required: [SupportedArea.K_SERVE],
    });

    expect(deleteDeployment?.properties).toEqual(
      expect.objectContaining({
        platform: KSERVE_ID,
      }),
    );
    expect(deleteDeployment?.flags).toEqual({
      required: [SupportedArea.K_SERVE],
    });
  });

  it('should gate every KServe platform capability on the KServe area', () => {
    const kserveCapabilityExtensions = extensions.filter(
      (extension) =>
        extension.type !== 'app.area' &&
        'platform' in extension.properties &&
        extension.properties.platform === KSERVE_ID,
    );

    expect(kserveCapabilityExtensions.length).toBeGreaterThan(0);
    kserveCapabilityExtensions.forEach((extension) => {
      expect(extension.flags?.required).toEqual(expect.arrayContaining([SupportedArea.K_SERVE]));
    });
  });
});

const formPaths = [
  `${SERVING_RUNTIME_TEMPLATES_TAB_PATH}/add`,
  `${SERVING_RUNTIME_TEMPLATES_TAB_PATH}/edit/:servingRuntimeName`,
  `${SERVING_RUNTIME_TEMPLATES_TAB_PATH}/duplicate/:servingRuntimeName`,
];

describe('serving runtime templates extensions', () => {
  it('should register one gated Serving runtime install target with Step 1 metadata', () => {
    const targets = extensions.filter(
      (extension) => extension.type === 'model-serving.runtime-image/install-target',
    );
    expect(targets).toHaveLength(1);
    expect(targets[0].flags?.required).toEqual([
      SupportedArea.CUSTOM_RUNTIMES,
      SupportedArea.K_SERVE,
      'ADMIN_USER',
    ]);
    expect(targets[0].properties).toEqual(
      expect.objectContaining({
        id: 'servingRuntimeTemplate',
        label: 'Serving runtime template',
        description: expect.any(String),
        selectedState: expect.objectContaining({ listName: 'Serving runtime templates' }),
      }),
    );
  });
  it('should register the serving runtime templates tab on the model deployment settings page', () => {
    expect(servingRuntimeTemplatesTab).toBeDefined();
    expect(servingRuntimeTemplatesTab?.properties).toEqual(
      expect.objectContaining({
        pageId: 'model-deployment-settings',
        id: 'serving-runtime-templates',
        title: 'Serving runtime templates',
        group: '2_serving-runtimes',
      }),
    );
  });

  // The forms must not be tab content: TabRoutePage renders tab content beneath the
  // page title and tab bar, which would leave the form with two page headings.
  it('should register the form routes as standalone breakout routes outside the tab', () => {
    const paths = routeExtensions.map((extension) => extension.properties.path);

    formPaths.forEach((formPath) => {
      expect(paths).toContain(formPath);
    });
  });

  it('should gate the breakout form routes exactly as the tab is gated', () => {
    const formRoutes = routeExtensions.filter((extension) =>
      formPaths.includes(extension.properties.path),
    );

    expect(formRoutes).toHaveLength(formPaths.length);
    formRoutes.forEach((route) => {
      expect(route.flags).toEqual(servingRuntimeTemplatesTab?.flags);
    });
  });

  // Guards the path constant duplicated into extensions.ts, which cannot import
  // runtime values from src. A refactor that changes paths.ts alone should fail here.
  it('should build the breakout routes from the shared tab path constant', () => {
    const paths = routeExtensions
      .map((extension) => extension.properties.path)
      .filter((path) => path.startsWith(`${SERVING_RUNTIME_TEMPLATES_TAB_PATH}/`));

    expect(paths.toSorted()).toEqual(formPaths.toSorted());
  });
});

describe('serving runtime legacy URL redirects', () => {
  it('should redirect the former standalone and v2 base URLs to the tab', () => {
    const paths = routeExtensions.map((extension) => extension.properties.path);

    expect(paths).toContain('/settings/model-resources-operations/serving-runtimes/*');
    expect(paths).toContain('/servingRuntimes/*');
  });

  it('should register the legacy v2 add and edit sub-path aliases', () => {
    const paths = routeExtensions.map((extension) => extension.properties.path);

    expect(paths).toContain('/servingRuntimes/addServingRuntime');
    // The edit alias must stay in the `/*` wildcard form: buildV2RedirectElement
    // resolves a wildcard `to` via WildcardRedirect, preserving the captured runtime
    // name. A `:servingRuntimeName` param path would resolve to AbsoluteRedirect and
    // drop the name — guard against reintroducing that.
    expect(paths).toContain('/servingRuntimes/editServingRuntime/*');
    expect(paths).not.toContain('/servingRuntimes/editServingRuntime/:servingRuntimeName');
  });

  it('should gate the legacy redirects like the tab', () => {
    const redirectPaths = [
      '/settings/model-resources-operations/serving-runtimes/*',
      '/servingRuntimes/*',
      '/servingRuntimes/addServingRuntime',
      '/servingRuntimes/editServingRuntime/*',
    ];
    const redirects = routeExtensions.filter((extension) =>
      redirectPaths.includes(extension.properties.path),
    );

    expect(redirects).toHaveLength(redirectPaths.length);
    redirects.forEach((route) => {
      expect(route.flags).toEqual(servingRuntimeTemplatesTab?.flags);
    });
  });
});
