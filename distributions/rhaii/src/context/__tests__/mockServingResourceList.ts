type MockResourceList = {
  apiVersion: 'v1';
  kind: 'APIResourceList';
  groupVersion: string;
  resources: { name: string }[];
};

export const mockServingResourceList = (
  version: string,
  ...resourceNames: string[]
): MockResourceList => ({
  apiVersion: 'v1',
  kind: 'APIResourceList',
  groupVersion: `serving.kserve.io/${version}`,
  resources: resourceNames.map((name) => ({ name })),
});

export const mockLlmdResourceList = (): MockResourceList =>
  mockServingResourceList('v1alpha2', 'llminferenceservices', 'llminferenceserviceconfigs');
