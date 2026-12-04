import * as React from 'react';
import { useNavigate } from 'react-router-dom';
import type { ProjectRouteLocation } from '@odh-dashboard/plugin-core/routing';
import EmptyStateErrorMessage from '@odh-dashboard/ui-core/components/EmptyStateErrorMessage';
import ProjectSelector from '@odh-dashboard/ui-core/components/projectSelector/ProjectSelector';
import { useWorkingProject } from '@odh-dashboard/ui-core/context/WorkingProjectContext';

type InvalidDataConnectHubProjectProps = {
  projectName: string;
  getProjectLocation: (projectName: string) => ProjectRouteLocation;
};

const InvalidDataConnectHubProject: React.FC<InvalidDataConnectHubProjectProps> = ({
  projectName,
  getProjectLocation,
}) => {
  const navigate = useNavigate();
  const { projects, selectProject } = useWorkingProject();

  return (
    <EmptyStateErrorMessage
      title="Project not found"
      bodyText={`Project ${projectName} was not found.`}
    >
      <ProjectSelector
        namespace={projectName}
        namespacesOverride={projects.map(({ name, displayName }) => ({
          name,
          displayName: displayName ?? name,
        }))}
        onSelection={(name) => {
          const project = projects.find((candidate) => candidate.name === name);
          if (!project) {
            return;
          }

          selectProject(project);
          navigate(getProjectLocation(name), { replace: true });
        }}
        invalidDropdownPlaceholder="Select project"
        primary
      />
    </EmptyStateErrorMessage>
  );
};

export default InvalidDataConnectHubProject;
