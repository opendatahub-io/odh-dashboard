import * as React from 'react';
import { ProjectsContext } from '@odh-dashboard/ui-core/context/ProjectsContext';
import type { DataRegistryProjectsBridgeData } from '../frontend/src/odh/extension-points';

type ProjectsBridgeProviderProps = {
  children: (data: DataRegistryProjectsBridgeData) => React.ReactNode;
};

const ProjectsBridgeProvider: React.FC<ProjectsBridgeProviderProps> = ({ children }) => {
  const { projects, loaded, loadError } = React.useContext(ProjectsContext);
  const data = React.useMemo(
    () => ({
      projects: projects.map((project) => ({
        name: project.metadata.name,
        displayName:
          project.metadata.annotations?.['openshift.io/display-name'] || project.metadata.name,
        ...(project.metadata.annotations?.['openshift.io/description'] && {
          description: project.metadata.annotations['openshift.io/description'],
        }),
      })),
      loaded,
      loadError: loadError ?? null,
    }),
    [projects, loaded, loadError],
  );

  return <>{children(data)}</>;
};

export default ProjectsBridgeProvider;
