import React from 'react';

import { Flex, FlexItem } from '@patternfly/react-core';
import { Link } from 'react-router-dom';

import TaskDetailsSection from '#~/concepts/pipelines/content/pipelinesDetails/taskDetails/TaskDetailsSection';
import TaskDetailsPrintKeyValues from '#~/concepts/pipelines/content/pipelinesDetails/taskDetails/TaskDetailsPrintKeyValues';
import { PipelineTask } from '#~/concepts/pipelines/topology';
import {
  ArtifactKF,
  ArtifactTaskKF,
  IOArtifactKF,
  IOParameterKF,
  IOTypeKF,
  PipelineTaskKF,
} from '#~/concepts/pipelines/kfTypes';
import { NoValue } from '#~/components/NoValue';
import { ExecutionDetailsPropertiesValueCode } from '#~/pages/pipelines/global/experiments/executions/details/ExecutionDetailsPropertiesValue';
import { usePipelinesAPI } from '#~/concepts/pipelines/context';
import { artifactsDetailsRoute } from '#~/routes/pipelines/artifacts';

type SelectedNodeInputOutputTabProps = {
  task: PipelineTask;
  runtimeTask?: PipelineTaskKF;
  artifactTasks?: ArtifactTaskKF[];
  taskError?: Error;
};

const INPUT_TYPES = new Set<IOTypeKF>([
  IOTypeKF.COMPONENT_DEFAULT_INPUT,
  IOTypeKF.TASK_OUTPUT_INPUT,
  IOTypeKF.COMPONENT_INPUT,
  IOTypeKF.RUNTIME_VALUE_INPUT,
  IOTypeKF.COLLECTED_INPUTS,
  IOTypeKF.ITERATOR_INPUT,
  IOTypeKF.ITERATOR_INPUT_RAW,
]);

const formatParameterValue = (value: unknown): React.ReactNode => {
  if (value == null || value === '') {
    return <NoValue />;
  }
  if (typeof value === 'boolean') {
    return value ? 'True' : 'False';
  }
  if (typeof value === 'number') {
    return String(value);
  }
  if (typeof value === 'string') {
    try {
      const parsed: unknown = JSON.parse(value);
      if (typeof parsed === 'number' || parsed == null) {
        return value;
      }
      if (typeof parsed === 'object') {
        return <ExecutionDetailsPropertiesValueCode code={JSON.stringify(parsed, null, 2)} />;
      }
    } catch {
      return value;
    }
    return value;
  }
  return <ExecutionDetailsPropertiesValueCode code={JSON.stringify(value, null, 2)} />;
};

const parameterItems = (parameters: IOParameterKF[] | undefined) =>
  (parameters ?? []).map((parameter) => ({
    label: parameter.parameter_key,
    value: formatParameterValue(parameter.value),
  }));

const ArtifactValue: React.FC<{ artifact: ArtifactKF }> = ({ artifact }) => {
  const { namespace } = usePipelinesAPI();
  return (
    <Link to={artifactsDetailsRoute(namespace, artifact.artifact_id)}>
      {artifact.uri || artifact.name || artifact.artifact_id}
    </Link>
  );
};

const LinkValue: React.FC<{ artifactId: string; label: string }> = ({ artifactId, label }) => {
  const { namespace } = usePipelinesAPI();
  return <Link to={artifactsDetailsRoute(namespace, artifactId)}>{label}</Link>;
};

const artifactItemsFromTask = (groups: IOArtifactKF[] | undefined) =>
  (groups ?? []).map((group) => ({
    label: group.artifact_key,
    value:
      group.artifacts.length > 0 ? <ArtifactValue artifact={group.artifacts[0]} /> : <NoValue />,
  }));

const artifactItemsFromLinks = (links: ArtifactTaskKF[]) =>
  links.map((link) => ({
    label: link.key || link.artifact_id,
    value: <LinkValue artifactId={link.artifact_id} label={link.key || link.artifact_id} />,
  }));

const SelectedNodeInputOutputTab: React.FC<SelectedNodeInputOutputTabProps> = ({
  task,
  runtimeTask,
  artifactTasks = [],
  taskError,
}) => {
  const inputParameters = parameterItems(runtimeTask?.inputs?.parameters);
  const outputParameters = parameterItems(runtimeTask?.outputs?.parameters);
  const embeddedInputs = artifactItemsFromTask(runtimeTask?.inputs?.artifacts);
  const embeddedOutputs = artifactItemsFromTask(runtimeTask?.outputs?.artifacts);
  const taskLinks = artifactTasks.filter((link) => link.task_id === runtimeTask?.task_id);
  const inputArtifacts =
    embeddedInputs.length > 0
      ? embeddedInputs
      : artifactItemsFromLinks(taskLinks.filter((link) => INPUT_TYPES.has(link.type)));
  const outputArtifacts =
    embeddedOutputs.length > 0
      ? embeddedOutputs
      : artifactItemsFromLinks(taskLinks.filter((link) => !INPUT_TYPES.has(link.type)));
  const specParameters = task.inputs?.params ?? task.outputs?.params;

  return (
    <Flex direction={{ default: 'column' }} spaceItems={{ default: 'spaceItemsXl' }}>
      {taskError && <FlexItem data-testid="task-load-error">{taskError.message}</FlexItem>}
      {!runtimeTask && specParameters && specParameters.length > 0 && (
        <FlexItem>
          <TaskDetailsSection title="Parameters">
            <TaskDetailsPrintKeyValues
              items={specParameters.map((param) => ({
                label: param.label,
                value: param.value || param.type,
              }))}
            />
          </TaskDetailsSection>
        </FlexItem>
      )}
      {inputParameters.length > 0 && (
        <FlexItem>
          <TaskDetailsSection title="Input parameters">
            <TaskDetailsPrintKeyValues items={inputParameters} />
          </TaskDetailsSection>
        </FlexItem>
      )}
      {inputArtifacts.length > 0 && (
        <FlexItem>
          <TaskDetailsSection title="Input artifacts">
            <TaskDetailsPrintKeyValues items={inputArtifacts} />
          </TaskDetailsSection>
        </FlexItem>
      )}
      {outputParameters.length > 0 && (
        <FlexItem>
          <TaskDetailsSection title="Output parameters">
            <TaskDetailsPrintKeyValues items={outputParameters} />
          </TaskDetailsSection>
        </FlexItem>
      )}
      {outputArtifacts.length > 0 && (
        <FlexItem>
          <TaskDetailsSection title="Output artifacts">
            <TaskDetailsPrintKeyValues items={outputArtifacts} />
          </TaskDetailsSection>
        </FlexItem>
      )}
    </Flex>
  );
};

export default SelectedNodeInputOutputTab;
