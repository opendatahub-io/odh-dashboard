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
  shouldRequestOnMount?: boolean;
  onBeforeSelect?: (projectName: string) => void;
  onConfirmed?: (projectName: string) => void;
  onCancelled?: () => void;
};

const ProjectChangeConfirmation: React.FC<ProjectChangeConfirmationProps> = ({
  projectName,
  projectDisplayName,
  activeProjectName,
  activeProjectDisplayName,
  shouldRequestOnMount = true,
  onBeforeSelect,
  onConfirmed,
  onCancelled,
}) => {
  const { activeProject, requestProjectChange, selectProject } = useWorkingProject();

  useProjectChangeHandler((requestedProject) => {
    const targetProjectName = shouldRequestOnMount ? projectName : requestedProject.name;
    const targetProjectDisplayName = shouldRequestOnMount
      ? projectDisplayName || projectName
      : requestedProject.displayName || requestedProject.name;

    return {
      description: (
        <>
          To continue, switch your working project from{' '}
          <strong>{activeProjectDisplayName || activeProjectName}</strong> to{' '}
          <strong>{targetProjectDisplayName}</strong>. The change will be made in the project you
          are viewing.
        </>
      ),
      onCancel: onCancelled,
      titleIconVariant: undefined,
      confirmLabel: 'Switch and continue',
      cancelLabel: 'Cancel',
      reopenSelectorOnCancel: false,
      onConfirm: async () => {
        onBeforeSelect?.(targetProjectName);
        await selectProject({ name: targetProjectName });
        onConfirmed?.(targetProjectName);
      },
    };
  });

  React.useLayoutEffect(() => {
    if (!shouldRequestOnMount || activeProject?.name === projectName) {
      return;
    }
    void requestProjectChange?.({ name: projectName });
  }, [activeProject?.name, projectName, shouldRequestOnMount, requestProjectChange]);

  return null;
};

export default ProjectChangeConfirmation;
