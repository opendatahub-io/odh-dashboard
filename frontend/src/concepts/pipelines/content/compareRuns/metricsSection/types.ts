import { ArtifactKF, PipelineRunKF } from '#~/concepts/pipelines/kfTypes';

/** One output artifact on a run, taken from the task's embedded Artifact resource. */
export type CompareArtifact = {
  id: string;
  run: PipelineRunKF;
  taskName: string;
  artifactKey: string;
  artifact: ArtifactKF;
};

export type CompareRunArtifacts = {
  run: PipelineRunKF;
  artifacts: CompareArtifact[];
};

/** Loaded compare metrics. Runs whose task list failed are named and omitted from `runs`. */
export type CompareRunArtifactsResult = {
  runs: CompareRunArtifacts[];
  failedRunIds: string[];
};
