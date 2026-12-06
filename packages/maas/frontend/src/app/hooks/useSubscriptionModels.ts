import React from 'react';
import { useTrackEvent } from '@odh-dashboard/analytics/react';
import { TrackingOutcome } from '@odh-dashboard/analytics/types';
import {
  MaaSModelRefSummary,
  SubscriptionModelEntry,
  TokenRateLimit,
} from '~/app/types/subscriptions';
import {
  MaaSEvents,
  SubscriptionTokenLimitsConfiguredCancelProperties,
  SubscriptionTokenLimitsConfiguredSuccessProperties,
} from '~/app/types/event-tracking';

/** Returns the corrected edit-modal row index after deletions, or null if that row was removed. */
export const reindexAfterRemove = (
  targetIndex: number | null,
  removedIndices: number[],
): number | null => {
  if (targetIndex === null || removedIndices.length === 0) {
    return targetIndex;
  }
  if (removedIndices.includes(targetIndex)) {
    return null;
  }
  return targetIndex - removedIndices.filter((i) => i < targetIndex).length;
};

export const createUnlimitedSubscriptionModel = (
  modelRefSummary: MaaSModelRefSummary,
): SubscriptionModelEntry => ({
  modelRefSummary,
  tokenRateLimits: [],
  unlimited: true,
});

type UseSubscriptionModelsReturn = {
  models: SubscriptionModelEntry[];
  isAddModelsModalOpen: boolean;
  setIsAddModelsModalOpen: React.Dispatch<React.SetStateAction<boolean>>;
  editLimitsTarget: number | null;
  setEditLimitsTarget: React.Dispatch<React.SetStateAction<number | null>>;
  editingModel: SubscriptionModelEntry | null;
  allModelsHaveRateLimits: boolean;
  handleAddModels: (refs: MaaSModelRefSummary[]) => void;
  handleRemoveModel: (index: number) => void;
  handleRemoveModelsByRef: (refs: MaaSModelRefSummary[]) => void;
  handleSaveRateLimits: (rateLimits: TokenRateLimit[], unlimited: boolean) => void;
  handleCloseRateLimitsModal: () => void;
};

export const useSubscriptionModels = (
  initialModels: SubscriptionModelEntry[] = [],
): UseSubscriptionModelsReturn => {
  const [models, setModels] = React.useState<SubscriptionModelEntry[]>(initialModels);
  const [isAddModelsModalOpen, setIsAddModelsModalOpen] = React.useState(false);
  const [editLimitsTarget, setEditLimitsTarget] = React.useState<number | null>(null);
  const trackEvent = useTrackEvent();

  const allModelsHaveRateLimits = models.every(
    (m) => m.unlimited === true || m.tokenRateLimits.length > 0,
  );

  const editingModel = editLimitsTarget != null ? models[editLimitsTarget] : null;

  const handleAddModels = React.useCallback((selectedRefs: MaaSModelRefSummary[]) => {
    setModels((prev) => {
      const existingKeys = new Set(
        prev.map((m) => `${m.modelRefSummary.namespace}/${m.modelRefSummary.name}`),
      );
      const newEntries = selectedRefs
        .filter((ref) => !existingKeys.has(`${ref.namespace}/${ref.name}`))
        .map(createUnlimitedSubscriptionModel);
      return [...prev, ...newEntries];
    });
  }, []);

  const handleRemoveModel = React.useCallback((index: number) => {
    setModels((prev) => prev.filter((_, i) => i !== index));
    setEditLimitsTarget((current) => reindexAfterRemove(current, [index]));
  }, []);

  const handleRemoveModelsByRef = React.useCallback(
    (refs: MaaSModelRefSummary[]) => {
      const keysToRemove = new Set(refs.map((r) => `${r.namespace}/${r.name}`));
      const removedIndices = models.reduce<number[]>((acc, m, i) => {
        if (keysToRemove.has(`${m.modelRefSummary.namespace}/${m.modelRefSummary.name}`)) {
          acc.push(i);
        }
        return acc;
      }, []);
      setModels((prev) =>
        prev.filter(
          (m) => !keysToRemove.has(`${m.modelRefSummary.namespace}/${m.modelRefSummary.name}`),
        ),
      );
      setEditLimitsTarget((current) => reindexAfterRemove(current, removedIndices));
    },
    [models],
  );

  const handleSaveRateLimits = React.useCallback(
    (rateLimits: TokenRateLimit[], unlimited: boolean) => {
      trackEvent(MaaSEvents.SUBSCRIPTION_TOKEN_LIMITS_CONFIGURED, {
        outcome: TrackingOutcome.submit,
        limitCount: rateLimits.length,
      } satisfies SubscriptionTokenLimitsConfiguredSuccessProperties);
      if (editLimitsTarget == null) {
        return;
      }
      setModels((prev) =>
        prev.map((entry, i) =>
          i === editLimitsTarget ? { ...entry, tokenRateLimits: rateLimits, unlimited } : entry,
        ),
      );
      setEditLimitsTarget(null);
    },
    [editLimitsTarget, trackEvent],
  );

  const handleCloseRateLimitsModal = React.useCallback(() => {
    setEditLimitsTarget(null);
    trackEvent(MaaSEvents.SUBSCRIPTION_TOKEN_LIMITS_CONFIGURED, {
      outcome: TrackingOutcome.cancel,
    } satisfies SubscriptionTokenLimitsConfiguredCancelProperties);
  }, [trackEvent]);

  return {
    models,
    isAddModelsModalOpen,
    setIsAddModelsModalOpen,
    editLimitsTarget,
    setEditLimitsTarget,
    editingModel,
    allModelsHaveRateLimits,
    handleAddModels,
    handleRemoveModel,
    handleRemoveModelsByRef,
    handleSaveRateLimits,
    handleCloseRateLimitsModal,
  };
};
