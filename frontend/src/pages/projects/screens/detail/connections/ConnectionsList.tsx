import * as React from 'react';
import { Button, Popover, Tooltip } from '@patternfly/react-core';
import { OutlinedQuestionCircleIcon } from '@patternfly/react-icons';
import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import { EmptyDetailsView, DashboardPopupIconButton } from '@odh-dashboard/ui-core';
import {
  useProjectChangeHandler,
  useWorkingProject,
} from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import { createSecret, replaceSecret } from '@odh-dashboard/k8s-core/api/secrets';
import { ProjectSectionID } from '#~/pages/projects/screens/detail/types';
import { ProjectSectionTitles } from '#~/pages/projects/screens/detail/const';
import { ProjectDetailsContext } from '#~/pages/projects/ProjectDetailsContext';
import DetailsSection from '#~/pages/projects/screens/detail/DetailsSection';
import { ProjectObjectType, typedEmptyImage } from '#~/concepts/design/utils';
import { Connection } from '#~/concepts/connectionTypes/types';
import { useWatchConnectionTypes } from '#~/utilities/useWatchConnectionTypes';
import { filterEnabledConnectionTypes } from '#~/concepts/connectionTypes/utils';
import ConnectionsTable from './ConnectionsTable';
import { ManageConnectionModal } from './ManageConnectionsModal';
import { useGetConnectedResources } from './useGetConnectedResources';

const ConnectionsDescription =
  'Connections enable you to store and retrieve information that typically should not be stored in code. For example, you can store details (including credentials) for object storage, databases, and more. You can then attach the connections to artifacts in your project, such as workbenches and model servers.';

type CreateConnectionProjectChangeProps = {
  projectName: string;
  onConfirmed: () => void;
  onCancelled: () => void;
};

const CreateConnectionProjectChange: React.FC<CreateConnectionProjectChangeProps> = ({
  projectName,
  onConfirmed,
  onCancelled,
}) => {
  const { requestProjectChange, selectProject, activeProject } = useWorkingProject();

  useProjectChangeHandler(() => ({
    description: (
      <>
        To continue, switch your working project from{' '}
        <strong>{activeProject?.displayName || activeProject?.name}</strong> to{' '}
        <strong>{projectName}</strong>. The change will be made in the project you are viewing.
      </>
    ),
    onCancel: onCancelled,
    reopenSelectorOnCancel: false,
    confirmLabel: 'Switch and continue',
    cancelLabel: 'Cancel',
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

const ConnectionsList: React.FC = () => {
  const {
    connections: { data: connections, loaded, error, refresh: refreshConnections },
    currentProject,
  } = React.useContext(ProjectDetailsContext);
  const [connectionTypes, connectionTypesLoaded, connectionTypesError] = useWatchConnectionTypes();
  const enabledConnectionTypes = React.useMemo(
    () => filterEnabledConnectionTypes(connectionTypes),
    [connectionTypes],
  );

  const [manageConnectionModal, setManageConnectionModal] = React.useState<{
    connection?: Connection;
    isEdit?: boolean;
  }>();
  const [projectChangeRequested, setProjectChangeRequested] = React.useState(false);
  const { activeProject } = useWorkingProject();
  const unifiedProjectSelectorEnabled = useIsAreaAvailable(
    SupportedArea.UNIFIED_PROJECT_SELECTOR,
  ).status;

  const tooltipRef = React.useRef<HTMLButtonElement>();

  const {
    loaded: connectedResourcesLoaded,
    getConnectedResourceLabels,
    hookNotifications,
  } = useGetConnectedResources(currentProject);

  const openCreateConnection = React.useCallback(() => {
    setManageConnectionModal({});
  }, []);

  const handleCreateConnection = React.useCallback(() => {
    if (!unifiedProjectSelectorEnabled || activeProject?.name === currentProject.metadata.name) {
      openCreateConnection();
      return;
    }
    setProjectChangeRequested(true);
  }, [
    activeProject?.name,
    currentProject.metadata.name,
    openCreateConnection,
    unifiedProjectSelectorEnabled,
  ]);

  return (
    <>
      {projectChangeRequested && (
        <CreateConnectionProjectChange
          projectName={currentProject.metadata.name}
          onConfirmed={() => {
            setProjectChangeRequested(false);
            openCreateConnection();
          }}
          onCancelled={() => setProjectChangeRequested(false)}
        />
      )}
      {hookNotifications}
      <DetailsSection
        objectType={ProjectObjectType.connections}
        id={ProjectSectionID.CONNECTIONS}
        title={ProjectSectionTitles[ProjectSectionID.CONNECTIONS]}
        popover={
          <Popover headerContent="About connections" bodyContent={ConnectionsDescription}>
            <DashboardPopupIconButton
              icon={<OutlinedQuestionCircleIcon />}
              aria-label="More info"
            />
          </Popover>
        }
        actions={[
          <>
            <Button
              data-testid="add-connection-button"
              variant="primary"
              onClick={handleCreateConnection}
              aria-describedby={
                enabledConnectionTypes.length === 0 ? 'no-connection-types-tooltip' : undefined
              }
              isAriaDisabled={enabledConnectionTypes.length === 0}
              ref={tooltipRef}
            >
              Create connection
            </Button>
            {enabledConnectionTypes.length === 0 && (
              <Tooltip
                id="no-connection-types-tooltip"
                content="No connection types available"
                triggerRef={tooltipRef}
              />
            )}
          </>,
        ]}
        isLoading={!loaded || !connectionTypesLoaded}
        isEmpty={connections.length === 0}
        loadError={error || connectionTypesError}
        emptyState={
          <EmptyDetailsView
            title="No connections"
            description={ConnectionsDescription}
            iconImage={typedEmptyImage(ProjectObjectType.connections)}
            imageAlt="create a connection"
            createButton={
              <>
                <Button
                  variant="primary"
                  data-testid="create-connection-button"
                  aria-describedby={
                    enabledConnectionTypes.length === 0 ? 'no-connection-types-tooltip' : undefined
                  }
                  isAriaDisabled={enabledConnectionTypes.length === 0}
                  onClick={handleCreateConnection}
                  ref={tooltipRef}
                >
                  Create connection
                </Button>
                {enabledConnectionTypes.length === 0 && (
                  <Tooltip
                    id="no-connection-types-tooltip"
                    content="No connection types available"
                    triggerRef={tooltipRef}
                  />
                )}
              </>
            }
          />
        }
      >
        <ConnectionsTable
          namespace={currentProject.metadata.name}
          connections={connections}
          connectionTypes={connectionTypes}
          refreshConnections={refreshConnections}
          setManageConnectionModal={(modalConnection?: Connection) =>
            setManageConnectionModal({ connection: modalConnection, isEdit: true })
          }
          getConnectedResourceLabels={getConnectedResourceLabels}
          connectedResourcesLoaded={connectedResourcesLoaded}
        />
      </DetailsSection>
      {manageConnectionModal && (
        <ManageConnectionModal
          connection={manageConnectionModal.connection}
          connectionTypes={connectionTypes}
          project={currentProject}
          onClose={(refresh) => {
            setManageConnectionModal(undefined);
            if (refresh) {
              refreshConnections();
            }
          }}
          onSubmit={(connection: Connection) =>
            manageConnectionModal.isEdit ? replaceSecret(connection) : createSecret(connection)
          }
          isEdit={manageConnectionModal.isEdit}
        />
      )}
    </>
  );
};

export default ConnectionsList;
