import React from 'react';
import { Navigate } from 'react-router-dom';
import { ApplicationsPage } from '@odh-dashboard/ui-core';
import { TrackingOutcome } from '@odh-dashboard/analytics/types';
import { useTrackEvent } from '@odh-dashboard/analytics/react';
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
import { filterExternalModelsByKeyword, isMissingMaaSModelRef } from './utils';
import DeleteExternalModelModal from './DeleteExternalModelModal';

const AllExternalModelsPage: React.FC = () => {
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

  const { resolvedNamespace, noProjects, namespacesLoaded, namespacesLoadError, shouldRedirect } =
    useExternalModelsNamespace();
  if (shouldRedirect && resolvedNamespace) {
    return <Navigate to={deploymentsExternalPath(resolvedNamespace)} replace />;
  }

  return (
    <>
      {resolvedNamespace && (
        <MaaSExternalResourcesProjectSelector
          namespace={resolvedNamespace}
          pathFunction={deploymentsExternalPath}
        />
      )}
      <ApplicationsPage
        loaded={namespacesLoaded && (noProjects || externalModelsLoaded || !!externalModelsError)}
        loadError={namespacesLoadError || externalModelsError}
        errorMessage="Error loading external models"
        empty={noProjects}
        emptyStatePage={<NoProjectsPage />}
        noHeader
        noTitle
        removeChildrenTopPadding
        provideChildrenPadding
        data-testid="all-external-models-page"
      >
        {!noProjects && resolvedNamespace && externalModelsLoaded && !externalModelsError && (
          <>
            <MaaSPublishedExternalPostDeployAlert />
            <ExternalModelsTable
              externalModels={filteredExternalModels}
              onClearFilters={onClearFilters}
              setDeleteExternalModel={setDeleteExternalModel}
              toolbarContent={
                <ExternalModelsToolBar
                  namespace={resolvedNamespace}
                  hasMaaSModel={externalModels.some((model) => !isMissingMaaSModelRef(model))}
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
