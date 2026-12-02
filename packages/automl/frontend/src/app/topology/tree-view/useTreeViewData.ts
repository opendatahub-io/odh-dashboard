import * as React from 'react';
import type { AutomlModel } from '~/app/context/AutomlResultsContext';
import type { PipelineNodeModelExpanded } from '~/app/types/topology';
import { computeRankMap, resolveModelRecordKey } from '~/app/utilities/utils';
import type { PipelineVisualizationData } from './types';

/**
 * Converts AutoML results context data into tree view visualization data.
 */
export const useTreeViewData = (
  models?: Record<string, AutomlModel> | null,
  stageMapNodes?: PipelineNodeModelExpanded[],
  rankOneModelKey?: string,
  taskType?: string,
  evalMetric?: string,
  providedModelRanks?: Record<string, number>,
): PipelineVisualizationData =>
  React.useMemo(() => {
    const safeModels: Record<string, AutomlModel | null | undefined> = models ?? {};
    const selectedModel =
      rankOneModelKey &&
      (Object.hasOwn(safeModels, rankOneModelKey) && safeModels[rankOneModelKey] != null
        ? rankOneModelKey
        : resolveModelRecordKey(safeModels, rankOneModelKey));

    const selectedRecord = selectedModel ? safeModels[selectedModel] : undefined;
    const winnerModelLabel =
      selectedRecord != null && typeof selectedRecord.name === 'string'
        ? selectedRecord.name
        : undefined;
    const computedModelRanks =
      providedModelRanks ?? computeRankMap(safeModels, taskType ?? '', evalMetric);
    // Keep topology aliases deterministic even when every fallback metric is
    // unrankable; this is display metadata only and does not create a winner.
    const modelRanks =
      Object.keys(computedModelRanks).length > 0
        ? { ...computedModelRanks }
        : Object.fromEntries(
            Object.entries(safeModels)
              .toSorted(([keyA, modelA], [keyB, modelB]) => {
                if (modelA == null && modelB != null) {
                  return 1;
                }
                if (modelA != null && modelB == null) {
                  return -1;
                }
                return keyA < keyB ? -1 : keyA > keyB ? 1 : 0;
              })
              .map(([key]) => key)
              .map((key, index) => [key, index + 1]),
          );
    const modelRanksAreSynthetic =
      Object.keys(computedModelRanks).length === 0 && Object.keys(safeModels).length > 0;
    const modelKeysByName = new Map<string, string[]>();
    for (const [modelKey, model] of Object.entries(safeModels)) {
      if (model == null) {
        continue;
      }
      const modelName = model.name;
      if (typeof modelName === 'string' && modelName.trim().length > 0) {
        modelKeysByName.set(modelName, [...(modelKeysByName.get(modelName) ?? []), modelKey]);
      }
    }
    for (const [modelName, modelKeys] of modelKeysByName) {
      if (modelKeys.length === 1 && !Object.hasOwn(modelRanks, modelName)) {
        modelRanks[modelName] = modelRanks[modelKeys[0]];
      }
    }

    return {
      selectedModel,
      winnerModelLabel,
      stageMapNodes,
      modelRanks,
      modelRanksAreSynthetic,
    };
  }, [models, stageMapNodes, rankOneModelKey, taskType, evalMetric, providedModelRanks]);
