import * as React from 'react';
import type { ProjectKind } from '@odh-dashboard/k8s-core';
import { useWorkingProject } from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import { ProjectsContext } from '#~/concepts/projects/ProjectsContext';

const useSyncPreferredProject = (
  newPreferredProject: ProjectKind | null,
  skipRouteSync = false,
): void => {
  const { preferredProject, updatePreferredProject } = React.useContext(ProjectsContext);
  const { registerProjectRouteSync } = useWorkingProject();

  React.useLayoutEffect(() => {
    if (!skipRouteSync) {
      return registerProjectRouteSync?.();
    }
    return undefined;
  }, [skipRouteSync, registerProjectRouteSync]);

  React.useEffect(() => {
    // Project details can display a different project from the working project.
    // Other project-scoped routes still synchronize their URL with the selection.
    if (skipRouteSync) {
      return;
    }
    if (newPreferredProject?.metadata.name !== preferredProject?.metadata.name) {
      updatePreferredProject(newPreferredProject);
    }
  }, [skipRouteSync, newPreferredProject, preferredProject, updatePreferredProject]);
};

export default useSyncPreferredProject;
