import * as React from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  Alert,
  AlertActionCloseButton,
  Breadcrumb,
  BreadcrumbItem,
  Button,
  Content,
  Flex,
  FlexItem,
  Form,
  FormSection,
  PageSection,
  Stack,
  StackItem,
  Truncate,
} from '@patternfly/react-core';
import type { HardwareProfileKind } from '@odh-dashboard/k8s-core';
import { useIsAreaAvailable, SupportedArea } from '@odh-dashboard/plugin-core/areas';
import { useWorkingProjectRouteSync } from '@odh-dashboard/plugin-core/routing';
import {
  getDisplayNameFromK8sResource,
  LimitNameResourceType,
  getPvcAccessMode,
} from '@odh-dashboard/k8s-core';
import K8sNameDescriptionField, {
  useK8sNameDescriptionFieldData,
} from '@odh-dashboard/ui-core/components/K8sNameDescriptionField';
import { ApplicationsPage } from '@odh-dashboard/ui-core';
import { useWorkingProject } from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import { ImageStreamAndVersion } from '#~/types';
import ExtendedButton from '#~/components/ExtendedButton';
import GenericSidebar from '#~/components/GenericSidebar';
import ProjectChangeGuard from '#~/components/ProjectChangeGuard';
import { ProjectDetailsContext } from '#~/pages/projects/ProjectDetailsContext';
import { NotebookKind } from '#~/k8sTypes';
import useNotebookImageData from '#~/pages/projects/screens/detail/notebooks/useNotebookImageData';
import NotebookRestartAlert from '#~/pages/projects/components/NotebookRestartAlert';
import useWillNotebooksRestart from '#~/pages/projects/notebook/useWillNotebooksRestart';
import CanEnableElyraPipelinesCheck from '#~/concepts/pipelines/elyra/CanEnableElyraPipelinesCheck';
import {
  NotebookImageAvailability,
  NotebookImageStatus,
} from '#~/pages/projects/screens/detail/notebooks/const';
import useProjectPvcs from '#~/pages/projects/screens/detail/storage/useProjectPvcs';
import { Connection } from '#~/concepts/connectionTypes/types';
import { StorageData, StorageType } from '#~/pages/projects/types';
import useNotebookPVCItems from '#~/pages/projects/pvc/useNotebookPVCItems';
import { getNotebookPVCMountPathMap } from '#~/pages/projects/notebook/utils';
import { getNotebookPVCNames } from '#~/pages/projects/pvc/utils';
import HardwareProfileFormSection from '#~/concepts/hardwareProfiles/HardwareProfileFormSection';
import {
  useProfileIdentifiers,
  doesImageStreamSupportHardwareProfile,
} from '#~/concepts/hardwareProfiles/utils';
import { UseAssignHardwareProfileResult } from '#~/concepts/hardwareProfiles/useAssignHardwareProfile';
import { useDashboardNamespace } from '#~/redux/selectors';
import { useNotebookHardwareProfile } from '#~/concepts/notebooks/utils';
import { LOCAL_QUEUE_MISSING_BODY, WORKBENCH_VISIBILITY } from '#~/concepts/hardwareProfiles/const';
import { SpawnerPageSectionID } from './types';
import {
  K8_NOTEBOOK_RESOURCE_NAME_VALIDATOR,
  ScrollableSelectorID,
  SpawnerPageSectionTitles,
} from './const';
import SpawnerFooter from './SpawnerFooter';
import ImageSelectorField from './imageSelector/ImageSelectorField';
import EnvironmentVariables from './environmentVariables/EnvironmentVariables';
import { useExistingSecrets } from './environmentVariables/useExistingSecrets';
import { useNotebookEnvVariables } from './environmentVariables/useNotebookEnvVariables';
import { useDefaultStorageClass } from './storage/useDefaultStorageClass';
import { ConnectionsFormSection } from './connections/ConnectionsFormSection';
import { getConnectionsFromNotebook } from './connections/utils';
import AlertWarningText from './environmentVariables/AlertWarningText';
import { ClusterStorageTable } from './storage/ClusterStorageTable';
import useDefaultPvcSize from './storage/useDefaultPvcSize';
import { defaultClusterStorage } from './storage/constants';
import { ClusterStorageEmptyState } from './storage/ClusterStorageEmptyState';
import AttachExistingStorageModal from './storage/AttachExistingStorageModal';
import WorkbenchStorageModal from './storage/WorkbenchStorageModal';
import { FeatureStoreFormSection } from './featureStore/FeatureStoreFormSection';
import type { SelectedFeatureStoreConfig } from './featureStore/useWorkbenchFeatureStores';
import { useWorkbenchFeatureStores } from './featureStore/useWorkbenchFeatureStores';
import { getFeatureStoresFromNotebook } from './featureStore/utils';
import { isCreateWorkbenchFormDirty } from './spawnerUtils';

const getWorkbenchProjectLocation = (projectName: string, isEditing: boolean): string =>
  isEditing ? `/projects/${projectName}?section=workbenches` : `/projects/${projectName}/spawner`;

type SpawnerPageProps = {
  existingNotebook?: NotebookKind;
};

const appendMenuToDocumentBody = () => document.body;

const SpawnerPageContent: React.FC<SpawnerPageProps> = ({ existingNotebook }) => {
  const {
    currentProject,
    connections: {
      data: projectConnections,
      refresh: refreshProjectConnections,
      loaded: projectConnectionsLoaded,
      error: projectConnectionsLoadError,
    },
    notebooks: { data: notebooks },
    localQueues: { data: localQueues, loaded: localQueuesLoaded },
  } = React.useContext(ProjectDetailsContext);
  const displayName = getDisplayNameFromK8sResource(currentProject);
  const { namespace } = useParams<{ namespace: string }>();
  const { activeProject, projects, selectProject, registerProjectRouteSync } = useWorkingProject();
  const isEditing = Boolean(existingNotebook);
  const unifiedProjectSelectorEnabled = useIsAreaAvailable(
    SupportedArea.UNIFIED_PROJECT_SELECTOR,
  ).status;

  useWorkingProjectRouteSync({
    activeProjectName: activeProject?.name,
    routeProjectName: namespace,
    projects,
    selectProject,
    enabled: unifiedProjectSelectorEnabled,
    getProjectLocation: (projectName) => {
      const location = getWorkbenchProjectLocation(projectName, isEditing);
      const [pathname, search = ''] = location.split('?');
      return { pathname, search: search ? `?${search}` : '', hash: '' };
    },
    registerProjectRouteSync,
  });

  const k8sNameDescriptionData = useK8sNameDescriptionFieldData({
    initialData: existingNotebook,
    limitNameResourceType: LimitNameResourceType.WORKBENCH,
    safePrefix: 'wb-',
    regexp: K8_NOTEBOOK_RESOURCE_NAME_VALIDATOR,
    namespace: currentProject.metadata.name,
  });
  const [isAttachStorageModalOpen, setIsAttachStorageModalOpen] = React.useState(false);
  const [isCreateStorageModalOpen, setIsCreateStorageModalOpen] = React.useState(false);
  const [selectedImage, setSelectedImage] = React.useState<ImageStreamAndVersion>({
    imageStream: undefined,
    imageVersion: undefined,
  });
  const [defaultStorageClass, defaultStorageClassLoaded] = useDefaultStorageClass();

  const {
    data: storages,
    loaded: storagesLoaded,
    error: storagesLoadError,
  } = useProjectPvcs(currentProject.metadata.name);

  const defaultStorageClassName = defaultStorageClass?.metadata.name;
  const defaultNotebookSize = useDefaultPvcSize();

  const [existingPvcs] = useNotebookPVCItems(existingNotebook);
  const [storageData, setStorageData] = React.useState<StorageData[]>(
    existingNotebook
      ? existingPvcs.map((existingPvc) => ({
          storageType: StorageType.EXISTING_PVC,
          existingPvc,
          name:
            existingPvc.metadata.annotations?.['openshift.io/display-name'] ||
            existingPvc.metadata.name,
          description: existingPvc.metadata.annotations?.['openshift.io/description'],
          size: existingPvc.spec.resources.requests.storage,
          storageClassName: existingPvc.spec.storageClassName,
          mountPath: getNotebookPVCMountPathMap(existingNotebook)[existingPvc.metadata.name],
          accessMode: getPvcAccessMode(existingPvc),
        }))
      : [
          {
            storageType: StorageType.NEW_PVC,
            name: k8sNameDescriptionData.data.name || defaultClusterStorage.name,
            description: defaultClusterStorage.description,
            size: defaultNotebookSize,
            storageClassName: defaultStorageClassName,
            mountPath: defaultClusterStorage.mountPath,
            accessMode: defaultClusterStorage.accessMode,
          },
        ],
  );

  // Sync the default storage class into the first storage entry when it loads.
  // useDefaultStorageClass is async, so the initial useState value may be stale.
  React.useEffect(() => {
    if (!existingNotebook && defaultStorageClassName) {
      setStorageData((prev) =>
        prev.map((entry, index) =>
          index === 0 && entry.storageType === StorageType.NEW_PVC && !entry.storageClassName
            ? { ...entry, storageClassName: defaultStorageClassName }
            : entry,
        ),
      );
    }
  }, [existingNotebook, defaultStorageClassName]);

  const existingMountPaths = storageData.reduce(
    (acc: string[], storageDataEntry) =>
      storageDataEntry.mountPath ? acc.concat(storageDataEntry.mountPath) : acc,
    [],
  );

  const existingStorageNames = React.useMemo(
    () => storageData.map((storageDataEntry) => storageDataEntry.name),
    [storageData],
  );

  const [notebookConnections, setNotebookConnections] = React.useState<Connection[]>(
    existingNotebook ? getConnectionsFromNotebook(existingNotebook, projectConnections) : [],
  );

  const {
    featureStores: availableFeatureStores = [],
    loaded: featureStoresLoaded,
    error: featureStoresError,
  } = useWorkbenchFeatureStores();
  const [selectedFeatureStores, setSelectedFeatureStores] = React.useState<
    SelectedFeatureStoreConfig[]
  >([]);
  const isCreateFormDirty =
    !isEditing &&
    isCreateWorkbenchFormDirty({
      name: k8sNameDescriptionData.data.name,
      storageCount: storageData.length,
      connectionCount: notebookConnections.length,
      featureStoreCount: selectedFeatureStores.length,
    });
  const hasUserInteractedRef = React.useRef<boolean>(false);
  const notebookIdRef = React.useRef<string | undefined>();

  const featureStoreStatus = useIsAreaAvailable(SupportedArea.FEATURE_STORE);
  const isFeastOperatorAvailable = featureStoreStatus.status;
  const featureStoreApiAvailable = featureStoresLoaded && !featureStoresError;
  const featureStoresLoading =
    isFeastOperatorAvailable && !featureStoresLoaded && !featureStoresError;

  React.useEffect(() => {
    const currentNotebookId = existingNotebook?.metadata.uid;
    const notebookChanged = notebookIdRef.current !== currentNotebookId;

    if (existingNotebook && featureStoresLoaded && !featureStoresError) {
      if (notebookChanged || !hasUserInteractedRef.current) {
        const featureStores = getFeatureStoresFromNotebook(
          existingNotebook,
          availableFeatureStores,
        );
        setSelectedFeatureStores(featureStores);
        notebookIdRef.current = currentNotebookId;
        if (notebookChanged) {
          hasUserInteractedRef.current = false;
        }
      }
    } else if (!existingNotebook) {
      setSelectedFeatureStores([]);
      notebookIdRef.current = undefined;
      hasUserInteractedRef.current = false;
    }
  }, [existingNotebook, availableFeatureStores, featureStoresLoaded, featureStoresError]);

  const [envVariables, setEnvVariables, envVariablesLoaded, deletedConfigMaps, deletedSecrets] =
    useNotebookEnvVariables(existingNotebook, [
      ...notebookConnections.map((connection) => connection.metadata.name),
    ]);

  const existingSecretsData = useExistingSecrets(currentProject.metadata.name);

  const notebooksUsingPVCsWithSizeChanges = React.useMemo(() => {
    const attachedPVCs = storageData.filter((storage) => storage.existingPvc !== undefined);

    return attachedPVCs.flatMap((storage) =>
      notebooks
        .filter(
          ({ notebook }) =>
            getNotebookPVCNames(notebook).includes(storage.existingPvc?.metadata.name || '') &&
            storage.existingPvc?.spec.resources.requests.storage !== storage.size,
        )
        .map(({ notebook }) => notebook.metadata.name),
    );
  }, [storageData, notebooks]);

  const restartNotebooks = useWillNotebooksRestart([
    existingNotebook?.metadata.name || '',
    ...notebooksUsingPVCsWithSizeChanges,
  ]);

  const [data, loaded, loadError] = useNotebookImageData(existingNotebook);

  React.useEffect(() => {
    if (loaded) {
      if (
        data.imageStatus !== NotebookImageStatus.DELETED &&
        data.imageAvailability === NotebookImageAvailability.ENABLED
      ) {
        const { imageStream, imageVersion } = data;
        setSelectedImage({ imageStream, imageVersion });
      }
    }
  }, [data, loaded, loadError]);

  const editNotebookDisplayName = existingNotebook
    ? getDisplayNameFromK8sResource(existingNotebook)
    : '';

  const isMlflowAvailable = useIsAreaAvailable(SupportedArea.MLFLOW).status;

  const sectionIDs = React.useMemo(
    () =>
      Object.values(SpawnerPageSectionID).filter(
        (sectionId) => isFeastOperatorAvailable || sectionId !== SpawnerPageSectionID.FEATURE_STORE,
      ),
    [isFeastOperatorAvailable],
  );

  const hardwareProfileOptions: UseAssignHardwareProfileResult<NotebookKind> =
    useNotebookHardwareProfile(existingNotebook, {
      allowDRAProfiles: true,
      project: currentProject.metadata.name,
    });
  const { podSpecOptionsState } = hardwareProfileOptions;
  const {
    hardwareProfile: { formData: hardwareProfileFormData },
  } = podSpecOptionsState;

  const profileIdentifiers = useProfileIdentifiers(hardwareProfileFormData.selectedProfile);

  const [isLocalQueueWarningDismissed, setIsLocalQueueWarningDismissed] = React.useState(false);

  const selectedLocalQueueName =
    hardwareProfileFormData.selectedProfile?.spec.scheduling?.kueue?.localQueueName;

  React.useEffect(() => {
    setIsLocalQueueWarningDismissed(false);
  }, [
    hardwareProfileFormData.selectedProfile?.metadata.name,
    hardwareProfileFormData.selectedProfile?.metadata.namespace,
  ]);

  const isLocalQueueMissing = React.useMemo(() => {
    if (!selectedLocalQueueName || !localQueuesLoaded) {
      return false;
    }
    return !localQueues.some((lq) => lq.metadata?.name === selectedLocalQueueName);
  }, [selectedLocalQueueName, localQueues, localQueuesLoaded]);

  const isHardwareProfileSupported = React.useCallback(
    (profile: HardwareProfileKind) => {
      if (!selectedImage.imageStream) {
        return false;
      }

      return doesImageStreamSupportHardwareProfile(profile, selectedImage.imageStream);
    },
    [selectedImage.imageStream],
  );

  const { dashboardNamespace } = useDashboardNamespace();

  return (
    <ApplicationsPage
      title={existingNotebook ? `Edit ${editNotebookDisplayName}` : 'Create workbench'}
      breadcrumb={
        <Breadcrumb>
          <BreadcrumbItem render={() => <Link to="/projects">Projects</Link>} />
          <BreadcrumbItem
            style={{ maxWidth: 300 }}
            render={() => (
              <Link to={`/projects/${currentProject.metadata.name}`}>
                <Truncate content={displayName} style={{ textDecoration: 'underline' }} />
              </Link>
            )}
          />
          {existingNotebook && <BreadcrumbItem>{editNotebookDisplayName}</BreadcrumbItem>}
          <BreadcrumbItem>{existingNotebook ? 'Edit' : 'Create'} workbench</BreadcrumbItem>
        </Breadcrumb>
      }
      description={
        existingNotebook
          ? 'Modify properties for your workbench.'
          : 'Configure properties for your workbench.'
      }
      loaded
      empty={false}
      scrollableContentId={ScrollableSelectorID}
      scrollableContentAriaLabel="Workbench configuration"
      footer={
        <Stack hasGutter>
          {isLocalQueueMissing && !isLocalQueueWarningDismissed && (
            <StackItem>
              <Alert
                data-testid="local-queue-missing-warning"
                variant="warning"
                isInline
                title="Invalid hardware profile"
                actionClose={
                  <AlertActionCloseButton
                    data-testid="local-queue-missing-warning-close"
                    onClose={() => setIsLocalQueueWarningDismissed(true)}
                  />
                }
              >
                <Content component="p">{LOCAL_QUEUE_MISSING_BODY}</Content>
              </Alert>
            </StackItem>
          )}
          {restartNotebooks.length !== 0 && (
            <StackItem>
              <NotebookRestartAlert notebooks={restartNotebooks} isCurrent={!!existingNotebook} />
            </StackItem>
          )}
          <StackItem>
            <CanEnableElyraPipelinesCheck namespace={currentProject.metadata.name}>
              {(canEnablePipelines) => (
                <SpawnerFooter
                  startNotebookData={{
                    notebookData: k8sNameDescriptionData.data,
                    projectName: currentProject.metadata.name,
                    image: selectedImage,
                    volumes: [],
                    volumeMounts: [],
                    dashboardNamespace,
                    hardwareProfileOptions,
                    mlflowEnabled: isMlflowAvailable,
                  }}
                  storageData={storageData}
                  envVariables={envVariables}
                  connections={notebookConnections}
                  canEnablePipelines={canEnablePipelines}
                  selectedFeatureStores={selectedFeatureStores}
                  featureStoreApiAvailable={featureStoreApiAvailable}
                  featureStoresLoading={featureStoresLoading}
                  existingNotebook={existingNotebook}
                  existingSecretsData={existingSecretsData}
                  defaultStorageClassLoaded={defaultStorageClassLoaded}
                />
              )}
            </CanEnableElyraPipelinesCheck>
          </StackItem>
        </Stack>
      }
    >
      {unifiedProjectSelectorEnabled && (
        <ProjectChangeGuard
          enabled={isEditing || isCreateFormDirty}
          description="Switching projects will discard your workbench changes."
          reopenSelectorOnCancel={false}
          getRedirectPath={(project) => getWorkbenchProjectLocation(project.name, isEditing)}
        />
      )}
      <PageSection hasBodyWrapper={false} isFilled aria-label="spawner-page-spawner-section">
        <GenericSidebar
          sections={sectionIDs}
          titles={SpawnerPageSectionTitles}
          scrollableSelector={`#${ScrollableSelectorID}`}
        >
          <Form style={{ maxWidth: 750 }}>
            <FormSection
              id={SpawnerPageSectionID.NAME_DESCRIPTION}
              aria-label={SpawnerPageSectionTitles[SpawnerPageSectionID.NAME_DESCRIPTION]}
            >
              <K8sNameDescriptionField
                dataTestId="workbench"
                {...k8sNameDescriptionData}
                autoFocusName
                maxLength={250}
                maxLengthDesc={5500}
              />
            </FormSection>
            <FormSection
              title={SpawnerPageSectionTitles[SpawnerPageSectionID.WORKBENCH_IMAGE]}
              id={SpawnerPageSectionID.WORKBENCH_IMAGE}
              aria-label={SpawnerPageSectionTitles[SpawnerPageSectionID.WORKBENCH_IMAGE]}
            >
              <ImageSelectorField
                currentProject={currentProject.metadata.name}
                selectedImage={selectedImage}
                setSelectedImage={setSelectedImage}
                compatibleIdentifiers={profileIdentifiers}
                menuAppendTo={appendMenuToDocumentBody}
              />
            </FormSection>
            <FormSection
              title={SpawnerPageSectionTitles[SpawnerPageSectionID.DEPLOYMENT_SIZE]}
              id={SpawnerPageSectionID.DEPLOYMENT_SIZE}
              aria-label={SpawnerPageSectionTitles[SpawnerPageSectionID.DEPLOYMENT_SIZE]}
            >
              <HardwareProfileFormSection
                isEditing={!!existingNotebook}
                project={currentProject.metadata.name}
                podSpecOptionsState={podSpecOptionsState}
                isHardwareProfileSupported={isHardwareProfileSupported}
                visibleIn={WORKBENCH_VISIBILITY}
                isLocalQueueMissing={isLocalQueueMissing}
                menuAppendTo={appendMenuToDocumentBody}
              />
            </FormSection>
            <FormSection
              title={SpawnerPageSectionTitles[SpawnerPageSectionID.ENVIRONMENT_VARIABLES]}
              id={SpawnerPageSectionID.ENVIRONMENT_VARIABLES}
              aria-label={SpawnerPageSectionTitles[SpawnerPageSectionID.ENVIRONMENT_VARIABLES]}
            >
              {envVariablesLoaded && (
                <AlertWarningText
                  deletedConfigMaps={deletedConfigMaps}
                  deletedSecrets={deletedSecrets}
                />
              )}
              <EnvironmentVariables
                envVariables={envVariables}
                setEnvVariables={setEnvVariables}
                existingSecretsData={existingSecretsData}
              />
            </FormSection>
            <FormSection
              title={
                <Flex
                  spaceItems={{ default: 'spaceItemsMd' }}
                  alignItems={{ default: 'alignItemsCenter' }}
                >
                  <FlexItem spacer={{ default: 'spacerLg' }}>
                    {SpawnerPageSectionTitles[SpawnerPageSectionID.CLUSTER_STORAGE]}
                  </FlexItem>

                  <ExtendedButton
                    variant="secondary"
                    data-testid="existing-storage-button"
                    onClick={() => setIsAttachStorageModalOpen(true)}
                    loadProps={{
                      loaded: storagesLoaded,
                      error: storagesLoadError,
                    }}
                    tooltipProps={{
                      isEnabled: storages.length === 0,
                      content: 'No storage available',
                    }}
                  >
                    Attach existing storage
                  </ExtendedButton>

                  <Button
                    variant="secondary"
                    data-testid="create-storage-button"
                    onClick={() => setIsCreateStorageModalOpen(true)}
                  >
                    Create storage
                  </Button>
                </Flex>
              }
              id={SpawnerPageSectionID.CLUSTER_STORAGE}
              aria-label={SpawnerPageSectionTitles[SpawnerPageSectionID.CLUSTER_STORAGE]}
            >
              {storageData.length ? (
                <ClusterStorageTable
                  storageData={storageData.map((formData, index) => ({ ...formData, id: index }))}
                  existingStorageNames={existingStorageNames}
                  existingMountPaths={existingMountPaths}
                  setStorageData={setStorageData}
                  workbenchName={k8sNameDescriptionData.data.k8sName.value}
                />
              ) : (
                <ClusterStorageEmptyState />
              )}
            </FormSection>
            <ConnectionsFormSection
              project={currentProject}
              projectConnections={projectConnections}
              refreshProjectConnections={refreshProjectConnections}
              projectConnectionsLoaded={projectConnectionsLoaded}
              projectConnectionsLoadError={projectConnectionsLoadError}
              notebook={existingNotebook}
              notebookDisplayName={k8sNameDescriptionData.data.name}
              selectedConnections={notebookConnections}
              setSelectedConnections={setNotebookConnections}
            />
            <FeatureStoreFormSection
              selectedFeatureStores={selectedFeatureStores}
              availableFeatureStores={availableFeatureStores}
              loaded={featureStoresLoaded}
              error={featureStoresError}
              onSelect={(featureStores) => {
                setSelectedFeatureStores(featureStores);
                hasUserInteractedRef.current = true;
              }}
            />
          </Form>
        </GenericSidebar>
      </PageSection>
      {isAttachStorageModalOpen && (
        <AttachExistingStorageModal
          existingMountPaths={existingMountPaths}
          existingStorageNames={existingStorageNames}
          onClose={(submit, attachData) => {
            if (submit && attachData?.storage) {
              setStorageData((prevData) =>
                prevData.concat([
                  {
                    storageType: StorageType.EXISTING_PVC,
                    id: storageData.length + 1,
                    name: attachData.pvc
                      ? getDisplayNameFromK8sResource(attachData.pvc)
                      : attachData.storage,
                    existingPvc: attachData.pvc,
                    mountPath: attachData.mountPath.value,
                    description: attachData.pvc?.metadata.annotations?.['openshift.io/description'],
                    size: attachData.pvc?.spec.resources.requests.storage,
                    storageClassName: attachData.pvc?.spec.storageClassName,
                    accessMode: attachData.pvc ? getPvcAccessMode(attachData.pvc) : undefined,
                  },
                ]),
              );
            }

            setIsAttachStorageModalOpen(false);
          }}
        />
      )}

      {isCreateStorageModalOpen && (
        <WorkbenchStorageModal
          onSubmit={(newStorageData) =>
            setStorageData((prevData) =>
              prevData.concat([
                {
                  ...newStorageData,
                  storageType: StorageType.NEW_PVC,
                  id: storageData.length + 1,
                },
              ]),
            )
          }
          existingStorageNames={existingStorageNames}
          existingMountPaths={existingMountPaths}
          onClose={() => setIsCreateStorageModalOpen(false)}
        />
      )}
    </ApplicationsPage>
  );
};

const SpawnerPage: React.FC<SpawnerPageProps> = (props) => {
  const { namespace } = useParams<{ namespace: string }>();
  return <SpawnerPageContent key={namespace} {...props} />;
};

export default SpawnerPage;
