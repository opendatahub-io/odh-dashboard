import * as React from 'react';
import { Navigate, Route, useParams } from 'react-router-dom';
import { Bullseye, Spinner } from '@patternfly/react-core';
import ProjectsRoutes from '@odh-dashboard/ui-core/components/ProjectsRoutes';
import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import {
  useWorkingProject,
  WorkingProjectStatusValue,
} from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import { ProjectsContext } from '#~/concepts/projects/ProjectsContext';
import { pipelineRunsBaseRoute } from '#~/routes/pipelines/runs';

const GlobalPipelineExecutionsRedirect: React.FC = () => {
  const { '*': suffix = '' } = useParams();
  const { projects } = React.useContext(ProjectsContext);
  const { projects: workingProjects, status } = useWorkingProject();
  const unifiedProjects = useIsAreaAvailable(SupportedArea.UNIFIED_PROJECT_SELECTOR).status;
  if (unifiedProjects && status === WorkingProjectStatusValue.Loading) {
    return (
      <Bullseye>
        <Spinner />
      </Bullseye>
    );
  }
  const segments = suffix.split('/').filter(Boolean);
  const first = segments[0];
  const isKnownNamespace =
    first &&
    (unifiedProjects
      ? workingProjects.some(({ name }) => name === first)
      : projects.some(({ metadata }) => metadata.name === first));
  // A lone numeric legacy ID is not a namespace or a native Task ID.
  const namespace = isKnownNamespace ? first : undefined;
  const isDetail = segments.length > 1 || (segments.length === 1 && !isKnownNamespace);
  const marker = isDetail ? 'detail' : 'list';

  return (
    <Navigate to={`${pipelineRunsBaseRoute(namespace)}?executionRedirect=${marker}`} replace />
  );
};

const GlobalPipelineExecutionsRoutes: React.FC = () => (
  <ProjectsRoutes>
    <Route path="*" element={<GlobalPipelineExecutionsRedirect />} />
  </ProjectsRoutes>
);

export default GlobalPipelineExecutionsRoutes;
