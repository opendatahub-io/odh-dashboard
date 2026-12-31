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
  Flex,
  FlexItem,
  Alert,
} from '@patternfly/react-core';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { useNamespaceSelector, type UseNamespaceSelectorArgs } from 'mod-arch-core';
import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import {
  requiresWorkingProjectSelection,
  useWorkingProject,
  WorkingProjectStatusValue,
} from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import ProjectSelector from '@odh-dashboard/ui-core/components/projectSelector/ProjectSelector';
import EmptyStateErrorMessage from '@odh-dashboard/ui-core/components/EmptyStateErrorMessage';
import InvalidDataRegistryProject from '~/app/pages/InvalidDataRegistryProject';
import { useNamespaces } from '~/app/hooks/useNamespaces';
import NewProjectButton from '~/app/components/NewProjectButton';
import './DataRegistryPage.scss';
import { useCollections } from '~/app/hooks/useCollections';
import { useAssets } from '~/app/hooks/useAssets';
import { useConnections } from '~/app/hooks/useConnections';
import { useLabels } from '~/app/hooks/useLabels';
import { is503Error, is403Error, isConnectionError } from '~/app/api/dataRegistry';
import { hasDataRegistryWriteAccess, useDataRegistryAccess } from '~/app/utilities/access';
import RegistryAccessAlert from '~/app/components/RegistryAccessAlert';
import RegistryTable from '~/app/components/RegistryTable';
import ManageCollectionsModal from '~/app/components/ManageCollectionsModal';
import ManageLabelsModal from '~/app/components/ManageLabelsModal';
import RegisterDataModal from '~/app/components/RegisterDataModal';
import ServiceUnavailableError from '~/app/components/errors/ServiceUnavailableError';
import AccessDeniedError from '~/app/components/errors/AccessDeniedError';
import ConnectionError from '~/app/components/errors/ConnectionError';
import { shouldDisplayConnectionWarning } from '~/app/utilities/connectionUtils';
import noProjectsImage from '~/images/RHOAI-Registerdata-Noprojects-RGB.png';
import { useDataRegistryTrackEvent } from '~/app/hooks/useDataRegistryTrackEvent';
import { useGlobalProjectDiscovery } from '~/app/hooks/useGlobalProjectDiscovery';
import { DATA_REGISTRY_EVENT_NAMES } from '~/app/utilities/tracking';
import { browseUrl } from '~/app/utilities/routes';
import useIsDataRegistryAdmin from '~/app/hooks/useIsDataRegistryAdmin';

// TODO: Replace with isAvailableProject from @odh-dashboard/k8s-core when BFF returns filtered projects
const HIDDEN_NS_PREFIXES = ['openshift-', 'kube-'];
const HIDDEN_NS = ['openshift', 'default', 'system', 'redhat-ods-applications'];
const PERSISTENCE_OPTIONS = {
  storeLastNamespace: true,
} satisfies UseNamespaceSelectorArgs;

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
  const [searchParams, setSearchParams] = useSearchParams();
  const isAdmin = useIsDataRegistryAdmin();
  const [globalProjectDiscovery] = useGlobalProjectDiscovery();
  const globalSourceProject = globalProjectDiscovery?.projects[0]?.namespace;
  const isUnifiedProjectSelectorEnabled = useIsAreaAvailable(
    SupportedArea.UNIFIED_PROJECT_SELECTOR,
  ).status;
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

  const { preferredNamespace, updatePreferredNamespace } =
    useNamespaceSelector(PERSISTENCE_OPTIONS);
  const [namespaces, namespacesLoaded, namespacesError, namespacesRefresh] = useNamespaces();

  const projects = React.useMemo(
    () =>
      namespaces.filter(
        (ns) =>
          !HIDDEN_NS_PREFIXES.some((prefix) => ns.name.startsWith(prefix)) &&
          !HIDDEN_NS.includes(ns.name) &&
          (isAdmin || !globalSourceProject || ns.name !== globalSourceProject),
      ),
    [globalSourceProject, isAdmin, namespaces],
  );

  const projectNamespaces = React.useMemo(
    () =>
      projects.map((project) => ({
        ...project,
        displayName: project.displayName ?? project.name,
      })),
    [projects],
  );
  // UPS working projects are host-validated and authoritative when the unified selector is enabled;
  // the legacy Data Registry namespace list may be incomplete or unavailable in that mode.
  const availableProjects = isUnifiedProjectSelectorEnabled ? workingProjects : projectNamespaces;
  const projectsLoaded = isUnifiedProjectSelectorEnabled
    ? workingProjectStatus !== 'loading'
    : namespacesLoaded;
  const projectsError = isUnifiedProjectSelectorEnabled
    ? workingProjectStatus === WorkingProjectStatusValue.ProjectSourceError
    : Boolean(namespacesError);
  const validPreferredNamespace = projectNamespaces.find(
    (project) => project.name === preferredNamespace?.name,
  );
  const requestedNamespace = projectNamespaces.find((project) => project.name === requestedProject);
  let selectedProject = '';
  if (isUnifiedProjectSelectorEnabled) {
    selectedProject = activeProject?.name ?? '';
  } else if (requestedNamespace) {
    selectedProject = requestedNamespace.name;
  } else if (validPreferredNamespace) {
    selectedProject = validPreferredNamespace.name;
  } else if (projectNamespaces.length > 0) {
    selectedProject = projectNamespaces[0].name;
  }

  React.useEffect(() => {
    if (isUnifiedProjectSelectorEnabled || !selectedProject) {
      return;
    }

    const selectedNamespace = projectNamespaces.find((project) => project.name === selectedProject);
    if (selectedNamespace && selectedNamespace.name !== preferredNamespace?.name) {
      updatePreferredNamespace(selectedNamespace);
    }

    if (requestedProject !== selectedProject) {
      setSearchParams(
        (previous) => {
          const next = new URLSearchParams(previous);
          next.set('project', selectedProject);
          return next;
        },
        { replace: true },
      );
    }
  }, [
    isUnifiedProjectSelectorEnabled,
    preferredNamespace,
    projectNamespaces,
    requestedProject,
    selectedProject,
    setSearchParams,
    updatePreferredNamespace,
  ]);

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

  const handleProjectSelect = React.useCallback(
    (projectName: string) => {
      const namespace = projectNamespaces.find((project) => project.name === projectName);
      if (namespace && selectedProject && projectName !== selectedProject) {
        trackEvent({
          eventName: DATA_REGISTRY_EVENT_NAMES.projectSwitched,
          properties: { previousProject: selectedProject, selectedProject: projectName },
        });
      }
      returnToEditRef.current = undefined;
      if (namespace) {
        updatePreferredNamespace(namespace);
      }
      setSearchParams(
        (previous) => {
          const next = new URLSearchParams(previous);
          next.set('project', projectName);
          return next;
        },
        { replace: true },
      );
    },
    [projectNamespaces, selectedProject, setSearchParams, trackEvent, updatePreferredNamespace],
  );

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

  if (projectsError && isUnifiedProjectSelectorEnabled) {
    return (
      <PageSection hasBodyWrapper={false} isFilled>
        <EmptyStateErrorMessage
          title="Projects unavailable"
          bodyText="Your projects could not be loaded. Try again later."
        />
      </PageSection>
    );
  }

  if (projectsError && !isUnifiedProjectSelectorEnabled && namespacesError) {
    if (is503Error(namespacesError)) {
      return (
        <PageSection hasBodyWrapper={false} isFilled>
          <ServiceUnavailableError onRetry={namespacesRefresh} />
        </PageSection>
      );
    }
    if (is403Error(namespacesError)) {
      return (
        <PageSection hasBodyWrapper={false} isFilled>
          <AccessDeniedError />
        </PageSection>
      );
    }
    if (isConnectionError(namespacesError)) {
      return (
        <PageSection hasBodyWrapper={false} isFilled>
          <ConnectionError onRetry={namespacesRefresh} />
        </PageSection>
      );
    }
    return (
      <PageSection hasBodyWrapper={false} isFilled>
        <EmptyState
          headingLevel="h2"
          titleText="Error loading projects"
          variant={EmptyStateVariant.lg}
        >
          <EmptyStateBody>{namespacesError.message}</EmptyStateBody>
        </EmptyState>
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

  if (availableProjects.length === 0) {
    return <NoProjectsPage onProjectCreated={handleProjectCreated} />;
  }

  const canValidateRequestedProject =
    workingProjectStatus === WorkingProjectStatusValue.Listed ||
    workingProjectStatus === WorkingProjectStatusValue.RouteInvalid;
  const isInvalidRequestedProject =
    isUnifiedProjectSelectorEnabled &&
    canValidateRequestedProject &&
    requestedProject &&
    !availableProjects.some(({ name }) => name === requestedProject);

  if (isInvalidRequestedProject) {
    return (
      <PageSection hasBodyWrapper={false} isFilled>
        <InvalidDataRegistryProject projectName={requestedProject} />
      </PageSection>
    );
  }

  const requiresProjectSelection =
    isUnifiedProjectSelectorEnabled && requiresWorkingProjectSelection(workingProjectStatus);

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
      {!isUnifiedProjectSelectorEnabled ? (
        <PageSection hasBodyWrapper={false}>
          <Flex
            alignItems={{ default: 'alignItemsCenter' }}
            spaceItems={{ default: 'spaceItemsMd' }}
          >
            <FlexItem>
              <ProjectSelector
                namespace={selectedProject}
                onSelection={handleProjectSelect}
                namespacesOverride={projectNamespaces}
                isLoading={!namespacesLoaded}
                showTitle
              />
            </FlexItem>
          </Flex>
        </PageSection>
      ) : null}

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
