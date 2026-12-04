import React from 'react';
import { MarkdownAndTitle } from '#~/concepts/pipelines/content/compareRuns/metricsSection/markdown/MarkdownCompare';
import { getCompareArtifactLabel } from '#~/concepts/pipelines/content/compareRuns/metricsSection/utils';
import { CompareRunArtifacts } from '#~/concepts/pipelines/content/compareRuns/metricsSection/types';
import { PipelineArtifactTypeKF, PipelineRunKF } from '#~/concepts/pipelines/kfTypes';
import { readBoundedText } from '#~/concepts/pipelines/content/pipelinesDetails/pipelineRun/artifacts/utils';
import { allSettledPromises } from '#~/utilities/allSettledPromises';
import {
  documentText,
  httpUri,
} from '#~/concepts/pipelines/content/compareRuns/metricsSection/compareArtifacts';

const useFetchMarkdownMaps = (
  documentArtifacts?: CompareRunArtifacts[],
): {
  configMap: Record<string, MarkdownAndTitle[]>;
  runMap: Record<string, PipelineRunKF>;
  configsLoaded: boolean;
} => {
  const [configsLoaded, setConfigsLoaded] = React.useState(false);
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
        const storedText = documentText(artifact);
        if (storedText && artifact.type === PipelineArtifactTypeKF.MARKDOWN) {
          return { run, compareArtifact, markdownContent: storedText, url: undefined };
        }

        const url = httpUri(artifact.uri);
        if (artifact.type === PipelineArtifactTypeKF.MARKDOWN && url) {
          try {
            const response = await fetch(url);
            if (response.ok) {
              const markdownContent = await readBoundedText(response);
              if (markdownContent) {
                return { run, compareArtifact, markdownContent, url: undefined };
              }
            }
          } catch {
            // The URL can still be shown in an iframe.
          }
          return { run, compareArtifact, markdownContent: undefined, url };
        }

        if (artifact.type === PipelineArtifactTypeKF.HTML && url) {
          return { run, compareArtifact, markdownContent: undefined, url };
        }
        if (storedText) {
          return { run, compareArtifact, markdownContent: storedText, url: undefined };
        }
        return null;
      }),
    [artifacts],
  );

  React.useEffect(() => {
    let cancelled = false;
    setConfigsLoaded(false);
    setConfigMapBuilder({});
    setRunMapBuilder({});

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
      setConfigsLoaded(true);
    });

    return () => {
      cancelled = true;
    };
  }, [fetchDocumentPromises]);

  return { configMap: configMapBuilder, runMap: runMapBuilder, configsLoaded };
};

export default useFetchMarkdownMaps;
