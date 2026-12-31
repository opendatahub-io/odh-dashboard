import * as React from 'react';
import {
  DrawerActions,
  DrawerCloseButton,
  DrawerHead,
  DrawerPanelBody,
  Flex,
  Popover,
  Title,
} from '@patternfly/react-core';
import { OutlinedQuestionCircleIcon } from '@patternfly/react-icons';
import { DashboardPopupIconButton } from '@odh-dashboard/ui-core';
import PipelineRunDrawerRightTabs from '#~/concepts/pipelines/content/pipelinesDetails/pipelineRun/PipelineRunDrawerRightTabs';
import './PipelineRunDrawer.scss';
import { PipelineTask } from '#~/concepts/pipelines/topology';
import { ArtifactTaskKF, PipelineRunKF, PipelineTaskKF } from '#~/concepts/pipelines/kfTypes';
import InlineTruncatedClipboardCopy from '#~/components/InlineTruncatedClipboardCopy';
import { ArtifactNodeDrawerContent } from './artifacts';

type PipelineRunDrawerRightContentProps = {
  task?: PipelineTask;
  run?: PipelineRunKF | null;
  runtimeTask?: PipelineTaskKF;
  artifactTasks?: ArtifactTaskKF[];
  artifactTasksLoaded?: boolean;
  artifactTasksError?: Error;
  upstreamTaskName?: string;
  onClose: () => void;
};

const PipelineRunDrawerRightContent: React.FC<PipelineRunDrawerRightContentProps> = ({
  task,
  run,
  runtimeTask,
  artifactTasks,
  artifactTasksLoaded,
  artifactTasksError,
  upstreamTaskName,
  onClose,
}) => {
  if (!task) {
    return null;
  }

  return (
    <>
      {task.type === 'artifact' ? (
        <ArtifactNodeDrawerContent
          upstreamTaskName={upstreamTaskName}
          task={task}
          onClose={onClose}
        />
      ) : (
        <>
          <DrawerHead>
            <Title
              headingLevel="h2"
              size="xl"
              tabIndex={-1}
              data-testid="pipeline-drawer-task-title"
            >
              {task.name}
            </Title>
            {task.status?.podName && (
              <Flex
                display={{ default: 'inlineFlex' }}
                spaceItems={{ default: 'spaceItemsXs' }}
                flexWrap={{ default: 'nowrap' }}
              >
                <InlineTruncatedClipboardCopy
                  testId="podname-copy"
                  textToCopy={task.status.podName}
                />
                <Popover bodyContent="This is the pod name of the run execution in OpenShift">
                  <DashboardPopupIconButton
                    icon={<OutlinedQuestionCircleIcon />}
                    aria-label="More info"
                  />
                </Popover>
              </Flex>
            )}
            <DrawerActions>
              <DrawerCloseButton onClick={onClose} />
            </DrawerActions>
          </DrawerHead>
          {/* TODO: Revert the custom classname once
          https://github.com/patternfly/patternfly-react/issues/11804 is resolved */}
          <DrawerPanelBody
            className="pipeline-run__drawer-panel-body pf-v6-u-p-sm"
            data-testid="pipeline-run-drawer-right-content"
          >
            <PipelineRunDrawerRightTabs
              task={task}
              run={run}
              runtimeTask={runtimeTask}
              artifactTasks={artifactTasks}
              artifactTasksLoaded={artifactTasksLoaded}
              artifactTasksError={artifactTasksError}
            />
          </DrawerPanelBody>
        </>
      )}
    </>
  );
};

export default PipelineRunDrawerRightContent;
