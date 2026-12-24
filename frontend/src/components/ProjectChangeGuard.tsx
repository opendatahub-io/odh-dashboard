import * as React from 'react';
import { useNavigate } from 'react-router-dom';
import {
  useProjectChangeHandler,
  useWorkingProject,
} from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import type { ProjectIdentity } from '@odh-dashboard/ui-core/context/WorkingProjectContext';

type ProjectChangeGuardProps = {
  description: React.ReactNode;
  enabled?: boolean;
  getRedirectPath?: (project: ProjectIdentity) => string | undefined;
  onConfirm?: (project: ProjectIdentity) => void | Promise<void>;
  reopenSelectorOnCancel?: boolean;
};

/**
 * Asks for confirmation before a project change discards the edits of a dirty form.
 * Mount it only while the form has edits, so the shared selector prompts only then.
 */
const ProjectChangeGuard: React.FC<ProjectChangeGuardProps> = ({
  description,
  enabled = true,
  getRedirectPath,
  onConfirm,
  reopenSelectorOnCancel = true,
}) => {
  const navigate = useNavigate();
  const { selectProject } = useWorkingProject();

  useProjectChangeHandler(
    (project) => ({
      description,
      reopenSelectorOnCancel,
      onConfirm: async () => {
        await selectProject(project);
        await onConfirm?.(project);
        const redirectPath = getRedirectPath?.(project);
        if (redirectPath) {
          navigate(redirectPath, { replace: true });
        }
      },
    }),
    enabled,
  );

  return null;
};

export default ProjectChangeGuard;
