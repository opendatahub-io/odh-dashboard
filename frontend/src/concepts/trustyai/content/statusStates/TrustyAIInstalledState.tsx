import * as React from 'react';
import { Button, Tooltip } from '@patternfly/react-core';
import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import { useWorkingProject } from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import ProjectChangeConfirmation from '#~/components/ProjectChangeConfirmation';
import DeleteTrustyAIModal from '#~/concepts/trustyai/content/DeleteTrustyAIModal';

const NO_PERMISSION_TOOLTIP =
  "You don't have permission to configure TrustyAI in this project. To request access, contact your project administrator.";

type TrustyAIInstalledStateProps = {
  namespace?: string;
  uninstalling?: boolean;
  onDelete: () => Promise<void>;
  permissionDenied?: boolean;
};

const TrustyAIInstalledState: React.FC<TrustyAIInstalledStateProps> = ({
  namespace,
  uninstalling,
  onDelete,
  permissionDenied,
}) => {
  const [openModal, setOpenModal] = React.useState(false);
  const { activeProject } = useWorkingProject();
  const unifiedProjectSelectorEnabled = useIsAreaAvailable(
    SupportedArea.UNIFIED_PROJECT_SELECTOR,
  ).status;
  const [projectChangeRequested, setProjectChangeRequested] = React.useState(false);

  const handleDelete = () => {
    if (permissionDenied) {
      return;
    }
    if (!unifiedProjectSelectorEnabled || activeProject?.name === namespace) {
      setOpenModal(true);
      return;
    }
    setProjectChangeRequested(true);
  };

  const button = (
    <Button
      data-testid="trustyai-uninstall-button"
      variant="tertiary"
      isAriaDisabled={permissionDenied || uninstalling}
      isLoading={uninstalling}
      onClick={handleDelete}
    >
      {uninstalling ? 'Uninstalling' : 'Uninstall'} TrustyAI service
    </Button>
  );

  return (
    <>
      {projectChangeRequested && namespace && (
        <ProjectChangeConfirmation
          projectName={namespace}
          activeProjectName={activeProject?.name}
          activeProjectDisplayName={activeProject?.displayName}
          onConfirmed={() => {
            setProjectChangeRequested(false);
            setOpenModal(true);
          }}
          onCancelled={() => setProjectChangeRequested(false)}
        />
      )}
      {permissionDenied ? <Tooltip content={NO_PERMISSION_TOOLTIP}>{button}</Tooltip> : button}
      {openModal && <DeleteTrustyAIModal onDelete={onDelete} onClose={() => setOpenModal(false)} />}
    </>
  );
};

export default TrustyAIInstalledState;
