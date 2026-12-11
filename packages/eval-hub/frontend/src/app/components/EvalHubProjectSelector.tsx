import * as React from 'react';
import ProjectSelector from '@odh-dashboard/ui-core/components/projectSelector/ProjectSelector';
import { useLocation, useNavigate } from 'react-router-dom';
import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import {
  useWorkingProject,
  WorkingProjectStatusValue,
} from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import { useNamespaceSelectorWithPersistence } from '~/app/hooks/useNamespaceSelectorWithPersistence';

type EvalHubProjectSelectorProps = {
  namespace?: string;
  /** Must return a bare pathname with no query string — the current search params are preserved and appended separately. */
  getRedirectPath: (namespace: string) => string;
} & Omit<React.ComponentProps<typeof ProjectSelector>, 'onSelection' | 'namespace'>;

const EvalHubProjectSelector: React.FC<EvalHubProjectSelectorProps> = ({
  getRedirectPath,
  namespace,
  ...projectSelectorProps
}) => {
  const { search } = useLocation();
  const navigate = useNavigate();
  const { namespaces, updatePreferredNamespace, namespacesLoaded } =
    useNamespaceSelectorWithPersistence();
  const isUnifiedProjectSelectorEnabled = useIsAreaAvailable(
    SupportedArea.UNIFIED_PROJECT_SELECTOR,
  ).status;
  const { projects, status } = useWorkingProject();
  const selectorNamespaces = isUnifiedProjectSelectorEnabled
    ? projects.map(({ name, displayName }) => ({ name, displayName: displayName || name }))
    : namespaces;

  return (
    <div data-testid="eval-hub-project-selector">
      <ProjectSelector
        {...projectSelectorProps}
        onSelection={(projectName) => {
          if (isUnifiedProjectSelectorEnabled) {
            if (projects.some(({ name }) => name === projectName)) {
              // The route-sync hook selects the shared project after navigation.
              navigate({ pathname: getRedirectPath(projectName), search });
            }
            return;
          }
          const match = projectName
            ? // eslint-disable-next-line prettier/prettier
              (namespaces.find((n) => n.name === projectName) ?? undefined)
            : undefined;
          updatePreferredNamespace(match);
          navigate({ pathname: getRedirectPath(projectName), search });
        }}
        namespace={namespace ?? ''}
        isLoading={
          isUnifiedProjectSelectorEnabled
            ? status === WorkingProjectStatusValue.Loading
            : !namespacesLoaded
        }
        namespacesOverride={selectorNamespaces}
      />
    </div>
  );
};

export default EvalHubProjectSelector;
