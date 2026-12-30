import * as React from 'react';
import {
  type ProjectIdentity,
  useProjectChangeHandler,
  useWorkingProject,
} from '@odh-dashboard/ui-core/context/WorkingProjectContext';

type ProjectChangeConfirmationProps = {
  project?: ProjectIdentity;
  onConfirm: (project: ProjectIdentity) => void | Promise<void>;
  onCancel: () => void;
};

const ProjectChangeConfirmation: React.FC<ProjectChangeConfirmationProps> = ({
  project,
  onConfirm,
  onCancel,
}) => {
  const { activeProject, selectProject, requestProjectChange } = useWorkingProject();
  const requestedProjectName = React.useRef<string>();

  useProjectChangeHandler(
    (requestedProject) => ({
      title: 'Switch working project?',
      confirmLabel: 'Switch',
      showTitleIcon: false,
      reopenSelectorOnCancel: false,
      onCancel,
      description: (
        <>
          Switch your working project to{' '}
          <strong>{requestedProject.displayName || requestedProject.name}</strong> to view its
          details, or cancel to keep working in{' '}
          <strong>{activeProject?.displayName || activeProject?.name}</strong>.
        </>
      ),
      onConfirm: async () => {
        await selectProject(requestedProject);
        await onConfirm(requestedProject);
      },
    }),
    Boolean(project),
  );

  React.useLayoutEffect(() => {
    if (!project) {
      return;
    }
    if (requestedProjectName.current === project.name) {
      return;
    }
    requestedProjectName.current = project.name;
    requestProjectChange?.(project);
  }, [project, requestProjectChange]);

  React.useEffect(() => {
    if (!project) {
      requestedProjectName.current = undefined;
    }
  }, [project]);

  return null;
};

export default ProjectChangeConfirmation;
