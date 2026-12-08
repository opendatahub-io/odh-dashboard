import { PipelineRunKF } from '#~/concepts/pipelines/kfTypes';
import { ArtifactProperty } from '#~/concepts/pipelines/content/pipelinesDetails/pipelineRun/artifacts/types';

export type RunWithMetrics = PipelineRunKF & {
  metrics: ArtifactProperty[];
  /** True when a loaded task output records a registered model. */
  modelRegistered: boolean;
};

export type MlflowNestedRun = {
  taskName: string;
  mlflowRunId: string;
};
