import modelServingExtensions from '~/odh/modelServingExtensions/modelServingExtensions';
import extensions, {
  MAAS_MULTI_TENANCY,
  MODEL_AS_SERVICE_ID,
} from '~/odh/odhExtensions/odhExtensions';

describe('MaaS extensions', () => {
  it('registers MaaS multi-tenancy as an area feature flag', () => {
    const area = extensions.find(
      (extension) =>
        extension.type === 'app.area' && extension.properties.id === MAAS_MULTI_TENANCY,
    );

    expect(area).toMatchObject({
      type: 'app.area',
      properties: {
        id: MAAS_MULTI_TENANCY,
        featureFlags: [MAAS_MULTI_TENANCY],
      },
    });
  });

  it('gates MaaS gateway discovery on multi-tenancy', () => {
    const gatewayExtension = modelServingExtensions.find(
      (extension) =>
        extension.type === 'model-serving.deployment/wizard-field' &&
        'platform' in extension.properties &&
        extension.properties.platform === MODEL_AS_SERVICE_ID,
    );

    expect(gatewayExtension).toMatchObject({
      flags: { required: [MODEL_AS_SERVICE_ID, MAAS_MULTI_TENANCY] },
    });
  });
});
