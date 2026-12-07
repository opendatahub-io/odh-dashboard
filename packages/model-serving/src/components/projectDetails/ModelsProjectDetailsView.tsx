import React from 'react';
import DetailsSection from '@odh-dashboard/ui-core/components/detail/DetailsSection';
import { Flex, Label, Popover } from '@patternfly/react-core';
import { DashboardPopupIconButton, ProjectObjectType } from '@odh-dashboard/ui-core';
import { OutlinedQuestionCircleIcon } from '@patternfly/react-icons';
import type { ProjectKind } from '@odh-dashboard/k8s-core';
import { getDisplayNameFromK8sResource } from '@odh-dashboard/k8s-core';
import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import {
  useProjectChangeHandler,
  useWorkingProject,
} from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import { SelectPlatformView } from './SelectPlatformView';
import { NoModelsView } from './NoModelsView';
import { ProjectDeploymentsTable } from './ProjectDeploymentsTable';
import EmptyModelServingPlatform from './EmptyModelServingPlatform';
import { MODEL_SERVER_SECTION_ID } from '../global/const';
import {
  useProjectServingPlatform,
  type ModelServingPlatform,
} from '../../concepts/useProjectServingPlatform';
import { useModelServingDeployMethods } from '../../concepts/useModelServingDeployMethods';
import { ModelDeploymentsContext } from '../../concepts/ModelDeploymentsContext';
import { DeployButton } from '../deploy/DeployButton';
import { ResetPlatformButton } from '../platforms/ResetPlatformButton';
import DeploymentsBannerSlot from '../deployments/DeploymentsBannerSlot';

const ModelDeploymentProjectChange: React.FC<{
  project: ProjectKind;
  onConfirmed: () => void;
  onCancelled: () => void;
}> = ({ project, onConfirmed, onCancelled }) => {
  const { requestProjectChange, selectProject, activeProject } = useWorkingProject();
  const projectDisplayName = getDisplayNameFromK8sResource(project);

  useProjectChangeHandler(() => ({
    description: (
      <>
        To continue, switch your working project from{' '}
        <strong>{activeProject?.displayName || activeProject?.name}</strong> to{' '}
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
      await selectProject({ name: project.metadata.name });
      onConfirmed();
    },
  }));

  React.useLayoutEffect(() => {
    void requestProjectChange?.({ name: project.metadata.name });
  }, [project.metadata.name, requestProjectChange]);

  return null;
};

const ModelsProjectDetailsView: React.FC<{
  project: ProjectKind;
  platforms: ModelServingPlatform[];
}> = ({ project, platforms }) => {
  const {
    deployments,
    loaded: deploymentsLoaded,
    errors: deploymentsErrors,
  } = React.useContext(ModelDeploymentsContext);

  const { hasDeployMethods } = useModelServingDeployMethods();
  const { activeProject } = useWorkingProject();
  const unifiedProjectSelectorEnabled = useIsAreaAvailable(
    SupportedArea.UNIFIED_PROJECT_SELECTOR,
  ).status;
  const [projectChangeRequested, setProjectChangeRequested] = React.useState(false);

  const deploymentNavigationRef = React.useRef<(() => void) | undefined>();
  const handleDeployModel = React.useCallback(
    (navigate: () => void) => {
      if (!unifiedProjectSelectorEnabled || activeProject?.name === project.metadata.name) {
        navigate();
        return;
      }
      deploymentNavigationRef.current = navigate;
      setProjectChangeRequested(true);
    },
    [activeProject?.name, project.metadata.name, unifiedProjectSelectorEnabled],
  );

  const {
    activePlatform,
    projectPlatform,
    setProjectPlatform,
    resetProjectPlatform,
    loadingState,
    projectPlatformError,
    clearProjectPlatformError,
  } = useProjectServingPlatform(project, platforms);

  const isLoading = !project.metadata.name || !deploymentsLoaded;
  const hasModels = !!deployments && deployments.length > 0;
  const showNoDeployMethods = !hasDeployMethods;
  const showPlatformSelection = hasDeployMethods && !activePlatform;

  return (
    <>
      {projectChangeRequested && (
        <ModelDeploymentProjectChange
          project={project}
          onConfirmed={() => {
            setProjectChangeRequested(false);
            deploymentNavigationRef.current?.();
            deploymentNavigationRef.current = undefined;
          }}
          onCancelled={() => setProjectChangeRequested(false)}
        />
      )}
      <DetailsSection
        objectType={hasModels ? ProjectObjectType.model : undefined}
        id={MODEL_SERVER_SECTION_ID}
        title={hasModels ? 'Deployments' : undefined}
        popover={
          hasModels ? (
            <Popover
              headerContent="About deployments"
              bodyContent="Deploy models to test them and integrate them into applications. Deploying a model makes it accessible via an API, enabling you to return predictions based on data inputs."
            >
              <DashboardPopupIconButton
                icon={<OutlinedQuestionCircleIcon />}
                aria-label="More info"
              />
            </Popover>
          ) : undefined
        }
        isLoading={isLoading}
        loadError={deploymentsErrors?.[0]}
        actions={
          hasModels && activePlatform
            ? [
                <DeployButton
                  key="deploy-button"
                  project={project}
                  variant="secondary"
                  fromProject
                  onClick={handleDeployModel}
                />,
              ]
            : undefined
        }
        {...(platforms.length > 1
          ? {
              labels: [
                <Flex gap={{ default: 'gapSm' }} key="serving-platform-label">
                  <Label data-testid="serving-platform-label">
                    {activePlatform?.properties.enableCardText.enabledText}
                  </Label>

                  {projectPlatform && ( // projectPlatform gets the actual saved value in the project labels
                    <ResetPlatformButton
                      platforms={platforms}
                      hasDeployments={hasModels}
                      isLoading={loadingState.type === 'reset'}
                      onReset={resetProjectPlatform}
                    />
                  )}
                </Flex>,
              ],
            }
          : {})}
        isEmpty={showNoDeployMethods || showPlatformSelection}
        emptyState={
          !isLoading &&
          (showNoDeployMethods ? (
            <EmptyModelServingPlatform />
          ) : (
            <SelectPlatformView
              platforms={platforms}
              setModelServingPlatform={setProjectPlatform}
              newPlatformLoadingId={loadingState.platform?.properties.id}
              errorSelectingPlatform={projectPlatformError ?? undefined}
              clearErrorSelectingPlatform={clearProjectPlatformError}
            />
          ))
        }
      >
        {activePlatform &&
          (!hasModels ? (
            <NoModelsView
              platform={activePlatform}
              project={project}
              errorSelectingPlatform={projectPlatformError ?? undefined}
              clearErrorSelectingPlatform={clearProjectPlatformError}
              onDeploy={handleDeployModel}
            />
          ) : (
            <>
              <DeploymentsBannerSlot />
              <ProjectDeploymentsTable
                modelServingPlatform={activePlatform}
                deployments={deployments}
                loaded={deploymentsLoaded}
              />
            </>
          ))}
      </DetailsSection>
    </>
  );
};

export default ModelsProjectDetailsView;
