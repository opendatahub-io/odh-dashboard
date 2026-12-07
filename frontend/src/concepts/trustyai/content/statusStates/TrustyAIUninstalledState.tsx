import * as React from 'react';
import { Button, Tooltip } from '@patternfly/react-core';
import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import { useWorkingProject } from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import InstallTrustyModal from '#~/concepts/trustyai/content/InstallTrustyModal';
import { UseManageTrustyAICRReturnType } from '#~/concepts/trustyai/useManageTrustyAICR';
import ProjectChangeConfirmation from '#~/components/ProjectChangeConfirmation';

const NO_PERMISSION_TOOLTIP =
  "You don't have permission to configure TrustyAI in this project. To request access, contact your project administrator.";

type TrustyAIUninstalledStateProps = {
  namespace: string;
  onInstallExistingDB: UseManageTrustyAICRReturnType['installCRForExistingDB'];
  onInstallNewDB: UseManageTrustyAICRReturnType['installCRForNewDB'];
  permissionDenied?: boolean;
};

const TrustyAIUninstalledState: React.FC<TrustyAIUninstalledStateProps> = ({
  namespace,
  onInstallExistingDB,
  onInstallNewDB,
  permissionDenied,
}) => {
  const [openModal, setOpenModal] = React.useState(false);
  const { activeProject } = useWorkingProject();
  const unifiedProjectSelectorEnabled = useIsAreaAvailable(
    SupportedArea.UNIFIED_PROJECT_SELECTOR,
  ).status;
  const [projectChangeRequested, setProjectChangeRequested] = React.useState(false);

  const handleConfigure = () => {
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
      data-testid="trustyai-configure-button"
      variant="tertiary"
      isAriaDisabled={permissionDenied}
      onClick={handleConfigure}
    >
      Configure TrustyAI service
    </Button>
  );

  return (
    <>
      {projectChangeRequested && (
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
      {openModal && (
        <InstallTrustyModal
          namespace={namespace}
          onInstallExistingDB={onInstallExistingDB}
          onInstallNewDB={onInstallNewDB}
          onClose={() => setOpenModal(false)}
        />
      )}
    </>
  );
};

export default TrustyAIUninstalledState;
