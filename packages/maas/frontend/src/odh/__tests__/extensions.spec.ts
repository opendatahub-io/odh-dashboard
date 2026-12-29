import extensions, { MAAS_MULTI_TENANCY } from '~/odh/odhExtensions/odhExtensions';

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
});
