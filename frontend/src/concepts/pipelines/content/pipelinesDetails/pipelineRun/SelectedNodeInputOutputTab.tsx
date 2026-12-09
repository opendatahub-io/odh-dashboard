import React from 'react';

import {
  DescriptionList,
  DescriptionListDescription,
  DescriptionListGroup,
  DescriptionListTerm,
  Flex,
  FlexItem,
  Spinner,
} from '@patternfly/react-core';
import { Link } from 'react-router-dom';

import TaskDetailsSection from '#~/concepts/pipelines/content/pipelinesDetails/taskDetails/TaskDetailsSection';
import TaskDetailsPrintKeyValues from '#~/concepts/pipelines/content/pipelinesDetails/taskDetails/TaskDetailsPrintKeyValues';
import { PipelineTask, PipelineTaskInputOutput } from '#~/concepts/pipelines/topology';
import {
  ArtifactKF,
  ArtifactTaskKF,
  IOArtifactKF,
  IOParameterKF,
  IOTypeKF,
  PipelineTaskKF,
} from '#~/concepts/pipelines/kfTypes';
import { NoValue } from '#~/components/NoValue';
import TaskDetailsPropertiesValueCode from '#~/concepts/pipelines/content/pipelinesDetails/taskDetails/TaskDetailsPropertiesValueCode';
import { usePipelinesAPI } from '#~/concepts/pipelines/context';
import { artifactsDetailsRoute } from '#~/routes/pipelines/artifacts';

type SelectedNodeInputOutputTabProps = {
  task: PipelineTask;
  runtimeTask?: PipelineTaskKF;
  artifactTasks?: ArtifactTaskKF[];
  artifactTasksLoaded?: boolean;
  taskError?: Error;
};

const EXECUTOR_LOGS_KEY = 'executor-logs';

const declaredArtifactKeys = (io?: PipelineTaskInputOutput): Set<string> =>
  new Set(
    (io?.artifacts ?? [])
      .map((artifact) => artifact.label)
      .filter((label) => label !== EXECUTOR_LOGS_KEY),
  );

const declaredArtifactGroups = (
  groups: IOArtifactKF[] | undefined,
  declared: Set<string>,
): IOArtifactKF[] =>
  (groups ?? []).filter(
    (group) => group.artifact_key !== EXECUTOR_LOGS_KEY && declared.has(group.artifact_key),
  );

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
        return <TaskDetailsPropertiesValueCode code={JSON.stringify(parsed, null, 2)} />;
      }
    } catch {
      return value;
    }
    return value;
  }
  return <TaskDetailsPropertiesValueCode code={JSON.stringify(value, null, 2)} />;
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

type ArtifactDetailItem = {
  label: string;
  value: React.ReactNode;
};

const artifactItemsFromTask = (groups: IOArtifactKF[] | undefined): ArtifactDetailItem[] =>
  (groups ?? []).flatMap((group) =>
    group.artifacts.map((artifact) => ({
      label: group.artifacts.length > 1 ? artifact.name || group.artifact_key : group.artifact_key,
      value: <ArtifactValue artifact={artifact} />,
    })),
  );

const artifactItemsFromLinks = (links: ArtifactTaskKF[]): ArtifactDetailItem[] =>
  links.map((link) => ({
    label: link.key || link.artifact_id,
    value: <LinkValue artifactId={link.artifact_id} label={link.key || link.artifact_id} />,
  }));

const embeddedArtifactKeys = (
  groups: IOArtifactKF[] | undefined,
  declared: Set<string>,
): Set<string> =>
  new Set(
    declaredArtifactGroups(groups, declared)
      .filter((group) => group.artifacts.length > 0)
      .map((group) => group.artifact_key),
  );

/**
 * Spec order. An embedded artifact wins for its key, then an artifact-task link.
 * After links have loaded, a declared artifact with neither still shows its name and type.
 */
const artifactItemsForDirection = (
  specArtifacts: PipelineTaskInputOutput['artifacts'],
  groups: IOArtifactKF[] | undefined,
  links: ArtifactTaskKF[],
  linksLoaded: boolean,
): ArtifactDetailItem[] => {
  const declaredList = (specArtifacts ?? []).filter(
    (artifact) => artifact.label !== EXECUTOR_LOGS_KEY,
  );
  const declared = new Set(declaredList.map((artifact) => artifact.label));
  const embeddedByKey = new Map(
    declaredArtifactGroups(groups, declared).map((group) => [group.artifact_key, group]),
  );
  const linksByKey = links.reduce<Map<string, ArtifactTaskKF[]>>((map, link) => {
    const key = link.key ?? '';
    if (!declared.has(key)) {
      return map;
    }
    const existing = map.get(key) ?? [];
    existing.push(link);
    map.set(key, existing);
    return map;
  }, new Map());

  return declaredList.flatMap((specArtifact): ArtifactDetailItem[] => {
    const group = embeddedByKey.get(specArtifact.label);
    if (group && group.artifacts.length > 0) {
      return artifactItemsFromTask([group]);
    }
    const keyLinks = linksByKey.get(specArtifact.label);
    if (keyLinks && keyLinks.length > 0) {
      return artifactItemsFromLinks(keyLinks);
    }
    if (!linksLoaded) {
      return [];
    }
    return [{ label: specArtifact.label, value: specArtifact.type }];
  });
};

const SelectedNodeInputOutputTab: React.FC<SelectedNodeInputOutputTabProps> = ({
  task,
  runtimeTask,
  artifactTasks = [],
  artifactTasksLoaded = true,
  taskError,
}) => {
  const declaredInputs = declaredArtifactKeys(task.inputs);
  const declaredOutputs = declaredArtifactKeys(task.outputs);
  const inputParameters = parameterItems(runtimeTask?.inputs?.parameters);
  const outputParameters = parameterItems(runtimeTask?.outputs?.parameters);
  const taskLinks = artifactTasks.filter(
    (link) => link.task_id === runtimeTask?.task_id && link.key !== EXECUTOR_LOGS_KEY,
  );
  const directionPending = (declared: Set<string>, groups: IOArtifactKF[] | undefined) =>
    !artifactTasksLoaded &&
    [...declared].some((key) => !embeddedArtifactKeys(groups, declared).has(key));
  const inputLinkPending = directionPending(declaredInputs, runtimeTask?.inputs?.artifacts);
  const outputLinkPending = directionPending(declaredOutputs, runtimeTask?.outputs?.artifacts);
  const inputArtifacts = artifactItemsForDirection(
    task.inputs?.artifacts,
    runtimeTask?.inputs?.artifacts,
    taskLinks.filter((link) => INPUT_TYPES.has(link.type)),
    artifactTasksLoaded,
  );
  const outputArtifacts = artifactItemsForDirection(
    task.outputs?.artifacts,
    runtimeTask?.outputs?.artifacts,
    taskLinks.filter((link) => !INPUT_TYPES.has(link.type)),
    artifactTasksLoaded,
  );
  const executionName = runtimeTask?.display_name || runtimeTask?.name;
  const specInputParameters = task.inputs?.params ?? [];
  const specOutputParameters = task.outputs?.params ?? [];

  return (
    <Flex direction={{ default: 'column' }} spaceItems={{ default: 'spaceItemsXl' }}>
      {taskError && <FlexItem data-testid="task-load-error">{taskError.message}</FlexItem>}
      {executionName && (
        <FlexItem data-testid="execution-name">
          <DescriptionList isHorizontal horizontalTermWidthModifier={{ default: '16ch' }}>
            <DescriptionListGroup>
              <DescriptionListTerm>Execution name</DescriptionListTerm>
              <DescriptionListDescription>{executionName}</DescriptionListDescription>
            </DescriptionListGroup>
          </DescriptionList>
        </FlexItem>
      )}
      {!runtimeTask && specInputParameters.length > 0 && (
        <FlexItem>
          <TaskDetailsSection title="Input parameters" testId="Input-parameters">
            <TaskDetailsPrintKeyValues
              items={specInputParameters.map((param) => ({
                label: param.label,
                value: param.value || param.type,
              }))}
            />
          </TaskDetailsSection>
        </FlexItem>
      )}
      {!runtimeTask && specOutputParameters.length > 0 && (
        <FlexItem>
          <TaskDetailsSection title="Output parameters" testId="Output-parameters">
            <TaskDetailsPrintKeyValues
              items={specOutputParameters.map((param) => ({
                label: param.label,
                value: param.value || param.type,
              }))}
            />
          </TaskDetailsSection>
        </FlexItem>
      )}
      {inputParameters.length > 0 && (
        <FlexItem>
          <TaskDetailsSection title="Input parameters" testId="Input-parameters">
            <TaskDetailsPrintKeyValues items={inputParameters} />
          </TaskDetailsSection>
        </FlexItem>
      )}
      {(inputArtifacts.length > 0 || inputLinkPending) && (
        <FlexItem>
          <TaskDetailsSection title="Input artifacts" testId="Input-artifacts">
            {inputArtifacts.length > 0 && <TaskDetailsPrintKeyValues items={inputArtifacts} />}
            {inputLinkPending && <Spinner size="md" aria-label="Loading input artifacts" />}
          </TaskDetailsSection>
        </FlexItem>
      )}
      {outputParameters.length > 0 && (
        <FlexItem>
          <TaskDetailsSection title="Output parameters" testId="Output-parameters">
            <TaskDetailsPrintKeyValues items={outputParameters} />
          </TaskDetailsSection>
        </FlexItem>
      )}
      {(outputArtifacts.length > 0 || outputLinkPending) && (
        <FlexItem>
          <TaskDetailsSection title="Output artifacts" testId="Output-artifacts">
            {outputArtifacts.length > 0 && <TaskDetailsPrintKeyValues items={outputArtifacts} />}
            {outputLinkPending && <Spinner size="md" aria-label="Loading output artifacts" />}
          </TaskDetailsSection>
        </FlexItem>
      )}
    </Flex>
  );
};

export default SelectedNodeInputOutputTab;
