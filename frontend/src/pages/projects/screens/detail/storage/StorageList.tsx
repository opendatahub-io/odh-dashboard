import * as React from 'react';
import { Button, Popover } from '@patternfly/react-core';
import { OutlinedQuestionCircleIcon } from '@patternfly/react-icons';
import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import { EmptyDetailsView, DashboardPopupIconButton } from '@odh-dashboard/ui-core';
import {
  useProjectChangeHandler,
  useWorkingProject,
} from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import { getDisplayNameFromK8sResource } from '@odh-dashboard/k8s-core';
import { ProjectSectionID } from '#~/pages/projects/screens/detail/types';
import { ProjectSectionTitles } from '#~/pages/projects/screens/detail/const';
import { ProjectDetailsContext } from '#~/pages/projects/ProjectDetailsContext';
import DetailsSection from '#~/pages/projects/screens/detail/DetailsSection';
import { ProjectObjectType, typedEmptyImage } from '#~/concepts/design/utils';
import StorageTable from './StorageTable';
import ClusterStorageModal from './ClusterStorageModal';
import { useStorageContextType } from './useStorageContextType';

type AddClusterStorageProjectChangeProps = {
  projectName: string;
  projectDisplayName: string;
  activeProjectName?: string;
  activeProjectDisplayName?: string;
  onConfirmed: () => void;
  onCancelled: () => void;
};

const AddClusterStorageProjectChange: React.FC<AddClusterStorageProjectChangeProps> = ({
  projectName,
  projectDisplayName,
  activeProjectName,
  activeProjectDisplayName,
  onConfirmed,
  onCancelled,
}) => {
  const { requestProjectChange, selectProject } = useWorkingProject();

  useProjectChangeHandler(() => ({
    description: (
      <>
        To continue, switch your working project from{' '}
        <strong>{activeProjectDisplayName || activeProjectName}</strong> to{' '}
        <strong>{projectDisplayName}</strong>. The change will be made in the project you are
        viewing.
      </>
    ),
    onCancel: onCancelled,
    titleIconVariant: undefined,
    confirmLabel: 'Switch and continue',
    cancelLabel: 'Cancel',
    reopenSelectorOnCancel: false,
    onConfirm: async () => {
      onConfirmed();
      await selectProject({ name: projectName });
    },
  }));

  React.useLayoutEffect(() => {
    void requestProjectChange?.({ name: projectName });
  }, [projectName, requestProjectChange]);

  return null;
};

const StorageList: React.FC = () => {
  const [isOpen, setOpen] = React.useState(false);
  const {
    notebooks: { refresh: refreshNotebooks },
    pvcs: { data: pvcs, loaded: pvcsLoaded, error: pvcsError, refresh: refreshPvcs },
  } = React.useContext(ProjectDetailsContext);
  const isPvcsEmpty = pvcs.length === 0;
  const projectName = React.useContext(ProjectDetailsContext).currentProject.metadata.name;
  const projectDisplayName = getDisplayNameFromK8sResource(
    React.useContext(ProjectDetailsContext).currentProject,
  );
  const unifiedProjectSelectorEnabled = useIsAreaAvailable(
    SupportedArea.UNIFIED_PROJECT_SELECTOR,
  ).status;
  const { activeProject } = useWorkingProject();
  const [projectChangeRequested, setProjectChangeRequested] = React.useState(false);

  const [storageContextTypes, storageContextTypesLoaded] = useStorageContextType();

  const refresh = () => {
    refreshPvcs();
    refreshNotebooks();
  };

  const openStorageModal = React.useCallback(() => setOpen(true), []);
  const handleAddClusterStorage = React.useCallback(() => {
    if (!unifiedProjectSelectorEnabled || activeProject?.name === projectName) {
      openStorageModal();
    } else {
      setProjectChangeRequested(true);
    }
  }, [activeProject?.name, openStorageModal, projectName, unifiedProjectSelectorEnabled]);

  return (
    <>
      {projectChangeRequested && (
        <AddClusterStorageProjectChange
          projectName={projectName}
          projectDisplayName={projectDisplayName}
          activeProjectName={activeProject?.name}
          activeProjectDisplayName={activeProject?.displayName}
          onConfirmed={() => {
            setProjectChangeRequested(false);
            openStorageModal();
          }}
          onCancelled={() => setProjectChangeRequested(false)}
        />
      )}
      <DetailsSection
        id={ProjectSectionID.CLUSTER_STORAGES}
        objectType={ProjectObjectType.clusterStorage}
        title={ProjectSectionTitles[ProjectSectionID.CLUSTER_STORAGES] || ''}
        popover={
          <Popover
            headerContent="About cluster storage"
            bodyContent="Cluster storage saves your project’s data on a selected cluster. You can optionally connect cluster storage to a workbench. "
          >
            <DashboardPopupIconButton
              icon={<OutlinedQuestionCircleIcon />}
              aria-label="More info"
            />
          </Popover>
        }
        actions={[
          <Button
            onClick={handleAddClusterStorage}
            key={`action-${ProjectSectionID.CLUSTER_STORAGES}`}
            variant="primary"
            data-testid="actions-cluster-storage-button"
          >
            Add cluster storage
          </Button>,
        ]}
        isLoading={!pvcsLoaded}
        isEmpty={isPvcsEmpty}
        loadError={pvcsError}
        emptyState={
          <EmptyDetailsView
            title="Start by adding cluster storage"
            description="Cluster storage saves your project’s data on a selected cluster. You can optionally connect cluster storage to a workbench."
            iconImage={typedEmptyImage(ProjectObjectType.clusterStorage)}
            imageAlt="add cluster storage"
            createButton={
              <Button
                data-testid="cluster-storage-button"
                onClick={handleAddClusterStorage}
                variant="primary"
              >
                Add cluster storage
              </Button>
            }
          />
        }
      >
        {!isPvcsEmpty ? (
          <StorageTable
            pvcs={pvcs}
            refresh={refresh}
            onAddPVC={handleAddClusterStorage}
            storageContextTypes={storageContextTypes}
            storageContextTypesLoaded={storageContextTypesLoaded}
          />
        ) : null}
      </DetailsSection>
      {isOpen ? (
        <ClusterStorageModal
          onClose={(submitted) => {
            setOpen(false);
            if (submitted) {
              refresh();
            }
          }}
          storageContextTypes={storageContextTypes}
          storageContextTypesLoaded={storageContextTypesLoaded}
        />
      ) : null}
    </>
  );
};

export default StorageList;
