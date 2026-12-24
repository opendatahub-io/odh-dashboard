import * as React from 'react';
import { useNavigate } from 'react-router-dom';
import { useProjectChangeHandler, useWorkingProject } from '@odh-dashboard/ui-core';

type ProjectChangeConfirmationProps = {
  getProjectPath: (projectName: string) => string;
  description: (projectName: string) => React.ReactNode;
};

const ProjectChangeConfirmation: React.FC<ProjectChangeConfirmationProps> = ({
  getProjectPath,
  description,
}) => {
  const navigate = useNavigate();
  const { selectProject } = useWorkingProject();

  useProjectChangeHandler((nextProject) => ({
    description: description(nextProject.displayName || nextProject.name),
    onConfirm: async () => {
      await selectProject(nextProject);
      navigate(getProjectPath(nextProject.name));
    },
  }));

  return null;
};

export default ProjectChangeConfirmation;
