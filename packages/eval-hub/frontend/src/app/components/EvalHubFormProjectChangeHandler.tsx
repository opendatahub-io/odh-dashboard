import * as React from 'react';
import { useNavigate } from 'react-router-dom';
import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import {
  useProjectChangeHandler,
  useWorkingProject,
} from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import { evaluationsBaseRoute } from '~/app/routes';

type EvalHubFormProjectChangeHandlerProps = {
  isDirty: boolean;
  onDiscard?: () => void;
};

const FormProjectChangeHandler: React.FC<
  Pick<EvalHubFormProjectChangeHandlerProps, 'onDiscard'>
> = ({ onDiscard }) => {
  const { selectProject } = useWorkingProject();
  const navigate = useNavigate();
  const lifetime = React.useRef<symbol>();

  React.useLayoutEffect(() => {
    lifetime.current = Symbol('eval-hub-form');
    return () => {
      lifetime.current = undefined;
    };
  }, []);

  useProjectChangeHandler((project) => ({
    description: 'Switching projects will discard your unsaved evaluation changes and selections.',
    onConfirm: async () => {
      const owner = lifetime.current;
      // Preserve the current form if host selection fails so the shared dialog can retry.
      await selectProject(project);
      // Route synchronization may already have unmounted this form, or the user may have left
      // while the host was selecting. Never let an obsolete continuation close or navigate.
      if (!owner || lifetime.current !== owner) {
        return;
      }
      onDiscard?.();
      navigate(evaluationsBaseRoute(project.name), { replace: true, state: null });
    },
  }));

  return null;
};

/** Form-owned registration; the shared working-project selector renders the confirmation dialog. */
const EvalHubFormProjectChangeHandler: React.FC<EvalHubFormProjectChangeHandlerProps> = (props) => {
  const enabled = useIsAreaAvailable(SupportedArea.UNIFIED_PROJECT_SELECTOR).status;
  return enabled && props.isDirty ? <FormProjectChangeHandler onDiscard={props.onDiscard} /> : null;
};

export default EvalHubFormProjectChangeHandler;
