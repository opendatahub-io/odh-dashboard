import React from 'react';
import { useNavigate } from 'react-router-dom';
import {
  useProjectChangeHandler,
  useWorkingProject,
} from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import { autoragExperimentsPathname } from '~/app/utilities/routes';

const AutoragConfigureProjectChangeGuard: React.FC = () => {
  const { projects, selectProject } = useWorkingProject();
  const navigate = useNavigate();
  const mounted = React.useRef(false);

  React.useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useProjectChangeHandler((project) => ({
    description:
      'Switching projects will discard your current AutoRAG configuration. Do you want to continue?',
    onConfirm: async () => {
      // The host project list can change while confirmation is open.
      if (!projects.some(({ name }) => name === project.name)) {
        throw new Error('This project is no longer available. Cancel and choose another project.');
      }
      // Keep the draft available if selection fails. The project-keyed outlet clears it only
      // after a successful switch; resetting it before selection would make retries destructive.
      await selectProject(project);
      // Selection may finish after the user has left the configuration flow.
      if (mounted.current) {
        navigate(`${autoragExperimentsPathname}/${project.name}`, { replace: true });
      }
    },
  }));

  return null;
};

export default AutoragConfigureProjectChangeGuard;
