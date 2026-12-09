import * as React from 'react';
import EmptyStateErrorMessage from '@odh-dashboard/ui-core/components/EmptyStateErrorMessage';
import ProjectSelector from '@odh-dashboard/ui-core/components/projectSelector/ProjectSelector';
import { useWorkingProject } from '@odh-dashboard/ui-core/context/WorkingProjectContext';

type AutomlInvalidProjectProps = {
  projectName: string;
  getProjectPath: (projectName: string) => string;
};

const AutomlInvalidProject: React.FC<AutomlInvalidProjectProps> = ({
  projectName,
  getProjectPath,
}) => {
  const { projects, selectProject } = useWorkingProject();
  const projectOptions = projects.map(({ name, displayName }) => ({
    name,
    displayName: displayName ?? name,
  }));

  return (
    <EmptyStateErrorMessage
      title="Project not found"
      bodyText={`Project ${projectName} was not found.`}
    >
      <ProjectSelector
        namespace={projectName}
        namespacesOverride={projectOptions}
        getSelectionHref={getProjectPath}
        onSelection={(name) => {
          const project = projects.find((candidate) => candidate.name === name);
          if (project) {
            selectProject(project);
          }
        }}
        invalidDropdownPlaceholder="Select project"
        primary
      />
    </EmptyStateErrorMessage>
  );
};

export default AutomlInvalidProject;
