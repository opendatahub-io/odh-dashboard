import * as React from 'react';
import { Tab, TabContent, TabContentBody, Tabs } from '@patternfly/react-core';
import SelectedNodeDetailsTab from '#~/concepts/pipelines/content/pipelinesDetails/pipelineRun/SelectedNodeDetailsTab';
import SelectedNodeInputOutputTab from '#~/concepts/pipelines/content/pipelinesDetails/pipelineRun/SelectedNodeInputOutputTab';
import LogsTab from '#~/concepts/pipelines/content/pipelinesDetails/pipelineRun/runLogs/LogsTab';
import './PipelineRunDrawer.scss';
import { PipelineTask } from '#~/concepts/pipelines/topology';
import {
  ArtifactTaskKF,
  ExecutionStateKF,
  PipelineRunKF,
  PipelineTaskKF,
  TaskStateKF,
} from '#~/concepts/pipelines/kfTypes';
import useGetTaskById from '#~/concepts/pipelines/apiHooks/useGetTaskById';
import { isPipelineRunFinished } from '#~/concepts/pipelines/apiHooks/usePipelineRunById';
import { POLL_INTERVAL } from '#~/utilities/const';
import useIsMlflowPipelinesAvailable from '#~/concepts/mlflow/hooks/useIsMlflowPipelinesAvailable';
import { getMlflowExperimentId } from '#~/concepts/pipelines/content/tables/pipelineRun/utils';
import { renderDetailItems } from './utils';

const terminalTaskState = (state?: TaskStateKF): boolean =>
  state === TaskStateKF.SUCCEEDED ||
  state === TaskStateKF.FAILED ||
  state === TaskStateKF.SKIPPED ||
  state === TaskStateKF.CACHED;

/** Prefer a finished list record when the detail request failed and left an older snapshot. */
export const taskForInputOutput = (
  taskDetail: PipelineTaskKF | null | undefined,
  runtimeTask: PipelineTaskKF | undefined,
  taskError: Error | undefined,
): PipelineTaskKF | undefined => {
  if (taskError && runtimeTask && terminalTaskState(runtimeTask.state)) {
    return runtimeTask;
  }
  return taskDetail ?? runtimeTask;
};

enum PipelineRunNodeTab {
  INPUT_OUTPUT = 'inputoutput',
  DETAILS = 'details',
  VOLUMES = 'volumes',
  LOGS = 'logs',
}

type PipelineRunDrawerRightTabsProps = {
  task: PipelineTask;
  run?: PipelineRunKF | null;
  runtimeTask?: PipelineTaskKF;
  artifactTasks?: ArtifactTaskKF[];
  artifactTasksLoaded?: boolean;
  artifactTasksError?: Error;
};

const PipelineRunDrawerRightTabs: React.FC<PipelineRunDrawerRightTabsProps> = ({
  task,
  run,
  runtimeTask,
  artifactTasks,
  artifactTasksLoaded,
  artifactTasksError,
}) => {
  const { available: isMlflowAvailable } = useIsMlflowPipelinesAvailable();
  const hasNoInputsOutputs = !task.inputs && !task.outputs;
  const [selection, setSelection] = React.useState<string>(
    hasNoInputsOutputs ? PipelineRunNodeTab.DETAILS : PipelineRunNodeTab.INPUT_OUTPUT,
  );
  const { data: taskDetail, error: taskError } = useGetTaskById(
    run?.run_id,
    runtimeTask?.task_id,
    !run || isPipelineRunFinished(run) ? 0 : POLL_INTERVAL,
  );
  const ioTask = taskForInputOutput(taskDetail, runtimeTask, taskError);
  const isCachedTask =
    task.status?.state === ExecutionStateKF.CACHED || ioTask?.state === TaskStateKF.CACHED;
  const mlflowValue = ioTask?.status_metadata?.custom_properties?.['plugins.mlflow.run_id'];
  const mlflowRunId =
    isMlflowAvailable && typeof mlflowValue === 'string' ? mlflowValue : undefined;

  const mlflowExperimentId = isMlflowAvailable && run ? getMlflowExperimentId(run) : undefined;

  const tabs: Record<string, { title: string; isDisabled?: boolean; content: React.ReactNode }> = {
    [PipelineRunNodeTab.INPUT_OUTPUT]: {
      title: 'Input/Output',
      isDisabled: hasNoInputsOutputs,
      content: (
        <SelectedNodeInputOutputTab
          task={task}
          runtimeTask={ioTask}
          artifactTasks={artifactTasks}
          artifactTasksLoaded={artifactTasksLoaded}
          taskError={taskError ?? artifactTasksError}
        />
      ),
    },
    [PipelineRunNodeTab.DETAILS]: {
      title: 'Task details',
      content: (
        <SelectedNodeDetailsTab
          task={task}
          mlflowRunId={mlflowRunId}
          mlflowExperimentId={mlflowExperimentId}
        />
      ),
    },
    [PipelineRunNodeTab.VOLUMES]: {
      title: 'Volumes',
      isDisabled: !task.volumeMounts || task.volumeMounts.length === 0,
      content: renderDetailItems(
        (task.volumeMounts ?? []).map(({ name, mountPath }) => ({ key: mountPath, value: name })),
      ),
    },
    [PipelineRunNodeTab.LOGS]: {
      title: 'Logs',
      isDisabled: !task.status?.podName && !isCachedTask,
      content: <LogsTab task={task} isCached={isCachedTask} />,
    },
  };

  return (
    <>
      <Tabs
        activeKey={selection}
        mountOnEnter
        aria-label="Pipeline task details"
        onSelect={(_, tabKey) => setSelection(String(tabKey))}
      >
        {Object.entries(tabs).map(([tabName, { title, isDisabled }]) => (
          <Tab
            data-testid={`right-drawer-tab-${tabName}`}
            key={tabName}
            title={title}
            eventKey={tabName}
            tabContentId={tabName}
            isDisabled={isDisabled}
          />
        ))}
      </Tabs>
      {!tabs[selection].isDisabled && (
        <TabContent
          id={selection}
          eventKey={selection}
          activeKey={selection}
          style={{ flex: '1 1 auto' }}
        >
          <TabContentBody className="pf-v6-u-pl-sm pf-v6-u-pt-lg">
            {tabs[selection].content}
          </TabContentBody>
        </TabContent>
      )}
    </>
  );
};

export default PipelineRunDrawerRightTabs;
