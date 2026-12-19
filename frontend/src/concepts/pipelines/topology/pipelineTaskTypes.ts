import { WhenStatus } from '@patternfly/react-topology';
import type { VolumeMount } from '@odh-dashboard/k8s-core';
import {
  ArtifactKF,
  ArtifactStateKF,
  ExecutionStateKF,
  InputDefinitionParameterType,
  RuntimeStateKF,
} from '#~/concepts/pipelines/kfTypes';
import { Artifact } from '#~/third_party/mlmd';

export type PipelineTaskParam = {
  label: string;
  type: InputDefinitionParameterType;
  value?: string;
};

export type PipelineTaskArtifact = {
  label: string;
  type: string;
  value?: Artifact;
};

export type PipelineTaskStep = {
  image: string;
  args?: string[];
  command?: string[];
  volume?: {
    mountPath: string;
  };
};

export type PipelineTaskInputOutput = {
  artifacts?: PipelineTaskArtifact[];
  params?: PipelineTaskParam[];
};

export type PipelineTaskRunStatus = {
  startTime: string;
  completeTime?: string;
  podName?: string;
  state?: RuntimeStateKF | ExecutionStateKF | ArtifactStateKF;
  taskId?: string;
};

export type PipelineTask = {
  type: 'artifact' | 'task' | 'groupTask';
  name: string;
  steps?: PipelineTaskStep[];
  inputs?: PipelineTaskInputOutput;
  outputs?: PipelineTaskInputOutput;
  /** MLMD artifact. Present only while a caller still passes MLMD records into the graph. */
  metadata?: Artifact | undefined;
  /** Artifact resource from the task outputs. The run drawer prefers this over metadata. */
  resource?: ArtifactKF;
  /**
   * REST artifacts combined into `resource`. Set when one metrics output produced more than one artifact.
   */
  resources?: ArtifactKF[];
  /** Run Status */
  status?: PipelineTaskRunStatus;
  /** Volume Mounts */
  volumeMounts?: VolumeMount[];
  whenStatus?: WhenStatus;
  /** True when this node represents a sub-DAG (static or ParallelFor) that can be drilled into */
  isSubDag?: boolean;
  /** Number of ParallelFor iterations — present only on the ParallelFor group node */
  iterationCount?: number;
  /** PipelineTask id of this iteration. Hierarchy is parent_task_id / child_tasks. */
  iterationParentTaskId?: string;
  /** 0-based ParallelFor index. Combined with iterationTaskName to find the MLMD iteration. */
  iterationIndex?: number;
  /** Spec task name of the loop. MLMD stores it on the loop execution as task_name. */
  iterationTaskName?: string;
  /** MLMD execution id of this iteration. Distinguishes nested loops that share a name. */
  iterationExecutionId?: number;
};
