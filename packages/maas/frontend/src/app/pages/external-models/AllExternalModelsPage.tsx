import React from 'react';
import { Navigate } from 'react-router-dom';
import { ApplicationsPage, InvalidProject } from '@odh-dashboard/ui-core';
import { EmptyState, EmptyStateBody } from '@patternfly/react-core';
import { TrackingOutcome } from '@odh-dashboard/analytics/types';
import { useTrackEvent } from '@odh-dashboard/analytics/react';
import {
  useWorkingProject,
  WorkingProjectStatusValue,
} from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import { ExternalModel } from '~/app/types/external-models';
import { useExternalModelsContext } from '~/app/context/ExternalModelsContext';
import { useExternalModelsNamespace } from '~/app/hooks/useExternalModelsNamespace';
import { ExternalModelDeletedProperties, MaaSEvents } from '~/app/types/event-tracking';
import { convertStringToPhaseStatus } from '~/app/utilities/phaseLabelUtils';
import { MaaSPublishedExternalPostDeployAlert } from '~/odh/modelServingExtensions/MaaSPublishedPostDeployAlert';
import EmptyExternalModelsPage from './EmptyExternalModelsPage';
import NoProjectsPage from './NoProjectsPage';
import {
  ExternalModelsFilterDataType,
  ExternalModelsFilterOptions,
  initialExternalModelsFilterData,
  deploymentsExternalPath,
} from './const';
import { ExternalModelsTable } from './ExternalModelsTable';
import ExternalModelsToolBar from './ExternalModelsToolBar';
import MaaSExternalResourcesProjectSelector from './MaaSExternalResourcesProjectSelector';
import { filterExternalModelsByKeyword } from './utils';
import DeleteExternalModelModal from './DeleteExternalModelModal';

type AllExternalModelsPageProps = {
  isUnifiedProjectSelectorEnabled?: boolean;
};

const AllExternalModelsPage: React.FC<AllExternalModelsPageProps> = ({
  isUnifiedProjectSelectorEnabled = false,
}) => {
  const trackEvent = useTrackEvent();
  const [filterData, setFilterData] = React.useState<ExternalModelsFilterDataType>(
    initialExternalModelsFilterData,
  );

  const onFilterUpdate = React.useCallback(
    (key: string, value?: string | { label: string; value: string }) =>
      setFilterData((prev) => ({ ...prev, [key]: value })),
    [],
  );

  const onClearFilters = React.useCallback(
    () => setFilterData(initialExternalModelsFilterData),
    [],
  );

  const { externalModels, externalModelsLoaded, externalModelsError, refreshExternalModels } =
    useExternalModelsContext();

  const [deleteExternalModel, setDeleteExternalModel] = React.useState<ExternalModel | undefined>(
    undefined,
  );

  const filteredExternalModels = React.useMemo(
    () =>
      filterExternalModelsByKeyword(
        externalModels,
        filterData[ExternalModelsFilterOptions.keyword],
      ),
    [externalModels, filterData],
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
  } = useExternalModelsNamespace(isUnifiedProjectSelectorEnabled);
  const { status: workingProjectStatus } = useWorkingProject();
  const isWorkingProjectProviderAvailable =
    workingProjectStatus !== WorkingProjectStatusValue.ProviderAbsent;
  if (shouldRedirect && resolvedNamespace) {
    return <Navigate to={deploymentsExternalPath(resolvedNamespace)} replace />;
  }

  const invalidProjectState = isRouteInvalid ? (
    <InvalidProject
      namespace={urlNamespace}
      getRedirectPath={deploymentsExternalPath}
      syncWorkingProject
    />
  ) : undefined;
  const noProjectSelectedState = noProjectSelected ? (
    <EmptyState headingLevel="h2" titleText="Select a project">
      <EmptyStateBody>
        Choose a project from the project selector to view external models.
      </EmptyStateBody>
    </EmptyState>
  ) : undefined;
  const hasTerminalNamespaceState = noProjects || noProjectSelected || isRouteInvalid;
  const hasFinishedExternalModelsRequest = externalModelsLoaded || !!externalModelsError;
  const pageLoaded =
    namespacesLoaded && (hasTerminalNamespaceState || hasFinishedExternalModelsRequest);

  return (
    <>
      {resolvedNamespace && !isWorkingProjectProviderAvailable && (
        <MaaSExternalResourcesProjectSelector
          namespace={resolvedNamespace}
          pathFunction={deploymentsExternalPath}
        />
      )}
      <ApplicationsPage
        loaded={pageLoaded}
        loadError={namespacesLoadError || externalModelsError}
        errorMessage="Error loading external models"
        empty={noProjects || noProjectSelected || isRouteInvalid}
        emptyStatePage={invalidProjectState || noProjectSelectedState || <NoProjectsPage />}
        noHeader
        noTitle
        removeChildrenTopPadding
        provideChildrenPadding
        data-testid="all-external-models-page"
      >
        {!noProjects &&
          !noProjectSelected &&
          !isRouteInvalid &&
          resolvedNamespace &&
          externalModelsLoaded &&
          !externalModelsError && (
            <>
              <MaaSPublishedExternalPostDeployAlert />
              <ExternalModelsTable
                externalModels={filteredExternalModels}
                onClearFilters={onClearFilters}
                setDeleteExternalModel={setDeleteExternalModel}
                toolbarContent={
                  <ExternalModelsToolBar
                    namespace={resolvedNamespace}
                    filterData={filterData}
                    onFilterUpdate={onFilterUpdate}
                  />
                }
                emptyTableView={
                  filterData[ExternalModelsFilterOptions.keyword] ? undefined : (
                    <EmptyExternalModelsPage namespace={resolvedNamespace} />
                  )
                }
              />
            </>
          )}
        {deleteExternalModel && (
          <DeleteExternalModelModal
            externalModel={deleteExternalModel}
            onClose={(deleted) => {
              if (deleted) {
                refreshExternalModels();
                trackEvent(MaaSEvents.EXTERNAL_MODEL_DELETED, {
                  outcome: TrackingOutcome.submit,
                  success: true,
                  modelStatus: convertStringToPhaseStatus(deleteExternalModel.phase),
                  providerCount: deleteExternalModel.providerRefs.length,
                } satisfies ExternalModelDeletedProperties);
              } else {
                trackEvent(MaaSEvents.EXTERNAL_MODEL_DELETED, {
                  outcome: TrackingOutcome.cancel,
                  success: false,
                  modelStatus: convertStringToPhaseStatus(deleteExternalModel.phase),
                  providerCount: deleteExternalModel.providerRefs.length,
                } satisfies ExternalModelDeletedProperties);
              }
              setDeleteExternalModel(undefined);
            }}
          />
        )}
      </ApplicationsPage>
    </>
  );
};

export default AllExternalModelsPage;
