import * as React from 'react';
import {
  useProjectChangeHandler,
  useWorkingProject,
} from '@odh-dashboard/ui-core/context/WorkingProjectContext';

type ProjectChangeConfirmationProps = {
  projectName: string;
  projectDisplayName?: string;
  activeProjectName?: string;
  activeProjectDisplayName?: string;
  onConfirmed: () => void;
  onCancelled: () => void;
};

const ProjectChangeConfirmation: React.FC<ProjectChangeConfirmationProps> = ({
  projectName,
  projectDisplayName,
  activeProjectName,
  activeProjectDisplayName,
  onConfirmed,
  onCancelled,
}) => {
  const { activeProject, requestProjectChange, selectProject } = useWorkingProject();

  useProjectChangeHandler(() => ({
    description: (
      <>
        To continue, switch your working project from{' '}
        <strong>{activeProjectDisplayName || activeProjectName}</strong> to{' '}
        <strong>{projectDisplayName || projectName}</strong>. The change will be made in the project
        you are viewing.
      </>
    ),
    onCancel: onCancelled,
    titleIconVariant: undefined,
    confirmLabel: 'Switch and continue',
    cancelLabel: 'Cancel',
    reopenSelectorOnCancel: false,
    onConfirm: async () => {
      await selectProject({ name: projectName });
      onConfirmed();
    },
  }));

  React.useLayoutEffect(() => {
    if (activeProject?.name === projectName) {
      return;
    }
    void requestProjectChange?.({ name: projectName });
  }, [activeProject?.name, projectName, requestProjectChange]);

  return null;
};

export default ProjectChangeConfirmation;
