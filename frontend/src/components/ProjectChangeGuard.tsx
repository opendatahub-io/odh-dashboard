import * as React from 'react';
import {
  useProjectChangeHandler,
  useWorkingProject,
} from '@odh-dashboard/ui-core/context/WorkingProjectContext';

type ProjectChangeGuardProps = {
  description: React.ReactNode;
};

/**
 * Asks for confirmation before a project change discards the edits of a dirty form.
 * Mount it only while the form has edits, so the shared selector prompts only then.
 */
const ProjectChangeGuard: React.FC<ProjectChangeGuardProps> = ({ description }) => {
  const { selectProject } = useWorkingProject();

  useProjectChangeHandler((project) => ({
    description,
    // Selecting the project is enough: the route sync replaces the URL and the page remounts for
    // the new namespace, which discards the edits. Clearing them here would unmount this guard
    // and its cleanup would drop the pending change before it is confirmed.
    onConfirm: () => selectProject(project),
  }));

  return null;
};

export default ProjectChangeGuard;
