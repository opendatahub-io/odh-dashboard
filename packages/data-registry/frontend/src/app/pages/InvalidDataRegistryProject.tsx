import * as React from 'react';
import EmptyStateErrorMessage from '@odh-dashboard/ui-core/components/EmptyStateErrorMessage';
import ProjectSelector from '@odh-dashboard/ui-core/components/projectSelector/ProjectSelector';
import { useWorkingProject } from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import { browseUrl } from '~/app/utilities/routes';

type InvalidDataRegistryProjectProps = {
  projectName: string;
};

const InvalidDataRegistryProject: React.FC<InvalidDataRegistryProjectProps> = ({ projectName }) => {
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
          displayName: displayName || name,
        }))}
        getSelectionHref={browseUrl}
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

export default InvalidDataRegistryProject;
