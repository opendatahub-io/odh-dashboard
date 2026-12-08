import React from 'react';
import { MarkdownAndTitle } from '#~/concepts/pipelines/content/compareRuns/metricsSection/markdown/MarkdownCompare';
import { getCompareArtifactLabel } from '#~/concepts/pipelines/content/compareRuns/metricsSection/utils';
import { CompareRunArtifacts } from '#~/concepts/pipelines/content/compareRuns/metricsSection/types';
import { PipelineArtifactTypeKF, PipelineRunKF } from '#~/concepts/pipelines/kfTypes';
import { readBoundedText } from '#~/concepts/pipelines/content/pipelinesDetails/pipelineRun/artifacts/utils';
import { allSettledPromises } from '#~/utilities/allSettledPromises';
import { usePipelinesAPI } from '#~/concepts/pipelines/context';
import { PipelineAPIs } from '#~/concepts/pipelines/types';

const httpUrl = (value?: string): string | undefined =>
  value && (value.startsWith('https://') || value.startsWith('http://')) ? value : undefined;

const storageUrl = async (
  api: PipelineAPIs,
  artifactId: string,
  view: 'DOWNLOAD' | 'RENDER',
): Promise<string | undefined> => {
  try {
    const storage = await api.getArtifact({}, artifactId, view);
    return httpUrl(view === 'DOWNLOAD' ? storage.download_url : storage.render_url);
  } catch {
    return undefined;
  }
};

const useFetchMarkdownMaps = (
  documentArtifacts?: CompareRunArtifacts[],
): {
  configMap: Record<string, MarkdownAndTitle[]>;
  runMap: Record<string, PipelineRunKF>;
  configsLoaded: boolean;
} => {
  const { api } = usePipelinesAPI();
  const apiRef = React.useRef(api);
  apiRef.current = api;
  const [configMapBuilder, setConfigMapBuilder] = React.useState<
    Record<string, MarkdownAndTitle[]>
  >({});
  const [runMapBuilder, setRunMapBuilder] = React.useState<Record<string, PipelineRunKF>>({});

  const artifacts = React.useMemo(
    () => documentArtifacts?.flatMap((runArtifacts) => runArtifacts.artifacts) ?? [],
    [documentArtifacts],
  );

  const fetchDocumentPromises = React.useMemo(
    () =>
      artifacts.map(async (compareArtifact) => {
        const { artifact, run } = compareArtifact;

        let url: string | undefined;
        let markdownContent: string | undefined;
        if (artifact.type === PipelineArtifactTypeKF.MARKDOWN) {
          try {
            const downloadUrl = await storageUrl(apiRef.current, artifact.artifact_id, 'DOWNLOAD');
            if (downloadUrl) {
              const response = await fetch(downloadUrl);
              if (response.ok) {
                markdownContent = await readBoundedText(response);
              }
            }
          } catch {
            // Fall back to the render URL for an iframe, matching the previous compare view.
          }
          if (!markdownContent) {
            url = await storageUrl(apiRef.current, artifact.artifact_id, 'RENDER');
          }
        } else if (artifact.type === PipelineArtifactTypeKF.HTML) {
          url =
            (await storageUrl(apiRef.current, artifact.artifact_id, 'RENDER')) ??
            (await storageUrl(apiRef.current, artifact.artifact_id, 'DOWNLOAD'));
        }

        if (url === undefined && markdownContent === undefined) {
          return null;
        }
        return { run, compareArtifact, markdownContent, url };
      }),
    [artifacts],
  );
  const [settledPromises, setSettledPromises] = React.useState<typeof fetchDocumentPromises | null>(
    null,
  );
  // Compare the finished request with the current one during render. An effect that clears
  // a loaded flag runs too late and flashes the empty state.
  const configsLoaded = settledPromises === fetchDocumentPromises;

  React.useEffect(() => {
    let cancelled = false;

    allSettledPromises(fetchDocumentPromises).then(([successes]) => {
      if (cancelled) {
        return;
      }
      const nextRunMap: Record<string, PipelineRunKF> = {};
      const nextConfigMap: Record<string, MarkdownAndTitle[]> = {};
      successes.forEach((result) => {
        if (!result.value) {
          return;
        }
        const { url, markdownContent: mdContent, run, compareArtifact } = result.value;
        nextRunMap[run.run_id] = run;
        const config: MarkdownAndTitle = {
          title: getCompareArtifactLabel(compareArtifact),
          config: url ?? '',
          markdownContent: mdContent,
        };
        if (run.run_id in nextConfigMap) {
          nextConfigMap[run.run_id].push(config);
        } else {
          nextConfigMap[run.run_id] = [config];
        }
      });
      setRunMapBuilder(nextRunMap);
      setConfigMapBuilder(nextConfigMap);
      setSettledPromises(fetchDocumentPromises);
    });

    return () => {
      cancelled = true;
    };
  }, [fetchDocumentPromises]);

  return { configMap: configMapBuilder, runMap: runMapBuilder, configsLoaded };
};

export default useFetchMarkdownMaps;
