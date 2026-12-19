import * as React from 'react';
import { render, screen } from '@testing-library/react';
import type { LoadedExtension, ResolvedExtension } from '@openshift/dynamic-plugin-sdk';
import { useResolvedExtensions } from '@odh-dashboard/plugin-core';
import ProjectsBridgeProviderWrapper from '~/odh/components/ProjectsBridgeProviderWrapper';
import type {
  DataRegistryProjectsBridgeData,
  DataRegistryProjectsBridgeProviderExtension,
  DataRegistryProjectsBridgeProviderProps,
} from '~/odh/extension-points';

jest.mock('@odh-dashboard/plugin-core', () => ({
  useResolvedExtensions: jest.fn(),
}));

const mockUseResolvedExtensions = jest.mocked(useResolvedExtensions);

const HostProjectsProvider: React.FC<DataRegistryProjectsBridgeProviderProps> = ({ children }) =>
  children({
    projects: [{ name: 'host-project', displayName: 'Host project' }],
    loaded: true,
    loadError: null,
  });

const hostProjectsExtension: LoadedExtension<
  ResolvedExtension<DataRegistryProjectsBridgeProviderExtension>
> = {
  type: 'data-registry.projects/bridge-provider',
  uid: 'host-projects-bridge',
  pluginName: 'test-plugin',
  properties: {
    component: { default: HostProjectsProvider },
  },
};

describe('ProjectsBridgeProviderWrapper', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('uses the host ProjectsContext bridge when its extension is available', () => {
    mockUseResolvedExtensions.mockReturnValue([[hostProjectsExtension], true, []]);

    render(
      <ProjectsBridgeProviderWrapper>
        {(data: DataRegistryProjectsBridgeData) => (
          <div>
            <span>{data.projects[0]?.displayName}</span>
            <span>{data.loaded ? 'loaded' : 'loading'}</span>
          </div>
        )}
      </ProjectsBridgeProviderWrapper>,
    );

    expect(screen.getByText('Host project')).toBeInTheDocument();
    expect(screen.getByText('loaded')).toBeInTheDocument();
  });
});
