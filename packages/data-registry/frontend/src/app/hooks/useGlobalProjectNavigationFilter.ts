import * as React from 'react';
import { useWorkingProject } from '@odh-dashboard/ui-core/context/WorkingProjectContext';

export const useGlobalProjectNavigationFilter = (
  sourceProject: string | undefined,
  enabled: boolean,
): void => {
  const { registerProjectVisibilityFilter } = useWorkingProject();

  React.useEffect(() => {
    if (!enabled || !sourceProject || !registerProjectVisibilityFilter) {
      return undefined;
    }
    return registerProjectVisibilityFilter((name) => name !== sourceProject);
  }, [enabled, registerProjectVisibilityFilter, sourceProject]);
};
