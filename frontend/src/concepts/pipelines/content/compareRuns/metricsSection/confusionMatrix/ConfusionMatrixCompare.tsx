import * as React from 'react';
import { Bullseye, Divider, Flex, FlexItem, Spinner } from '@patternfly/react-core';
import { PipelineRunKF } from '#~/concepts/pipelines/kfTypes';
import { CompareRunArtifacts } from '#~/concepts/pipelines/content/compareRuns/metricsSection/types';
import {
  flattenCompareArtifacts,
  getCompareArtifactLabel,
} from '#~/concepts/pipelines/content/compareRuns/metricsSection/utils';
import { CompareRunsEmptyState } from '#~/concepts/pipelines/content/compareRuns/CompareRunsEmptyState';
import { PipelineRunArtifactSelect } from '#~/concepts/pipelines/content/compareRuns/metricsSection/PipelineRunArtifactSelect';
import { ConfusionMatrixConfig } from '#~/concepts/pipelines/content/artifacts/charts/confusionMatrix/types';
import { buildConfusionMatrixConfig } from '#~/concepts/pipelines/content/artifacts/charts/confusionMatrix/utils';
import ConfusionMatrix from '#~/concepts/pipelines/content/artifacts/charts/confusionMatrix/ConfusionMatrix';
import { CompareRunsNoMetrics } from '#~/concepts/pipelines/content/compareRuns/CompareRunsNoMetrics';
import { confusionMatrixValue } from '#~/concepts/pipelines/content/pipelinesDetails/pipelineRun/artifacts/classificationMetadata';
import { isConfusionMatrix } from './utils';
import { ConfusionMatrixConfigAndTitle } from './types';

type ConfusionMatrixCompareProps = {
  runArtifacts?: CompareRunArtifacts[];
  isLoaded: boolean;
  isEmpty: boolean;
};

const ConfusionMatrixCompare: React.FC<ConfusionMatrixCompareProps> = ({
  runArtifacts,
  isLoaded,
  isEmpty,
}) => {
  const [expandedGraph, setExpandedGraph] = React.useState<
    ConfusionMatrixConfigAndTitle | undefined
  >(undefined);

  const compareArtifacts = React.useMemo(
    () => (runArtifacts ? flattenCompareArtifacts(runArtifacts) : []),
    [runArtifacts],
  );

  const { configMap, runMap } = React.useMemo(
    () =>
      compareArtifacts.reduce<{
        runMap: Record<string, PipelineRunKF>;
        configMap: Record<string, { title: string; config: ConfusionMatrixConfig }[]>;
      }>(
        (acc, compareArtifact) => {
          const confusionMatrixData = confusionMatrixValue(
            compareArtifact.artifact.metadata?.confusionMatrix,
          );
          if (isConfusionMatrix(confusionMatrixData)) {
            const runId = compareArtifact.run.run_id;
            const metric = {
              title: getCompareArtifactLabel(compareArtifact),
              config: buildConfusionMatrixConfig(confusionMatrixData),
            };

            acc.runMap[runId] = compareArtifact.run;
            if (runId in acc.configMap) {
              acc.configMap[runId].push(metric);
            } else {
              acc.configMap[runId] = [metric];
            }
          }

          return acc;
        },
        { runMap: {}, configMap: {} },
      ),
    [compareArtifacts],
  );

  if (!isLoaded) {
    return (
      <Bullseye>
        <Spinner />
      </Bullseye>
    );
  }

  if (isEmpty) {
    return <CompareRunsEmptyState data-testid="compare-runs-confusion-matrix-empty-state" />;
  }
  if (Object.keys(configMap).length === 0) {
    return <CompareRunsNoMetrics data-testid="compare-runs-confusion-matrix-no-data-state" />;
  }

  return (
    <div style={{ overflowX: 'auto' }}>
      {expandedGraph ? (
        <Bullseye data-testid="compare-runs-confusion-matrix-expanded-graph">
          <PipelineRunArtifactSelect
            data={[expandedGraph]}
            setExpandedGraph={(config) => setExpandedGraph(config)}
            expandedGraph={expandedGraph}
            renderArtifact={(config) => <ConfusionMatrix size={150} config={config.config} />}
          />
        </Bullseye>
      ) : (
        <Flex flexWrap={{ default: 'nowrap' }}>
          {Object.entries(configMap).map(([runId, matrixData]) => (
            <React.Fragment key={runId}>
              <FlexItem data-testid={`compare-runs-confusion-matrix-${runId}`}>
                <PipelineRunArtifactSelect
                  run={runMap[runId]}
                  data={matrixData}
                  setExpandedGraph={(config) => setExpandedGraph(config)}
                  expandedGraph={expandedGraph}
                  renderArtifact={(config) => <ConfusionMatrix size={125} config={config.config} />}
                />
              </FlexItem>
              <Divider
                orientation={{
                  default: 'vertical',
                }}
              />
            </React.Fragment>
          ))}
        </Flex>
      )}
    </div>
  );
};
export default ConfusionMatrixCompare;
