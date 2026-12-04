import * as React from 'react';
import {
  BreadcrumbItem,
  EmptyState,
  EmptyStateVariant,
  EmptyStateBody,
  EmptyStateActions,
  EmptyStateFooter,
  Bullseye,
  Button,
  Spinner,
  Truncate,
} from '@patternfly/react-core';
import { useNavigate } from 'react-router-dom';
import { ExclamationCircleIcon } from '@patternfly/react-icons/dist/esm/icons/exclamation-circle-icon';
import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import { FetchState } from '@odh-dashboard/ui-core/hooks/useFetchState';
import { ApplicationsPage } from '@odh-dashboard/ui-core';
import { TrackingOutcome } from '@odh-dashboard/analytics/types';
import MarkdownView from '#~/components/MarkdownView';
import { PathProps } from '#~/concepts/pipelines/content/types';
import PipelineRunDetailsActions from '#~/concepts/pipelines/content/pipelinesDetails/pipelineRun/PipelineRunDetailsActions';
import PipelineRunDrawerRightContent from '#~/concepts/pipelines/content/pipelinesDetails/pipelineRun/PipelineRunDrawerRightContent';
import { ArchiveRunModal } from '#~/pages/pipelines/global/runs/ArchiveRunModal';
import DeletePipelineRunsModal from '#~/concepts/pipelines/content/DeletePipelineRunsModal';
import PipelineDetailsTitle from '#~/concepts/pipelines/content/pipelinesDetails/PipelineDetailsTitle';
import usePipelineVersionById from '#~/concepts/pipelines/apiHooks/usePipelineVersionById';
import { usePipelineTaskTopology } from '#~/concepts/pipelines/topology';
import { PipelineRunType } from '#~/pages/pipelines/global/runs/types';
import PipelineRecurringRunReferenceName from '#~/concepts/pipelines/content/PipelineRecurringRunReferenceName';
import useArtifactsForPipelineRun from '#~/concepts/pipelines/apiHooks/useArtifactsForPipelineRun';
import useTasksForPipelineRun from '#~/concepts/pipelines/apiHooks/useTasksForPipelineRun';
import { PipelineTopology } from '#~/concepts/topology';
import { PipelineRunKF } from '#~/concepts/pipelines/kfTypes';
import PipelineNotSupported from '#~/concepts/pipelines/content/pipelinesDetails/pipeline/PipelineNotSupported';
import { isArgoWorkflow } from '#~/concepts/pipelines/content/tables/utils';
import { fireFormTrackingEvent } from '#~/concepts/analyticsTracking/segmentIOUtils';
import PipelineContextBreadcrumb from '#~/concepts/pipelines/content/PipelineContextBreadcrumb';
import { runtimeTaskForNode } from '#~/concepts/pipelines/content/pipelinesDetails/pipelineRun/runtimeTaskForNode';
import { getRegisteredModelData } from './artifacts/utils';
import { PipelineRunDetailsTabs } from './PipelineRunDetailsTabs';

const PipelineRunDetails: React.FC<
  PathProps & {
    fetchedRun: FetchState<PipelineRunKF | null>;
  }
> = ({ fetchedRun, breadcrumbPath, contextPath }) => {
  const navigate = useNavigate();
  const [run, runLoaded, runError] = fetchedRun;
  const [version, versionLoaded, versionError] = usePipelineVersionById(
    run?.pipeline_version_reference?.pipeline_id,
    run?.pipeline_version_reference?.pipeline_version_id,
  );
  const pipelineSpec = version?.pipeline_spec ?? run?.pipeline_spec;
  const [deleting, setDeleting] = React.useState(false);
  const [archiving, setArchiving] = React.useState(false);
  const [selectedIds, setSelectedIds] = React.useState<string[] | undefined>();

  const {
    data: tasks,
    loaded: tasksLoaded,
    error: tasksError,
    refresh: refreshTasks,
  } = useTasksForPipelineRun(run);
  const {
    data: artifactTasks,
    loaded: artifactTasksLoaded,
    error: artifactTasksError,
  } = useArtifactsForPipelineRun(run);
  const nodes = usePipelineTaskTopology(pipelineSpec, run?.run_details, tasks);
  const isInvalidPipelineVersion = isArgoWorkflow(version?.pipeline_spec);
  const { status: modelRegistryAvailable } = useIsAreaAvailable(SupportedArea.MODEL_REGISTRY);
  const registeredModels = React.useMemo(
    () =>
      tasks.flatMap((task) =>
        (task.outputs?.artifacts ?? []).flatMap((output) =>
          output.artifacts.flatMap((artifact) => {
            const model = getRegisteredModelData(artifact.metadata);
            return model ? [model] : [];
          }),
        ),
      ),
    [tasks],
  );
  const isRegistered = modelRegistryAvailable && registeredModels.length > 0;

  const selectedNode = React.useMemo(() => {
    if (isInvalidPipelineVersion) {
      return null;
    }
    return selectedIds ? nodes.find((n) => n.id === selectedIds[0]) : undefined;
  }, [isInvalidPipelineVersion, selectedIds, nodes]);

  const selectedRuntimeTask = React.useMemo(
    () => (selectedNode ? runtimeTaskForNode(selectedNode, nodes, tasks) : undefined),
    [nodes, selectedNode, tasks],
  );

  const loaded = runLoaded && (versionLoaded || !!run?.pipeline_spec || !!versionError);
  const error = runError;
  const tasksPending = Boolean(run?.run_id) && !tasksLoaded && !tasksError;

  if (error || tasksError) {
    return (
      <EmptyState
        headingLevel="h4"
        icon={ExclamationCircleIcon}
        titleText={
          error ? 'Error loading pipeline run details' : 'Error loading pipeline run tasks'
        }
        variant={EmptyStateVariant.lg}
        data-id="error-empty-state"
      >
        <EmptyStateBody>{(error ?? tasksError)?.message}</EmptyStateBody>
        {tasksError && !error && (
          <EmptyStateFooter>
            <EmptyStateActions>
              <Button variant="primary" onClick={() => refreshTasks()}>
                Retry
              </Button>
            </EmptyStateActions>
          </EmptyStateFooter>
        )}
      </EmptyState>
    );
  }

  if (!loaded || tasksPending) {
    return (
      <Bullseye>
        <Spinner />
      </Bullseye>
    );
  }

  const upstreamNodeId = selectedNode?.runAfterTasks?.[0];
  const upstreamNode = upstreamNodeId
    ? nodes.find((node) => node.id === upstreamNodeId)
    : undefined;
  const upstreamTaskName =
    upstreamNode?.data?.pipelineTask.name ?? upstreamNodeId?.split('~').at(-1);

  const panelContent = selectedNode ? (
    <PipelineRunDrawerRightContent
      task={selectedNode.data?.pipelineTask}
      runtimeTask={selectedRuntimeTask}
      artifactTasks={artifactTasks}
      artifactTasksLoaded={artifactTasksLoaded || Boolean(artifactTasksError)}
      artifactTasksError={artifactTasksError}
      upstreamTaskName={upstreamTaskName}
      onClose={() => setSelectedIds([])}
      run={run}
    />
  ) : null;

  return (
    <>
      <ApplicationsPage
        title={
          run ? (
            <PipelineDetailsTitle
              run={run}
              statusIcon
              pipelineRunLabel
              isRegistered={isRegistered}
            />
          ) : (
            'Error loading run'
          )
        }
        subtext={
          run && (
            <PipelineRecurringRunReferenceName
              runName={run.display_name}
              recurringRunId={run.recurring_run_id}
            />
          )
        }
        description={
          run?.description ? <MarkdownView conciseDisplay markdown={run.description} /> : ''
        }
        loaded={loaded}
        breadcrumb={
          <PipelineContextBreadcrumb>
            {breadcrumbPath}
            <BreadcrumbItem isActive style={{ maxWidth: 300 }}>
              <Truncate content={run?.display_name ?? 'Loading...'} />
            </BreadcrumbItem>
          </PipelineContextBreadcrumb>
        }
        headerAction={
          <PipelineRunDetailsActions
            run={run}
            onDelete={() => setDeleting(true)}
            onArchive={() => setArchiving(true)}
            isPipelineSupported={!isInvalidPipelineVersion}
          />
        }
        empty={false}
      >
        {isInvalidPipelineVersion ? (
          <PipelineNotSupported />
        ) : (
          <PipelineRunDetailsTabs
            run={run}
            versionError={versionError}
            pipelineSpec={pipelineSpec}
            registeredModels={registeredModels}
            graphContent={
              <PipelineTopology
                nodes={nodes}
                versionError={versionError}
                selectedIds={selectedIds}
                onSelectionChange={setSelectedIds}
                sidePanel={panelContent}
              />
            }
          />
        )}
      </ApplicationsPage>
      <DeletePipelineRunsModal
        type={PipelineRunType.ARCHIVED}
        toDeleteResources={deleting && run ? [run] : []}
        onClose={(deleteComplete) => {
          fireFormTrackingEvent('Pipeline Run Deleted', {
            outcome: TrackingOutcome.submit,
            success: true,
          });
          if (deleteComplete) {
            navigate(contextPath);
          } else {
            setDeleting(false);
          }
        }}
      />
      {archiving ? (
        <ArchiveRunModal runs={run ? [run] : []} onCancel={() => setArchiving(false)} />
      ) : null}
    </>
  );
};

export default PipelineRunDetails;
