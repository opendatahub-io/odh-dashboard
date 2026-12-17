/**
 * MLflow Experiments page wrapper.
 *
 * Provides the page chrome (title, project selector, "Launch MLflow" link)
 * and loads the federated MLflow experiment tracking component below it.
 * Adapted from the old MLFlowExperimentsPage.tsx (iframe version).
 */
import React, { useMemo } from 'react';
import { Bullseye, Flex, FlexItem, PageSection, Spinner } from '@patternfly/react-core';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { loadRemote } from '@module-federation/runtime';
import { LazyCodeRefComponent } from '@odh-dashboard/plugin-core';
import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import { useWorkingProject } from '@odh-dashboard/ui-core/context/WorkingProjectContext';

// eslint-disable-next-line @odh-dashboard/no-restricted-imports
import PipelineCoreProjectSelector from '@odh-dashboard/internal/pages/pipelines/global/PipelineCoreProjectSelector';
import { useTrackEvent } from '@odh-dashboard/analytics/react';
// eslint-disable-next-line @odh-dashboard/no-restricted-imports
import { MlflowTrackingEvents } from '@odh-dashboard/internal/concepts/mlflow/const';
// eslint-disable-next-line @odh-dashboard/no-restricted-imports
import useIsMlflowCRAvailable from '@odh-dashboard/internal/concepts/mlflow/hooks/useIsMlflowCRAvailable';
import TitleWithIcon from '@odh-dashboard/ui-core/design/TitleWithIcon';
import { ApplicationsPage, ProjectObjectType } from '@odh-dashboard/ui-core';
import {
  mlflowExperimentsBaseRoute,
  mlflowExperimentsPath,
  mlflowPromptManagementBaseRoute,
  WORKSPACE_QUERY_PARAM,
} from '@odh-dashboard/internal/routes/pipelines/mlflow';
import { EXPERIMENTS_PAGE_TITLE, WorkflowType } from '../shared/const';
import { agentObservabilityPath, mlflowPromptRoute, withWorkspace } from '../shared/routes';
import MLflowUnavailable from '../shared/MLflowUnavailable';
import MLflowNotConfigured from '../shared/MLflowNotConfigured';
import MlflowBreadcrumbs, { BreadcrumbEntry } from '../shared/MlflowBreadcrumbs';
import LaunchMlflowButton from '../shared/LaunchMlflowButton';
import { useTrackWorkingProjectChange } from '../shared/useTrackWorkingProjectChange';

export type UnsupportedTabInfo = {
  experimentId?: string;
  tabName: string;
  promptName?: string;
  relativePath: string;
  search: string;
  workflowType: WorkflowType;
};

export type MlflowExperimentWrapperProps = {
  basename: string;
  onBreadcrumbChange: (breadcrumbs: BreadcrumbEntry[]) => void;
  workflowType: WorkflowType;
  onUnsupportedTab?: (info: UnsupportedTabInfo) => void;
};

type MlflowExperimentsPageProps = {
  pageTitle?: string;
  setupFeatureName?: string;
  objectType?: ProjectObjectType;
  basePath?: string;
  getRedirectPath?: (namespace: string) => string;
  workflowType?: WorkflowType;
  launchSection?: string;
};

const MlflowExperimentsPage: React.FC<MlflowExperimentsPageProps> = ({
  pageTitle = EXPERIMENTS_PAGE_TITLE,
  setupFeatureName = pageTitle.toLowerCase(),
  objectType = ProjectObjectType.pipelineExperiment,
  basePath = mlflowExperimentsPath,
  getRedirectPath = mlflowExperimentsBaseRoute,
  workflowType = WorkflowType.MACHINE_LEARNING,
  launchSection = 'experiments-page',
}) => {
  const trackEvent = useTrackEvent();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const routeWorkspace = searchParams.get(WORKSPACE_QUERY_PARAM) ?? '';
  const isUnifiedProjectSelectorEnabled = useIsAreaAvailable(
    SupportedArea.UNIFIED_PROJECT_SELECTOR,
  ).status;
  const { activeProject } = useWorkingProject();
  const workspace = isUnifiedProjectSelectorEnabled ? activeProject?.name ?? '' : routeWorkspace;
  const getProjectSwitchProperties = React.useCallback(
    (projectName: string) => ({ projectName }),
    [],
  );
  const [breadcrumbs, setBreadcrumbs] = React.useState<BreadcrumbEntry[]>([]);
  const {
    available: mlflowAvailable,
    loaded: mlflowLoaded,
    error: mlflowStatusError,
  } = useIsMlflowCRAvailable();

  useTrackWorkingProjectChange({
    projectName: activeProject?.name,
    routeProjectName: routeWorkspace || undefined,
    enabled: isUnifiedProjectSelectorEnabled,
    trackEvent,
    eventName: MlflowTrackingEvents.PROJECT_SWITCHED,
    getEventProperties: getProjectSwitchProperties,
  });

  const loadWrapper = useMemo(
    () => () =>
      loadRemote<{ default: React.ComponentType<MlflowExperimentWrapperProps> }>(
        'mlflowEmbedded/MlflowExperimentWrapper',
      )
        .then((mod) => mod ?? { default: MLflowUnavailable })
        .catch(() => ({ default: MLflowUnavailable })),
    [],
  );

  const openUnsupportedTab = React.useCallback(
    ({ experimentId, tabName, promptName, relativePath, search }: UnsupportedTabInfo) => {
      if (tabName === 'prompts') {
        const tabParams = new URLSearchParams(search);
        const promptWorkspace = tabParams.get(WORKSPACE_QUERY_PARAM) || workspace || undefined;
        navigate(
          promptName
            ? mlflowPromptRoute(
                promptName,
                promptWorkspace,
                tabParams.get('promptVersion') ?? undefined,
              )
            : mlflowPromptManagementBaseRoute(promptWorkspace),
          { replace: true },
        );
      } else if (workflowType === WorkflowType.MACHINE_LEARNING) {
        navigate(`${agentObservabilityPath}${relativePath}${search}`, { replace: true });
      } else {
        const fallbackPath = experimentId
          ? withWorkspace(`${basePath}/${experimentId}`, workspace)
          : getRedirectPath(workspace);
        window.history.replaceState(window.history.state, '', fallbackPath);
        window.dispatchEvent(new PopStateEvent('popstate'));
      }
    },
    [navigate, workspace, workflowType, basePath, getRedirectPath],
  );

  const isTopLevel = breadcrumbs.length === 0;

  return (
    <ApplicationsPage
      loaded={mlflowLoaded}
      empty={mlflowLoaded && !mlflowAvailable}
      emptyStatePage={
        <PageSection hasBodyWrapper={false} isFilled>
          {mlflowStatusError ? (
            <MLflowUnavailable />
          ) : (
            <MLflowNotConfigured featureName={setupFeatureName} />
          )}
        </PageSection>
      }
      noHeader={!isTopLevel}
      title={isTopLevel ? <TitleWithIcon title={pageTitle} objectType={objectType} /> : undefined}
      breadcrumb={
        !isTopLevel ? (
          <MlflowBreadcrumbs basePath={basePath} workspace={workspace} breadcrumbs={breadcrumbs} />
        ) : undefined
      }
      headerContent={
        !isUnifiedProjectSelectorEnabled ? (
          <Flex
            alignItems={{ default: 'alignItemsCenter' }}
            justifyContent={{ default: 'justifyContentSpaceBetween' }}
          >
            <FlexItem>
              <PipelineCoreProjectSelector
                getRedirectPath={getRedirectPath}
                queryParamNamespace={WORKSPACE_QUERY_PARAM}
                onProjectChange={(projectName) =>
                  trackEvent(MlflowTrackingEvents.PROJECT_SWITCHED, {
                    projectName,
                  })
                }
              />
            </FlexItem>
            {mlflowAvailable && (
              <FlexItem>
                <LaunchMlflowButton
                  testId="mlflow-embedded-jump-link"
                  section={launchSection}
                  workspace={workspace}
                />
              </FlexItem>
            )}
          </Flex>
        ) : undefined
      }
      headerAction={
        isUnifiedProjectSelectorEnabled && mlflowAvailable ? (
          <LaunchMlflowButton
            testId="mlflow-embedded-jump-link"
            section={launchSection}
            workspace={workspace}
          />
        ) : undefined
      }
      keepBodyWrapper={false}
    >
      <LazyCodeRefComponent<MlflowExperimentWrapperProps>
        key={workspace}
        component={loadWrapper}
        props={{
          basename: basePath,
          onBreadcrumbChange: setBreadcrumbs,
          workflowType,
          onUnsupportedTab: openUnsupportedTab,
        }}
        fallback={
          <Bullseye>
            <Spinner />
          </Bullseye>
        }
      />
    </ApplicationsPage>
  );
};

export default MlflowExperimentsPage;
