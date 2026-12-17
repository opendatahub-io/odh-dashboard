import { useResolvedExtensions } from '@odh-dashboard/plugin-core';
import * as React from 'react';
import { ProjectsContext } from '@odh-dashboard/ui-core/context/ProjectsContext';
import type { DataRegistryProjectsBridgeData } from '~/odh/extension-points';
import { isDataRegistryProjectsBridgeProviderExtension } from '~/odh/extension-points';

type ProjectsBridgeProviderWrapperProps = {
  children: (data: DataRegistryProjectsBridgeData) => React.ReactNode;
};

const ProjectsBridgeProviderWrapper: React.FC<ProjectsBridgeProviderWrapperProps> = ({
  children,
}) => {
  const [extensions, extensionsLoaded] = useResolvedExtensions(
    isDataRegistryProjectsBridgeProviderExtension,
  );
  const localProjects = React.useContext(ProjectsContext);

  if (!extensionsLoaded) {
    return <>{children({ projects: [], loaded: false, loadError: null })}</>;
  }

  if (extensions.length > 0) {
    const DataProvider = extensions[0].properties.component.default;
    return <DataProvider>{children}</DataProvider>;
  }

  const localData: DataRegistryProjectsBridgeData = {
    projects: localProjects.projects.map((project) => ({
      name: project.metadata.name,
      displayName:
        project.metadata.annotations?.['openshift.io/display-name'] || project.metadata.name,
      ...(project.metadata.annotations?.['openshift.io/description'] && {
        description: project.metadata.annotations['openshift.io/description'],
      }),
    })),
    loaded: localProjects.loaded,
    loadError: localProjects.loadError ?? null,
  };

  return <>{children(localData)}</>;
};

export default ProjectsBridgeProviderWrapper;
