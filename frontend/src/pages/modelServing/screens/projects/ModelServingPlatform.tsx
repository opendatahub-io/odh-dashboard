import * as React from 'react';
import { OutlinedQuestionCircleIcon } from '@patternfly/react-icons';
import {
  Alert,
  Content,
  Flex,
  FlexItem,
  Gallery,
  GalleryItem,
  Label,
  Popover,
  Stack,
  StackItem,
} from '@patternfly/react-core';
import { EmptyDetailsView, DashboardPopupIconButton } from '@odh-dashboard/ui-core';
import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import { getDisplayNameFromK8sResource } from '@odh-dashboard/k8s-core';
import {
  useProjectChangeHandler,
  useWorkingProject,
} from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import {
  getSortedTemplates,
  getTemplateEnabled,
  getTemplateEnabledForPlatform,
  ServingRuntimePlatform,
} from '@odh-dashboard/model-serving/shared';
import { ModelServingPlatformSelectErrorAlert } from '@odh-dashboard/model-serving/shared/components';
// eslint-disable-next-line @odh-dashboard/no-restricted-imports
import { isUnsupportedUnaccepted } from '@odh-dashboard/model-serving/concepts/versions';
import { ProjectSectionID } from '#~/pages/projects/screens/detail/types';
import { ProjectDetailsContext } from '#~/pages/projects/ProjectDetailsContext';
import { ProjectSectionTitles } from '#~/pages/projects/screens/detail/const';
import {
  getProjectModelServingPlatform,
  isCurrentServingPlatformEnabled,
} from '#~/pages/modelServing/screens/projects/utils';
import KServeInferenceServiceTable from '#~/pages/modelServing/screens/projects/KServeSection/KServeInferenceServiceTable';
import DetailsSection from '#~/pages/projects/screens/detail/DetailsSection';
import EmptySingleModelServingCard from '#~/pages/modelServing/screens/projects/EmptySingleModelServingCard';
import { ProjectObjectType, typedEmptyImage } from '#~/concepts/design/utils';
import EmptyModelServingPlatform from '#~/pages/modelServing/screens/projects/EmptyModelServingPlatform';
import EmptyNIMModelServingCard from '#~/pages/modelServing/screens/projects/nim/EmptyNIMModelServingCard';
import { isProjectNIMSupported } from '#~/pages/modelServing/screens/projects/nim/nimUtils';
import ManageNIMServingModal from '#~/pages/modelServing/screens/projects/nim/NIMServiceModal/ManageNIMServingModal';
import { NamespaceApplicationCase } from '#~/pages/projects/types';
import ModelServingPlatformSelectButton from '#~/pages/modelServing/screens/projects/ModelServingPlatformSelectButton';
import useServingPlatformStatuses from '#~/pages/modelServing/useServingPlatformStatuses';
import ModelServingPlatformButtonAction from './ModelServingPlatformButtonAction';
import ManageKServeModal from './kServeModal/ManageKServeModal';

type ModelDeploymentProjectChangeProps = {
  projectName: string;
  projectDisplayName: string;
  activeProjectName?: string;
  activeProjectDisplayName?: string;
  onConfirmed: () => void;
  onCancelled: () => void;
};

const ModelDeploymentProjectChange: React.FC<ModelDeploymentProjectChangeProps> = ({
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
      await selectProject({ name: projectName });
      onConfirmed();
    },
  }));

  React.useLayoutEffect(() => {
    void requestProjectChange?.({ name: projectName });
  }, [projectName, requestProjectChange]);

  return null;
};

const ModelServingPlatform: React.FC = () => {
  const [platformSelected, setPlatformSelected] = React.useState<
    ServingRuntimePlatform | undefined
  >(undefined);

  const [errorSelectingPlatform, setErrorSelectingPlatform] = React.useState<Error>();

  const servingPlatformStatuses = useServingPlatformStatuses();
  const kServeEnabled = servingPlatformStatuses.kServe.enabled;
  const isNIMAvailable = servingPlatformStatuses.kServeNIM.enabled;

  const {
    servingRuntimes: {
      loaded: servingRuntimesLoaded,
      error: servingRuntimeError,
      refresh: refreshServingRuntime,
    },
    servingRuntimeTemplates: [templates, templatesLoaded, templateError],
    servingRuntimeTemplateOrder: { data: templateOrder },
    servingRuntimeTemplateDisablement: { data: templateDisablement },
    connections: { data: connections },
    serverSecrets: { refresh: refreshTokens },
    inferenceServices: {
      data: { items: inferenceServices },
      refresh: refreshInferenceServices,
    },
    currentProject,
  } = React.useContext(ProjectDetailsContext);

  const { activeProject } = useWorkingProject();
  const unifiedProjectSelectorEnabled = useIsAreaAvailable(
    SupportedArea.UNIFIED_PROJECT_SELECTOR,
  ).status;
  const [projectChangeRequested, setProjectChangeRequested] = React.useState(false);
  const projectDisplayName = getDisplayNameFromK8sResource(currentProject);

  const isKServeNIMEnabled = isProjectNIMSupported(currentProject);

  const templatesSorted = getSortedTemplates(templates, templateOrder);
  const templatesEnabled = templatesSorted.filter(
    (template) =>
      getTemplateEnabled(template, templateDisablement) && !isUnsupportedUnaccepted(template),
  );

  const emptyTemplates = templatesEnabled.length === 0;

  const { platform: currentProjectServingPlatform, error: platformError } =
    getProjectModelServingPlatform(currentProject, servingPlatformStatuses);

  const shouldShowPlatformSelection =
    servingPlatformStatuses.platformEnabledCount !== 1 && !currentProjectServingPlatform;

  const emptyModelServer = inferenceServices.length === 0;

  const isCurrentPlatformEnabled = isCurrentServingPlatformEnabled(
    currentProjectServingPlatform,
    servingPlatformStatuses,
  );

  const onSubmit = (submit: boolean) => {
    setPlatformSelected(undefined);
    if (submit) {
      refreshServingRuntime();
      refreshInferenceServices();
      setTimeout(refreshTokens, 500); // need a timeout to wait for tokens creation
    }
  };

  const handleDeployModel = React.useCallback(() => {
    if (!unifiedProjectSelectorEnabled || activeProject?.name === currentProject.metadata.name) {
      setPlatformSelected(ServingRuntimePlatform.SINGLE);
      return;
    }
    setProjectChangeRequested(true);
  }, [activeProject?.name, currentProject.metadata.name, unifiedProjectSelectorEnabled]);

  const renderPlatformEmptyState = () => {
    if (kServeEnabled) {
      return (
        <EmptyDetailsView
          allowCreate
          iconImage={typedEmptyImage(ProjectObjectType.modelServer)}
          imageAlt="No deployed models"
          title="Start by deploying a model"
          description={
            <Stack hasGutter>
              {errorSelectingPlatform && (
                <ModelServingPlatformSelectErrorAlert
                  error={errorSelectingPlatform}
                  clearError={() => setErrorSelectingPlatform(undefined)}
                />
              )}
              <StackItem>Each model is deployed on its own model server.</StackItem>
            </Stack>
          }
          createButton={
            <ModelServingPlatformButtonAction
              testId="deploy-button"
              emptyTemplates={emptyTemplates}
              variant="primary"
              onClick={handleDeployModel}
            />
          }
        />
      );
    }

    return <EmptyModelServingPlatform />;
  };

  const renderSelectedPlatformModal = () => {
    if (!platformSelected) {
      return null;
    }

    // Now KServe-only

    if (isKServeNIMEnabled) {
      return <ManageNIMServingModal projectContext={{ currentProject }} onClose={onSubmit} />;
    }

    return (
      <ManageKServeModal
        projectContext={{ currentProject, connections }}
        servingRuntimeTemplates={templatesEnabled.filter((template) =>
          getTemplateEnabledForPlatform(template, ServingRuntimePlatform.SINGLE),
        )}
        onClose={onSubmit}
      />
    );
  };

  return (
    <>
      {projectChangeRequested && (
        <ModelDeploymentProjectChange
          projectName={currentProject.metadata.name}
          projectDisplayName={projectDisplayName}
          activeProjectName={activeProject?.name}
          activeProjectDisplayName={activeProject?.displayName}
          onConfirmed={() => {
            setProjectChangeRequested(false);
            setPlatformSelected(ServingRuntimePlatform.SINGLE);
          }}
          onCancelled={() => setProjectChangeRequested(false)}
        />
      )}
      <DetailsSection
        objectType={!emptyModelServer ? ProjectObjectType.model : undefined}
        id={ProjectSectionID.MODEL_SERVER}
        title={!emptyModelServer ? ProjectSectionTitles[ProjectSectionID.MODEL_SERVER] : undefined}
        actions={
          shouldShowPlatformSelection || platformError || emptyModelServer
            ? undefined
            : [
                <ModelServingPlatformButtonAction
                  testId="deploy-button"
                  emptyTemplates={emptyTemplates}
                  onClick={handleDeployModel}
                  key="serving-runtime-actions"
                />,
              ]
        }
        description={
          shouldShowPlatformSelection && emptyModelServer
            ? 'Select the model serving type to be used when deploying models from this project.'
            : undefined
        }
        popover={
          !emptyModelServer ? (
            <Popover
              headerContent="About deployments"
              bodyContent="Deploy models to test them and integrate them into applications. Deploying a model makes it accessible via an API, enabling you to return predictions based on data inputs."
            >
              <DashboardPopupIconButton
                icon={<OutlinedQuestionCircleIcon />}
                aria-label="More info"
              />
            </Popover>
          ) : null
        }
        isLoading={!servingRuntimesLoaded && !templatesLoaded}
        isEmpty={shouldShowPlatformSelection}
        loadError={platformError || servingRuntimeError || templateError}
        emptyState={
          servingPlatformStatuses.platformEnabledCount > 1 ? (
            <Flex alignItems={{ default: 'alignItemsCenter' }} gap={{ default: 'gapLg' }}>
              <FlexItem
                flex={{ default: 'flex_1' }}
                style={{ borderRight: '1px solid var(--pf-t--global--border--color--default)' }}
              >
                <EmptyDetailsView
                  iconImage={typedEmptyImage(ProjectObjectType.modelServer)}
                  imageAlt="add a model server"
                />
              </FlexItem>
              <FlexItem flex={{ default: 'flex_1' }}>
                <Stack hasGutter>
                  <StackItem>
                    <Content>
                      <Content component="p">
                        Select the model serving type to be used when deploying from this project.
                      </Content>
                    </Content>
                  </StackItem>
                  <StackItem>
                    <Gallery hasGutter>
                      {kServeEnabled && (
                        <GalleryItem>
                          <EmptySingleModelServingCard
                            setErrorSelectingPlatform={setErrorSelectingPlatform}
                          />
                        </GalleryItem>
                      )}
                      {isNIMAvailable && (
                        <GalleryItem>
                          <EmptyNIMModelServingCard
                            setErrorSelectingPlatform={setErrorSelectingPlatform}
                          />
                        </GalleryItem>
                      )}
                    </Gallery>
                  </StackItem>
                  {errorSelectingPlatform && (
                    <ModelServingPlatformSelectErrorAlert
                      error={errorSelectingPlatform}
                      clearError={() => setErrorSelectingPlatform(undefined)}
                    />
                  )}
                  <StackItem>
                    <Alert
                      variant="info"
                      isInline
                      isPlain
                      title="You can change the model serving type before the first model is deployed from this project. After deployment, switching types requires deleting all models and servers."
                    />
                  </StackItem>
                </Stack>
              </FlexItem>
            </Flex>
          ) : (
            <EmptyModelServingPlatform />
          )
        }
        labels={
          currentProjectServingPlatform
            ? [
                <Flex gap={{ default: 'gapSm' }} key="serving-platform-label">
                  <Label data-testid="serving-platform-label">
                    {isKServeNIMEnabled
                      ? 'NVIDIA NIM serving enabled'
                      : isCurrentPlatformEnabled
                      ? 'Single-model serving enabled'
                      : 'Current platform disabled'}
                  </Label>

                  {emptyModelServer &&
                    (servingPlatformStatuses.platformEnabledCount > 1 ||
                      !isCurrentPlatformEnabled ||
                      platformError) && (
                      <ModelServingPlatformSelectButton
                        namespace={currentProject.metadata.name}
                        servingPlatform={NamespaceApplicationCase.RESET_MODEL_SERVING_PLATFORM}
                        setError={setErrorSelectingPlatform}
                        variant="link"
                        isInline
                        data-testid="change-serving-platform-button"
                      />
                    )}
                </Flex>,
              ]
            : undefined
        }
      >
        {emptyModelServer ? renderPlatformEmptyState() : <KServeInferenceServiceTable />}
      </DetailsSection>
      {renderSelectedPlatformModal()}
    </>
  );
};

export default ModelServingPlatform;
