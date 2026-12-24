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

/**
 * Loaded compare metrics.
 * `failedRunIds` are runs whose task list failed; they are omitted from `runs`.
 * `partialRunIds` are runs that loaded, but an artifact link or artifact fetch failed.
 */
export type CompareRunArtifactsResult = {
  runs: CompareRunArtifacts[];
  failedRunIds: string[];
  partialRunIds: string[];
};
