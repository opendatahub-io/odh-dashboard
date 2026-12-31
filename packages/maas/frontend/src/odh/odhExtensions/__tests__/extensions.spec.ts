import extensions from '~/odh/odhExtensions/odhExtensions';

describe('MaaS service templates area extension', () => {
  it('should register the service templates area with its feature flag', () => {
    const serviceTemplatesArea = extensions.find(
      (extension) =>
        extension.type === 'app.area' && extension.properties.id === 'maasServiceTemplates',
    );

    expect(serviceTemplatesArea).toEqual(
      expect.objectContaining({
        type: 'app.area',
        properties: expect.objectContaining({
          id: 'maasServiceTemplates',
          featureFlags: ['maasServiceTemplates'],
          devFlags: ['maasServiceTemplates'],
        }),
      }),
    );
  });
});
