import * as React from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Button,
  ButtonVariant,
  CardBody,
  EmptyState,
  EmptyStateBody,
  Flex,
  FlexItem,
  Spinner,
  Content,
  Tooltip,
} from '@patternfly/react-core';
import { ArrowRightIcon } from '@patternfly/react-icons';
import OverviewCard from '@odh-dashboard/ui-core/components/detail/OverviewCard';
import { useAccessReview } from '@odh-dashboard/plugin-core/host-api';
import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import { getDisplayNameFromK8sResource } from '@odh-dashboard/k8s-core';
import { useWorkingProject } from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import { ProjectDetailsContext } from '#~/pages/projects/ProjectDetailsContext';
import ProjectChangeConfirmation from '#~/components/ProjectChangeConfirmation';
import { ProjectObjectType, SectionType, typedEmptyImage } from '#~/concepts/design/utils';
import { useKueueConfiguration } from '#~/concepts/hardwareProfiles/kueueUtils';
import { KUEUE_WORKBENCH_CREATION_DISABLED_MESSAGE } from '#~/concepts/hardwareProfiles/kueueConstants';
import ErrorOverviewCard from '#~/pages/projects/screens/detail/overview/components/ErrorOverviewCard';
import { NotebookModel } from '#~/api/models/kubeflow';
import { CREATE_WORKBENCH_DISABLED_MESSAGE } from '#~/pages/projects/screens/detail/const';
import NotebooksCardItems from './NotebooksCardItems';
import MetricsContents from './MetricsContents';

const NotebooksCard: React.FC = () => {
  const navigate = useNavigate();
  const {
    currentProject,
    notebooks: { data: notebooks, loaded, error },
  } = React.useContext(ProjectDetailsContext);
  const { activeProject } = useWorkingProject();
  const unifiedProjectSelectorEnabled = useIsAreaAvailable(
    SupportedArea.UNIFIED_PROJECT_SELECTOR,
  ).status;
  const [projectChangeRequested, setProjectChangeRequested] = React.useState(false);

  const { isKueueDisabled } = useKueueConfiguration(currentProject);

  const [allowCreate, allowCreateLoaded] = useAccessReview({
    group: NotebookModel.apiGroup,
    resource: NotebookModel.plural,
    namespace: currentProject.metadata.name,
    verb: 'create',
  });

  // Only disable for permission if the check has loaded and the user lacks permission
  const isCreateDisabled = isKueueDisabled || (allowCreateLoaded && !allowCreate);
  const createDisabledTooltip = isKueueDisabled
    ? KUEUE_WORKBENCH_CREATION_DISABLED_MESSAGE
    : !allowCreate
    ? CREATE_WORKBENCH_DISABLED_MESSAGE
    : undefined;

  const statistics = React.useMemo(
    () => [
      {
        count: notebooks.filter((n) => n.isStopped).length,
        text: 'Stopped',
      },
      {
        count: notebooks.filter((n) => n.isStarting).length,
        text: 'Starting',
      },
      {
        count: notebooks.filter((n) => n.isRunning).length,
        text: 'Running',
      },
    ],
    [notebooks],
  );
  const createWorkbenchHref = `/projects/${currentProject.metadata.name}/spawner`;
  const projectDisplayName = getDisplayNameFromK8sResource(currentProject);

  const handleCreateWorkbench = React.useCallback(() => {
    if (!unifiedProjectSelectorEnabled || activeProject?.name === currentProject.metadata.name) {
      navigate(createWorkbenchHref);
      return;
    }
    setProjectChangeRequested(true);
  }, [
    activeProject?.name,
    createWorkbenchHref,
    currentProject.metadata.name,
    navigate,
    unifiedProjectSelectorEnabled,
  ]);

  if (error) {
    return (
      <ErrorOverviewCard
        id="section-notebooks"
        objectType={ProjectObjectType.notebook}
        sectionType={SectionType.training}
        title="Workbenches"
        popoverHeaderContent="About workbenches"
        popoverBodyContent="Workbenches are isolated areas where you can work with models in your preferred IDE, such as a Jupyter notebook. You can add accelerators and connections, create pipelines, and configure cluster storage in your notebook."
        error={error}
      />
    );
  }

  if (!loaded) {
    return (
      <EmptyState headingLevel="h3" icon={() => <Spinner size="lg" />} variant="xs">
        <EmptyStateBody>Loading...</EmptyStateBody>
      </EmptyState>
    );
  }

  const projectChangeConfirmation = projectChangeRequested ? (
    <ProjectChangeConfirmation
      projectName={currentProject.metadata.name}
      projectDisplayName={projectDisplayName}
      activeProjectName={activeProject?.name}
      activeProjectDisplayName={activeProject?.displayName}
      onConfirmed={() => {
        setProjectChangeRequested(false);
        navigate(createWorkbenchHref);
      }}
      onCancelled={() => setProjectChangeRequested(false)}
    />
  ) : null;

  if (notebooks.length === 0) {
    return (
      <>
        {projectChangeConfirmation}
        <OverviewCard
          data-testid="section-workbenches"
          objectType={ProjectObjectType.notebook}
          sectionType={SectionType.training}
          title="Workbenches"
          popoverHeaderContent="About workbenches"
          popoverBodyContent="A workbench is an isolated area where you can work with models in your preferred IDE, such as a Jupyter notebook. You can add accelerators and connections, create pipelines, and add cluster storage in your workbench."
        >
          <CardBody>
            <Flex
              gap={{ default: 'gapMd' }}
              flexWrap={{ default: 'nowrap' }}
              alignItems={{ default: 'alignItemsFlexStart' }}
            >
              <FlexItem>
                <img
                  src={typedEmptyImage(ProjectObjectType.project)}
                  alt=""
                  style={{ width: 200 }}
                />
              </FlexItem>
              <FlexItem flex={{ default: 'flex_1' }}>
                <Flex gap={{ default: 'gapMd' }}>
                  <Content>
                    <Content component="small">
                      A workbench is an isolated area where you can work with models in your
                      preferred IDE, such as a Jupyter notebook. You can add accelerators and
                      connections, create pipelines, and configure cluster storage in your
                      workbench.
                    </Content>
                  </Content>
                  {(() => {
                    const button = (
                      <Button
                        isAriaDisabled={isCreateDisabled}
                        variant={ButtonVariant.primary}
                        onClick={handleCreateWorkbench}
                      >
                        <Flex
                          gap={{ default: 'gapMd' }}
                          alignItems={{ default: 'alignItemsCenter' }}
                          flexWrap={{ default: 'nowrap' }}
                        >
                          <FlexItem>Create a workbench</FlexItem>
                          <ArrowRightIcon />
                        </Flex>
                      </Button>
                    );

                    return isCreateDisabled ? (
                      <Tooltip content={createDisabledTooltip}>{button}</Tooltip>
                    ) : (
                      button
                    );
                  })()}
                </Flex>
              </FlexItem>
            </Flex>
          </CardBody>
        </OverviewCard>
      </>
    );
  }

  return (
    <>
      {projectChangeConfirmation}
      <OverviewCard
        data-testid="section-workbenches"
        objectType={ProjectObjectType.notebook}
        sectionType={SectionType.training}
        title="Workbenches"
        popoverHeaderContent="About workbenches"
        popoverBodyContent="A workbench is an isolated area where you can work with models in your preferred IDE, such as a Jupyter notebook. You can add accelerators and connections, create pipelines, and add cluster storage in your workbench."
      >
        <MetricsContents
          title="Workbenches"
          createButton={
            isCreateDisabled ? (
              <Tooltip content={createDisabledTooltip}>
                <Button isAriaDisabled variant="link" isInline>
                  Create workbench
                </Button>
              </Tooltip>
            ) : (
              <Button variant="link" isInline onClick={handleCreateWorkbench}>
                Create workbench
              </Button>
            )
          }
          isKueueDisabled={isKueueDisabled}
          statistics={statistics}
          listItems={
            <NotebooksCardItems
              notebooks={notebooks}
              currentProject={currentProject}
              error={error}
              loaded={loaded}
            />
          }
        />
      </OverviewCard>
    </>
  );
};

export default NotebooksCard;
