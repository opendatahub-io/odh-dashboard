import * as React from 'react';
import { Button, Popover, Tooltip } from '@patternfly/react-core';
import { Link, useNavigate } from 'react-router-dom';
import { OutlinedQuestionCircleIcon } from '@patternfly/react-icons';
import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import {
  useProjectChangeHandler,
  useWorkingProject,
} from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import { DashboardPopupIconButton, EmptyDetailsView } from '@odh-dashboard/ui-core';
import { getDisplayNameFromK8sResource } from '@odh-dashboard/k8s-core';
import { useAccessReview } from '@odh-dashboard/plugin-core/host-api';
import useRefreshInterval from '@odh-dashboard/ui-core/hooks/useRefreshInterval';
import { ProjectSectionID } from '#~/pages/projects/screens/detail/types';
import {
  ProjectSectionTitles,
  CREATE_WORKBENCH_DISABLED_MESSAGE,
} from '#~/pages/projects/screens/detail/const';
import { ProjectDetailsContext } from '#~/pages/projects/ProjectDetailsContext';
import { FAST_POLL_INTERVAL, POLL_INTERVAL } from '#~/utilities/const';
import DetailsSection from '#~/pages/projects/screens/detail/DetailsSection';
import { ProjectObjectType, typedEmptyImage } from '#~/concepts/design/utils';
import { useKueueConfiguration } from '#~/concepts/hardwareProfiles/kueueUtils';
import { KUEUE_WORKBENCH_CREATION_DISABLED_MESSAGE } from '#~/concepts/hardwareProfiles/kueueConstants';
import { NotebookModel } from '#~/api/models/kubeflow';
import useKueueNotebookAlerts from '#~/pages/projects/notebook/useKueueNotebookAlerts';
import NotebookTable from './NotebookTable';

type WorkbenchProjectChangeProps = {
  projectName: string;
  projectDisplayName: string;
  activeProjectName?: string;
  activeProjectDisplayName?: string;
  onConfirmed: () => void;
  onCancelled: () => void;
};

const WorkbenchProjectChange: React.FC<WorkbenchProjectChangeProps> = ({
  projectName,
  projectDisplayName,
  activeProjectName,
  activeProjectDisplayName,
  onConfirmed,
  onCancelled,
}) => {
  const navigate = useNavigate();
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
      navigate(`/projects/${projectName}/spawner`);
      onConfirmed();
    },
  }));

  React.useLayoutEffect(() => {
    void requestProjectChange?.({ name: projectName });
  }, [projectName, requestProjectChange]);

  return null;
};

const NotebookList: React.FC = () => {
  const {
    currentProject,
    notebooks: {
      data: notebooks,
      loaded: notebooksLoaded,
      error: notebooksError,
      refresh: refreshNotebooks,
    },
    kueueStatusByNotebookName,
    isKueueLoaded,
  } = React.useContext(ProjectDetailsContext);
  const projectName = currentProject.metadata.name;
  const unifiedProjectSelectorEnabled = useIsAreaAvailable(
    SupportedArea.UNIFIED_PROJECT_SELECTOR,
  ).status;
  const { activeProject } = useWorkingProject();
  const navigate = useNavigate();
  const [projectChangeRequested, setProjectChangeRequested] = React.useState(false);
  const projectDisplayName = getDisplayNameFromK8sResource(currentProject);
  const createWorkbenchHref = `/projects/${projectName}/spawner`;
  const isNotebooksEmpty = notebooks.length === 0;

  useRefreshInterval(FAST_POLL_INTERVAL, () =>
    notebooks
      .filter((notebookState) => notebookState.isStarting || notebookState.isStopping)
      .forEach((notebookState) => notebookState.refresh()),
  );

  useRefreshInterval(POLL_INTERVAL, () =>
    notebooks
      .filter((notebookState) => !notebookState.isStarting && !notebookState.isStopping)
      .forEach((notebookState) => notebookState.refresh()),
  );

  useKueueNotebookAlerts(notebooks, kueueStatusByNotebookName, isKueueLoaded);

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

  const handleCreateWorkbench = () => {
    if (!unifiedProjectSelectorEnabled || activeProject?.name === projectName) {
      navigate(createWorkbenchHref);
      return;
    }
    setProjectChangeRequested(true);
  };

  const getCreateButton = () => {
    if (isCreateDisabled) {
      return (
        <Tooltip content={createDisabledTooltip}>
          <Button
            key={`action-${ProjectSectionID.WORKBENCHES}`}
            component="button"
            data-testid="create-workbench-button"
            variant="primary"
            isAriaDisabled
          >
            Create workbench
          </Button>
        </Tooltip>
      );
    }
    const navigationProps = unifiedProjectSelectorEnabled
      ? { onClick: handleCreateWorkbench }
      : {
          component: (props: React.ComponentProps<'a'>) => (
            <Link {...props} to={createWorkbenchHref} />
          ),
        };

    return (
      <Button
        key={`action-${ProjectSectionID.WORKBENCHES}`}
        {...navigationProps}
        data-testid="create-workbench-button"
        variant="primary"
      >
        Create workbench
      </Button>
    );
  };

  return (
    <>
      {projectChangeRequested && (
        <WorkbenchProjectChange
          projectName={projectName}
          projectDisplayName={projectDisplayName}
          activeProjectName={activeProject?.name}
          activeProjectDisplayName={activeProject?.displayName}
          onConfirmed={() => setProjectChangeRequested(false)}
          onCancelled={() => setProjectChangeRequested(false)}
        />
      )}
      <DetailsSection
        objectType={ProjectObjectType.notebook}
        id={ProjectSectionID.WORKBENCHES}
        title={(!isNotebooksEmpty && ProjectSectionTitles[ProjectSectionID.WORKBENCHES]) || ''}
        popover={
          !isNotebooksEmpty && (
            <Popover
              headerContent="About workbenches"
              bodyContent="A workbench is an isolated area where you can work with models in your preferred IDE, such as a Jupyter notebook. You can add accelerators and connections, create pipelines, and add cluster storage in your workbench."
            >
              <DashboardPopupIconButton
                icon={<OutlinedQuestionCircleIcon />}
                aria-label="More info"
              />
            </Popover>
          )
        }
        actions={[getCreateButton()]}
        isLoading={!notebooksLoaded}
        loadError={notebooksError}
        isEmpty={isNotebooksEmpty}
        emptyState={
          <EmptyDetailsView
            title="Start by creating a workbench"
            description="A workbench is an isolated area where you can work with models in your preferred IDE, such as a Jupyter notebook. You can add accelerators and connections, create pipelines, and add cluster storage in your workbench."
            iconImage={typedEmptyImage(ProjectObjectType.notebook)}
            imageAlt="create a workbench"
            createButton={getCreateButton()}
          />
        }
      >
        {!isNotebooksEmpty ? (
          <NotebookTable notebookStates={notebooks} refresh={refreshNotebooks} />
        ) : null}
      </DetailsSection>
    </>
  );
};

export default NotebookList;
