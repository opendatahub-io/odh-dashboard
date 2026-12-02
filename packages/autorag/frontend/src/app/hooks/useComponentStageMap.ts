import { useQuery } from '@tanstack/react-query';
import * as z from 'zod';
import { useS3ListFilesQuery, useS3FileFetchers } from '@odh-dashboard/autox-core/ui/hooks';
import { useAutoragOutputDir } from '~/app/hooks/useAutoragOutputDir';
import type { PipelineRun } from '~/app/types';
import { isSafeS3PathSegment } from '~/app/utilities/utils';

/* eslint-disable camelcase */
const ComponentStageMapStageSchema = z
  .object({
    id: z.string(),
    description: z.string(),
    steps: z.array(z.string()).optional(),
    status: z.string().optional(),
    timestamp: z.string().optional(),
  })
  .catchall(z.unknown());

const ComponentStageMapComponentSchema = z
  .object({
    id: z.string(),
    description: z.string(),
    stages: z.array(ComponentStageMapStageSchema),
    started_at: z.string().optional(),
    completed_at: z.string().optional(),
    metadata: z.record(z.string(), z.unknown()).optional(),
  })
  .catchall(z.unknown());

export const ComponentStageMapSchema = z
  .object({
    pipeline_id: z.string(),
    description: z.string(),
    components: z.array(ComponentStageMapComponentSchema),
    kfp_run_id: z.string(),
    published_at: z.string(),
  })
  .catchall(z.unknown());

export type ComponentStageMapStage = z.infer<typeof ComponentStageMapStageSchema>;
export type ComponentStageMapComponent = z.infer<typeof ComponentStageMapComponentSchema>;
export type ComponentStageMap = z.infer<typeof ComponentStageMapSchema>;
/* eslint-enable camelcase */

type UseComponentStageMapReturn = {
  componentStageMap?: ComponentStageMap;
  isLoading: boolean;
  isError: boolean;
  error: Error | undefined;
};

const TASK_ID = 'publish-component-stage-map';

export function resolveComponentStageMapJsonPath(
  prefixes: { prefix: string }[],
  parentPrefix: string,
): string | undefined {
  const expectedPrefix = `${parentPrefix.replace(/\/+$/, '')}/`;
  const validPrefixes = prefixes.filter(({ prefix }) => {
    if (!prefix.startsWith(expectedPrefix) || !prefix.endsWith('/')) {
      return false;
    }
    const relativeParts = prefix.slice(expectedPrefix.length).split('/').filter(Boolean);
    return (
      relativeParts.length === 0 ||
      (relativeParts.length === 1 && isSafeS3PathSegment(relativeParts[0]))
    );
  });

  return validPrefixes.length === 1
    ? `${validPrefixes[0].prefix}component_stage_map/component_stage_map.json`
    : undefined;
}

export function isTaskSucceeded(pipelineRun?: PipelineRun): boolean {
  const task = pipelineRun?.run_details?.task_details?.find(
    (td) => td.display_name === TASK_ID || td.task_id === TASK_ID,
  );
  return task?.state === 'SUCCEEDED';
}

export function useComponentStageMap(
  runId?: string,
  namespace?: string,
  pipelineRun?: PipelineRun,
): UseComponentStageMapReturn {
  const { fetchS3Json } = useS3FileFetchers();
  const { rootDir } = useAutoragOutputDir(pipelineRun);

  const taskSucceeded = isTaskSucceeded(pipelineRun);

  const s3Prefix =
    taskSucceeded && isSafeS3PathSegment(runId) && pipelineRun?.run_id === runId
      ? `${rootDir}/${runId}/${TASK_ID}`
      : undefined;

  const {
    data: s3Files,
    isLoading: isS3Loading,
    isError: isS3Error,
  } = useS3ListFilesQuery(namespace, s3Prefix);

  // Discover the nondeterministic ID directory
  const stageMapJsonPath = s3Prefix
    ? resolveComponentStageMapJsonPath(s3Files?.common_prefixes ?? [], s3Prefix)
    : undefined;

  const {
    data: componentStageMap,
    isLoading: isJsonLoading,
    isError: isJsonError,
    error: jsonError,
  } = useQuery<ComponentStageMap>({
    queryKey: ['autorag', 'componentStageMap', namespace, stageMapJsonPath],
    queryFn: async ({ signal }) => {
      if (!namespace || !stageMapJsonPath) {
        throw new Error('namespace and path are required');
      }
      return fetchS3Json(namespace, stageMapJsonPath, {
        signal,
        schema: ComponentStageMapSchema,
      });
    },
    enabled: Boolean(namespace && stageMapJsonPath),
    retry: false,
  });

  const isLoading = (taskSucceeded && isS3Loading) || isJsonLoading;
  const isError = isS3Error || isJsonError;
  const error = isError
    ? isS3Error
      ? new Error('Failed to list component stage map directory')
      : jsonError instanceof Error
        ? jsonError
        : undefined
    : undefined;

  return { componentStageMap, isLoading, isError, error };
}
