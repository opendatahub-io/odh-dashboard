import * as React from 'react';
import ProjectSelector from '@odh-dashboard/ui-core/components/projectSelector/ProjectSelector';
import { useLocation, useNavigate } from 'react-router-dom';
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
  const { namespaces, namespacesLoaded, updatePreferredNamespace } =
    useNamespaceSelectorWithPersistence();
  const { projects, status } = useWorkingProject();
  // Standalone EvalHub mounts no WorkingProjectProvider, so it keeps the legacy namespace list.
  const isStandaloneMode = status === WorkingProjectStatusValue.ProviderAbsent;
  const selectorNamespaces = isStandaloneMode
    ? namespaces
    : projects.map(({ name, displayName }) => ({ name, displayName: displayName || name }));

  return (
    <div data-testid="eval-hub-project-selector">
      <ProjectSelector
        {...projectSelectorProps}
        onSelection={(projectName) => {
          if (isStandaloneMode) {
            const match = namespaces.find((n) => n.name === projectName) ?? undefined;
            updatePreferredNamespace(match);
            navigate({ pathname: getRedirectPath(projectName), search });
            return;
          }
          if (projects.some(({ name }) => name === projectName)) {
            // The route-sync hook selects the shared project after navigation.
            navigate({ pathname: getRedirectPath(projectName), search });
          }
        }}
        namespace={namespace ?? ''}
        isLoading={
          isStandaloneMode ? !namespacesLoaded : status === WorkingProjectStatusValue.Loading
        }
        namespacesOverride={selectorNamespaces}
      />
    </div>
  );
};

export default EvalHubProjectSelector;
