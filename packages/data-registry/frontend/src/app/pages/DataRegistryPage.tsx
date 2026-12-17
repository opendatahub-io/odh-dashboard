import React from 'react';
import {
  PageSection,
  EmptyState,
  EmptyStateBody,
  EmptyStateFooter,
  EmptyStateVariant,
  EmptyStateActions,
  Button,
  Spinner,
  Alert,
} from '@patternfly/react-core';
import { useSearchParams, useNavigate } from 'react-router-dom';
import {
  requiresWorkingProjectSelection,
  useWorkingProject,
  WorkingProjectStatusValue,
} from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import EmptyStateErrorMessage from '@odh-dashboard/ui-core/components/EmptyStateErrorMessage';
import InvalidDataRegistryProject from '~/app/pages/InvalidDataRegistryProject';
import { useNamespaces } from '~/app/hooks/useNamespaces';
import NewProjectButton from '~/app/components/NewProjectButton';
import './DataRegistryPage.scss';
import { useCollections } from '~/app/hooks/useCollections';
import { useAssets } from '~/app/hooks/useAssets';
import { useConnections } from '~/app/hooks/useConnections';
import { useLabels } from '~/app/hooks/useLabels';
import { hasDataRegistryWriteAccess, useDataRegistryAccess } from '~/app/utilities/access';
import RegistryAccessAlert from '~/app/components/RegistryAccessAlert';
import RegistryTable from '~/app/components/RegistryTable';
import ManageCollectionsModal from '~/app/components/ManageCollectionsModal';
import ManageLabelsModal from '~/app/components/ManageLabelsModal';
import RegisterDataModal from '~/app/components/RegisterDataModal';
import { shouldDisplayConnectionWarning } from '~/app/utilities/connectionUtils';
import noProjectsImage from '~/images/RHOAI-Registerdata-Noprojects-RGB.png';
import { useDataRegistryTrackEvent } from '~/app/hooks/useDataRegistryTrackEvent';
import { DATA_REGISTRY_EVENT_NAMES } from '~/app/utilities/tracking';
import { browseUrl } from '~/app/utilities/routes';

type NoProjectsPageProps = {
  onProjectCreated: (projectName: string) => void | Promise<void>;
};

type ProjectCreationErrorPageProps = {
  projectName: string;
  error?: Error;
  onRetry: () => void;
};

const NoProjectsPage: React.FC<NoProjectsPageProps> = ({ onProjectCreated }) => (
  <PageSection hasBodyWrapper={false} isFilled>
    <EmptyState
      headingLevel="h2"
      icon={() => (
        <img
          className="odh-data-registry__empty-state-image"
          src={noProjectsImage}
          alt="No projects"
        />
      )}
      titleText="No projects"
      variant={EmptyStateVariant.lg}
      data-testid="no-projects-empty-state"
    >
      <EmptyStateBody>To create and use data assets, first create a project.</EmptyStateBody>
      <EmptyStateFooter>
        <NewProjectButton onProjectCreated={onProjectCreated} />
      </EmptyStateFooter>
    </EmptyState>
  </PageSection>
);

const ProjectCreationErrorPage: React.FC<ProjectCreationErrorPageProps> = ({
  projectName,
  error,
  onRetry,
}) => (
  <PageSection hasBodyWrapper={false} isFilled>
    <EmptyState
      headingLevel="h2"
      titleText="Project is not available yet"
      variant={EmptyStateVariant.lg}
    >
      <EmptyStateBody>
        {error?.message ||
          `Project "${projectName}" was created, but it is not available in the project list yet.`}
      </EmptyStateBody>
      <EmptyStateFooter>
        <EmptyStateActions>
          <Button variant="primary" onClick={onRetry} data-testid="retry-project-creation">
            Retry
          </Button>
        </EmptyStateActions>
      </EmptyStateFooter>
    </EmptyState>
  </PageSection>
);

const DataRegistryPage: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const {
    activeProject,
    projects: workingProjects,
    status: workingProjectStatus,
  } = useWorkingProject();
  const trackEvent = useDataRegistryTrackEvent();
  const requestedProject = searchParams.get('project') || '';
  const [isCollectionsModalOpen, setIsCollectionsModalOpen] = React.useState(false);
  const [isLabelsModalOpen, setIsLabelsModalOpen] = React.useState(false);
  const [isRegisterModalOpen, setIsRegisterModalOpen] = React.useState(false);
  const [returnToRegisterData, setReturnToRegisterData] = React.useState(false);
  const returnToEditRef = React.useRef<(() => void) | undefined>(undefined);
  const [projectCreationFailure, setProjectCreationFailure] = React.useState<string>();

  const [, , namespacesError, namespacesRefresh] = useNamespaces();

  // The host-validated working projects are authoritative for the project selector.
  const projectsLoaded = workingProjectStatus !== WorkingProjectStatusValue.Loading;
  const projectsError = workingProjectStatus === WorkingProjectStatusValue.ProjectSourceError;
  const selectedProject = activeProject?.name ?? '';

  const [assets, assetsLoaded, assetsError, assetsRefresh, collectionNames] =
    useAssets(selectedProject);
  const [
    connections,
    connectionsLoaded,
    connectionsError,
    connectionsRefresh,
    connectionWarnings,
    fetchedConnectionDisplayData,
  ] = useConnections(selectedProject);
  const connectionDisplayData = fetchedConnectionDisplayData ?? connections;
  const hasExistingDchConnectionReferences =
    assetsLoaded && assets.some((asset) => asset.rawAsset?.connection_ref?.type === 'dch');
  const hasExistingRhaiConnectionReferences =
    assetsLoaded && assets.some((asset) => asset.rawAsset?.connection_ref?.type === 'secret');
  const visibleConnectionWarnings = connectionWarnings.filter((warning) =>
    shouldDisplayConnectionWarning(
      warning,
      hasExistingDchConnectionReferences,
      hasExistingRhaiConnectionReferences,
    ),
  );
  const [, collectionsLoaded, collectionsError, collectionsRefresh] = useCollections(
    selectedProject,
    assets,
    collectionNames,
  );
  const [labels, , , labelsRefresh] = useLabels(selectedProject);
  const access = useDataRegistryAccess(selectedProject);

  const handleRefresh = React.useCallback(async () => {
    await Promise.allSettled([assetsRefresh(), connectionsRefresh(), labelsRefresh()]);
  }, [assetsRefresh, connectionsRefresh, labelsRefresh]);

  const handleRetry = React.useCallback(async () => {
    await Promise.allSettled([
      assetsRefresh(),
      collectionsRefresh(),
      connectionsRefresh(),
      labelsRefresh(),
    ]);
  }, [assetsRefresh, collectionsRefresh, connectionsRefresh, labelsRefresh]);

  const handleCollectionsModalClose = React.useCallback(async () => {
    setIsCollectionsModalOpen(false);
    if (returnToRegisterData) {
      await assetsRefresh();
      setReturnToRegisterData(false);
      setIsRegisterModalOpen(true);
      return;
    }
    const returnToEdit = returnToEditRef.current;
    returnToEditRef.current = undefined;
    returnToEdit?.();
  }, [assetsRefresh, returnToRegisterData]);

  const handleLabelsModalClose = React.useCallback(() => {
    setIsLabelsModalOpen(false);
    if (returnToRegisterData) {
      setReturnToRegisterData(false);
      setIsRegisterModalOpen(true);
      return;
    }
    const returnToEdit = returnToEditRef.current;
    returnToEditRef.current = undefined;
    returnToEdit?.();
  }, [returnToRegisterData]);

  const handleProjectCreated = React.useCallback(
    async (projectName: string) => {
      const refreshedNamespaces = await namespacesRefresh();
      if (!refreshedNamespaces?.some((namespace) => namespace.name === projectName)) {
        setProjectCreationFailure(projectName);
        return;
      }

      setProjectCreationFailure(undefined);
      navigate(browseUrl(projectName), { replace: true });
    },
    [namespacesRefresh, navigate],
  );

  const handleProjectCreationRetry = React.useCallback(() => {
    if (projectCreationFailure) {
      void handleProjectCreated(projectCreationFailure);
    }
  }, [handleProjectCreated, projectCreationFailure]);

  if (projectCreationFailure) {
    return (
      <ProjectCreationErrorPage
        projectName={projectCreationFailure}
        error={namespacesError}
        onRetry={handleProjectCreationRetry}
      />
    );
  }

  if (projectsError) {
    return (
      <PageSection hasBodyWrapper={false} isFilled>
        <EmptyStateErrorMessage
          title="Projects unavailable"
          bodyText="Your projects could not be loaded. Try again later."
        />
      </PageSection>
    );
  }

  if (!projectsLoaded) {
    return (
      <PageSection hasBodyWrapper={false} isFilled>
        <EmptyState headingLevel="h2" titleText="Loading" variant={EmptyStateVariant.lg}>
          <Spinner size="xl" />
        </EmptyState>
      </PageSection>
    );
  }

  if (workingProjects.length === 0) {
    return <NoProjectsPage onProjectCreated={handleProjectCreated} />;
  }

  const canValidateRequestedProject =
    workingProjectStatus === WorkingProjectStatusValue.Listed ||
    workingProjectStatus === WorkingProjectStatusValue.RouteInvalid;
  const isInvalidRequestedProject =
    canValidateRequestedProject &&
    requestedProject &&
    !workingProjects.some(({ name }) => name === requestedProject);

  if (isInvalidRequestedProject) {
    return (
      <PageSection hasBodyWrapper={false} isFilled>
        <InvalidDataRegistryProject projectName={requestedProject} />
      </PageSection>
    );
  }

  const requiresProjectSelection = requiresWorkingProjectSelection(workingProjectStatus);

  if (requiresProjectSelection) {
    return (
      <PageSection hasBodyWrapper={false} isFilled>
        <EmptyState
          headingLevel="h2"
          titleText="Select a project to begin"
          variant={EmptyStateVariant.lg}
          data-testid="select-project-empty-state"
        >
          <EmptyStateBody>Choose a project from the project selector to continue.</EmptyStateBody>
        </EmptyState>
      </PageSection>
    );
  }

  return (
    <>
      {!selectedProject ? (
        <PageSection hasBodyWrapper={false} isFilled>
          <EmptyState headingLevel="h2" titleText="Select a project" variant={EmptyStateVariant.lg}>
            <EmptyStateBody>
              Choose a project from the dropdown above to browse data assets.
            </EmptyStateBody>
          </EmptyState>
        </PageSection>
      ) : (
        <>
          {connectionsError ? (
            <PageSection hasBodyWrapper={false}>
              <Alert
                variant="warning"
                isInline
                title="Unable to load connections"
                data-testid="connections-error"
              >
                {connectionsError.message}
              </Alert>
            </PageSection>
          ) : null}
          {visibleConnectionWarnings.length > 0 ? (
            <PageSection hasBodyWrapper={false}>
              {visibleConnectionWarnings.map((warning) => (
                <Alert key={warning.code} variant="warning" isInline title={warning.message} />
              ))}
            </PageSection>
          ) : null}
          <RegistryAccessAlert access={access} />
          <RegistryTable
            assets={assets}
            loaded={assetsLoaded && collectionsLoaded}
            error={assetsError ?? collectionsError}
            labels={labels}
            connections={connections}
            connectionDisplayData={connectionDisplayData}
            connectionsLoaded={connectionsLoaded}
            connectionsError={connectionsError}
            project={selectedProject}
            collections={collectionNames}
            onManageCollections={(onReturnToEdit) => {
              setReturnToRegisterData(false);
              if (!collectionsError) {
                returnToEditRef.current = onReturnToEdit;
                setIsCollectionsModalOpen(true);
              } else {
                onReturnToEdit?.();
              }
            }}
            onManageLabels={(onReturnToEdit) => {
              returnToEditRef.current = onReturnToEdit;
              setReturnToRegisterData(false);
              setIsLabelsModalOpen(true);
            }}
            onRegisterData={() => {
              trackEvent({
                eventName: DATA_REGISTRY_EVENT_NAMES.registrationStarted,
                properties: { project: selectedProject },
              });
              setReturnToRegisterData(false);
              setIsRegisterModalOpen(true);
            }}
            onRetry={handleRetry}
            access={access}
            hasWriteAccess={hasDataRegistryWriteAccess(assetsError, collectionsError)}
          />
          <ManageCollectionsModal
            isOpen={isCollectionsModalOpen}
            onClose={handleCollectionsModalClose}
            project={selectedProject}
            access={access}
            onRefresh={handleRefresh}
          />
          <ManageLabelsModal
            isOpen={isLabelsModalOpen}
            onClose={handleLabelsModalClose}
            project={selectedProject}
            labels={labels}
            assets={assets}
            access={access}
            onRefresh={handleRefresh}
          />
          <RegisterDataModal
            key={selectedProject}
            isOpen={isRegisterModalOpen}
            onClose={() => setIsRegisterModalOpen(false)}
            project={selectedProject}
            collections={collectionNames}
            access={access}
            hasExistingDchConnectionReferences={hasExistingDchConnectionReferences}
            hasExistingRhaiConnectionReferences={hasExistingRhaiConnectionReferences}
            onCreated={handleRefresh}
            onManageCollections={() => {
              setIsRegisterModalOpen(false);
              setReturnToRegisterData(true);
              setIsCollectionsModalOpen(true);
            }}
            onManageLabels={() => {
              setIsRegisterModalOpen(false);
              setReturnToRegisterData(true);
              setIsLabelsModalOpen(true);
            }}
          />
        </>
      )}
    </>
  );
};

export default DataRegistryPage;
