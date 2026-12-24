// eslint-disable-next-line @odh-dashboard/no-restricted-imports -- re-exporting shared utilities from k8s-core for backward compatibility
export {
  isAiProject,
  isAvailableProject,
  getProjectOwner,
  getProjectCreationTime,
  namespaceToProjectDisplayName,
  projectDisplayNameToNamespace,
} from '@odh-dashboard/k8s-core';

import { WORKING_PROJECT_REVIEW_EVENT } from '#~/const';

export const handleCreatedProject = ({
  projectName,
  unifiedProjectSelectorEnabled,
  activeProjectName,
  navigate,
}: {
  projectName: string;
  unifiedProjectSelectorEnabled: boolean;
  activeProjectName?: string;
  navigate: (path: string) => void;
}): void => {
  if (!unifiedProjectSelectorEnabled || !activeProjectName || activeProjectName === projectName) {
    navigate(`/projects/${projectName}`);
    return;
  }

  window.dispatchEvent(
    new CustomEvent(WORKING_PROJECT_REVIEW_EVENT, {
      detail: { projectName },
    }),
  );
};
