import React from 'react';
import { Link, Navigate } from 'react-router-dom';
import { ApplicationsPage, EmptyStateErrorMessage, InvalidProject } from '@odh-dashboard/ui-core';
import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import {
  requiresWorkingProjectSelection,
  useWorkingProject,
  WorkingProjectStatusValue,
} from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import { TrackingOutcome } from '@odh-dashboard/analytics/types';
import { useTrackEvent } from '@odh-dashboard/analytics/react';
import { Breadcrumb, BreadcrumbItem, Stack, StackItem } from '@patternfly/react-core';
import { useExternalModelsContext } from '~/app/context/ExternalModelsContext';
import { useExternalModelsNamespace } from '~/app/hooks/useExternalModelsNamespace';
import NoProjectsPage from '~/app/pages/external-models/NoProjectsPage';
import { deploymentsExternalPath } from '~/app/pages/external-models/const';
import { ExternalProvider } from '~/app/types/external-models';
import MaaSExternalResourcesProjectSelector from '~/app/pages/external-models/MaaSExternalResourcesProjectSelector';
import {
  ExternalProviderDeletedProperties,
  ExternalProviderDeletedSource,
  MaaSEvents,
  convertStringToExternalModelProviderType,
  ExternalProvidersAddClickedProperties,
  ExternalProvidersAddSource,
} from '~/app/types/event-tracking';
import {
  externalProvidersManagementPath,
  ExternalProvidersFilterDataType,
  ExternalProvidersFilterOptions,
  ExternalProvidersMultiSelectFilterKey,
  initialExternalProvidersFilterData,
} from './const';
import EmptyExternalProvidersPage from './EmptyExternalProvidersPage';
import DeleteExternalProviderModal from './DeleteExternalProviderModal';
import CreateExternalProviderModal from './createProvider/CreateExternalProviderModal';
import EditExternalProviderModal from './editProvider/EditExternalProviderModal';
import { ExternalProvidersTable } from './ExternalProvidersTable';
import ExternalProvidersToolBar from './ExternalProvidersToolbar';
import { filterExternalProviders, hasActiveExternalProvidersFilters } from './utils';

const AllExternalProvidersPage: React.FC = () => {
  const isUnifiedProjectSelectorEnabled = useIsAreaAvailable(
    SupportedArea.UNIFIED_PROJECT_SELECTOR,
  ).status;
  const trackEvent = useTrackEvent();
  const {
    externalProviders,
    externalProvidersLoaded,
    externalProvidersError,
    refreshExternalProviders,
  } = useExternalModelsContext();

  const [deleteExternalProvider, setDeleteExternalProvider] = React.useState<
    ExternalProvider | undefined
  >(undefined);
  const [editExternalProvider, setEditExternalProvider] = React.useState<
    ExternalProvider | undefined
  >(undefined);
  const [isCreateModalOpen, setIsCreateModalOpen] = React.useState(false);

  const [filterData, setFilterData] = React.useState<ExternalProvidersFilterDataType>(
    initialExternalProvidersFilterData,
  );

  const onNameChange = React.useCallback(
    (value: string) =>
      setFilterData((prev) => ({ ...prev, [ExternalProvidersFilterOptions.name]: value })),
    [],
  );

  const onMultiSelectToggle = React.useCallback(
    (key: ExternalProvidersMultiSelectFilterKey, value: string) =>
      setFilterData((prev) => ({
        ...prev,
        [key]: prev[key].includes(value)
          ? prev[key].filter((item) => item !== value)
          : [...prev[key], value],
      })),
    [],
  );

  const onMultiSelectClear = React.useCallback(
    (key: ExternalProvidersMultiSelectFilterKey, value: string) =>
      setFilterData((prev) => ({
        ...prev,
        [key]: prev[key].filter((item) => item !== value),
      })),
    [],
  );

  const onClearFilters = React.useCallback(
    () => setFilterData(initialExternalProvidersFilterData),
    [],
  );

  const filteredExternalProviders = React.useMemo(
    () => filterExternalProviders(externalProviders, filterData),
    [externalProviders, filterData],
  );

  const hasActiveFilters = React.useMemo(
    () => hasActiveExternalProvidersFilters(filterData),
    [filterData],
  );

  const {
    resolvedNamespace,
    urlNamespace,
    noProjects,
    noProjectSelected,
    namespacesLoaded,
    namespacesLoadError,
    shouldRedirect,
    isRouteInvalid,
  } = useExternalModelsNamespace();
  const { status: workingProjectStatus } = useWorkingProject();
  const hasTerminalProjectState = isRouteInvalid || noProjects || noProjectSelected;
  const hasProjectSelectionState =
    isUnifiedProjectSelectorEnabled &&
    requiresWorkingProjectSelection(workingProjectStatus) &&
    workingProjectStatus !== WorkingProjectStatusValue.Loading;
  if (shouldRedirect && resolvedNamespace) {
    return <Navigate to={externalProvidersManagementPath(resolvedNamespace)} replace />;
  }

  const pageDescription = (
    <>
      <p>
        View and manage external model providers for the selected project. Providers store
        connection details for external model services. External models reference providers to route
        requests.
      </p>
    </>
  );

  const breadcrumb = (
    <Breadcrumb>
      <BreadcrumbItem>
        <Link
          to={deploymentsExternalPath(resolvedNamespace || '')}
          data-testid="breadcrumb-external-models-link"
        >
          External models
        </Link>
      </BreadcrumbItem>
      <BreadcrumbItem isActive>External providers</BreadcrumbItem>
    </Breadcrumb>
  );

  return (
    <>
      <ApplicationsPage
        title="External providers"
        description={pageDescription}
        loaded={
          hasTerminalProjectState ||
          hasProjectSelectionState ||
          (namespacesLoaded && (externalProvidersLoaded || !!externalProvidersError))
        }
        loadError={namespacesLoadError || externalProvidersError}
        errorMessage="Error loading external providers"
        empty={noProjects || noProjectSelected || isRouteInvalid}
        emptyStatePage={
          isRouteInvalid ? (
            <InvalidProject
              namespace={urlNamespace}
              getRedirectPath={externalProvidersManagementPath}
              syncWorkingProject
            />
          ) : noProjectSelected ? (
            <EmptyStateErrorMessage
              title="Select a project to begin"
              bodyText="Choose a project from the project selector to continue."
            />
          ) : (
            <NoProjectsPage />
          )
        }
        breadcrumb={breadcrumb}
        provideChildrenPadding
        removeChildrenTopPadding
      >
        <Stack hasGutter data-testid="all-external-providers-page">
          <StackItem>
            {!isUnifiedProjectSelectorEnabled && (
              <MaaSExternalResourcesProjectSelector
                namespace={resolvedNamespace || ''}
                pathFunction={externalProvidersManagementPath}
              />
            )}
          </StackItem>
          <StackItem>
            {!noProjects &&
              !noProjectSelected &&
              !isRouteInvalid &&
              resolvedNamespace &&
              externalProvidersLoaded &&
              !externalProvidersError &&
              (externalProviders.length === 0 && !hasActiveFilters ? (
                <EmptyExternalProvidersPage
                  onCreateExternalProvider={() => {
                    setIsCreateModalOpen(true);
                    trackEvent(MaaSEvents.EXTERNAL_PROVIDERS_ADD_CLICKED, {
                      source: ExternalProvidersAddSource.EMPTY_STATE,
                    } satisfies ExternalProvidersAddClickedProperties);
                  }}
                />
              ) : (
                <ExternalProvidersTable
                  externalProviders={filteredExternalProviders}
                  onClearFilters={onClearFilters}
                  toolbarContent={
                    <ExternalProvidersToolBar
                      filterData={filterData}
                      onNameChange={onNameChange}
                      onMultiSelectToggle={onMultiSelectToggle}
                      onMultiSelectClear={onMultiSelectClear}
                      onAddExternalProvider={() => {
                        setIsCreateModalOpen(true);
                        trackEvent(MaaSEvents.EXTERNAL_PROVIDERS_ADD_CLICKED, {
                          source: ExternalProvidersAddSource.TOOLBAR,
                        } satisfies ExternalProvidersAddClickedProperties);
                      }}
                    />
                  }
                  emptyTableView={hasActiveFilters ? undefined : <></>}
                  setEditExternalProvider={setEditExternalProvider}
                  setDeleteExternalProvider={setDeleteExternalProvider}
                />
              ))}
          </StackItem>
        </Stack>
        {deleteExternalProvider && (
          <DeleteExternalProviderModal
            externalProvider={deleteExternalProvider}
            onClose={(deleted) => {
              setDeleteExternalProvider(undefined);
              if (deleted) {
                refreshExternalProviders();
                trackEvent(MaaSEvents.EXTERNAL_PROVIDER_DELETED, {
                  outcome: TrackingOutcome.submit,
                  success: true,
                  source: ExternalProviderDeletedSource.PROVIDERS_TABLE,
                  providerType: convertStringToExternalModelProviderType(
                    deleteExternalProvider.provider,
                  ),
                  authMechanism: deleteExternalProvider.authMechanism,
                } satisfies ExternalProviderDeletedProperties);
              } else {
                trackEvent(MaaSEvents.EXTERNAL_PROVIDER_DELETED, {
                  outcome: TrackingOutcome.cancel,
                  success: false,
                  source: ExternalProviderDeletedSource.PROVIDERS_TABLE,
                  providerType: convertStringToExternalModelProviderType(
                    deleteExternalProvider.provider,
                  ),
                  authMechanism: deleteExternalProvider.authMechanism,
                } satisfies ExternalProviderDeletedProperties);
              }
            }}
          />
        )}
        {editExternalProvider && (
          <EditExternalProviderModal
            externalProvider={editExternalProvider}
            onClose={(updated) => {
              setEditExternalProvider(undefined);
              if (updated) {
                refreshExternalProviders();
              }
            }}
          />
        )}
        {isCreateModalOpen && resolvedNamespace && (
          <CreateExternalProviderModal
            namespace={resolvedNamespace}
            onClose={(created) => {
              setIsCreateModalOpen(false);
              if (created) {
                refreshExternalProviders();
              }
            }}
          />
        )}
      </ApplicationsPage>
    </>
  );
};

export default AllExternalProvidersPage;
