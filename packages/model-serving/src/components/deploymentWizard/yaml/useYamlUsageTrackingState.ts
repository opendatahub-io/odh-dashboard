import React from 'react';
import type { useYamlViewSession } from './useYamlViewSession';

/**
 * What a user did with YAML during one wizard session. Each flag starts false and latches:
 * `mark` sets it and nothing clears it.
 */
const NO_YAML_USAGE = {
  /** Switched into YAML at least once. Opening the page already in YAML does not count. */
  yamlOpened: false,
  /**
   * Typed, pasted or uploaded. Viewing YAML, or the form regenerating it, does not count, and
   * neither does anything in the read-only preview.
   */
  yamlEdited: false,
  /**
   * Discarded their YAML edits to go back to the saved form inputs. Choosing the saved inputs
   * with nothing edited does not count.
   */
  yamlReverted: false,
};

type YamlUsageFlag = keyof typeof NO_YAML_USAGE;

type YamlUsageProperties = Record<YamlUsageFlag, boolean> & {
  /** The view the user was in when the session ended */
  finalViewMode: 'form' | 'yaml';
};

export type YamlUsageTracking = {
  /**
   * Report that the user did this, from the handler of the action itself. It only counts when it
   * fits what the flag means, so callers don't check that themselves.
   */
  mark: (flag: YamlUsageFlag) => void;
  /**
   * Properties for the event that ends the session (submit or cancel). `undefined` when the user
   * had no YAML view to use, so "could not use it" is never reported as "did not use it".
   */
  getProperties: () => YamlUsageProperties | undefined;
};

/** For outside a wizard session: marks are dropped rather than breaking the action */
export const NO_YAML_USAGE_TRACKING: YamlUsageTracking = {
  mark: () => undefined,
  getProperties: () => undefined,
};

type YamlViewSession = Pick<
  ReturnType<typeof useYamlViewSession>,
  'viewMode' | 'isYAMLViewerEnabled'
>;

/**
 * Creates and holds one session's YAML usage. Only `DeploymentWizardTrackingProvider` calls it;
 * everything else reads it with `useDeploymentWizardTracking`.
 */
export const useYamlUsageTrackingState = ({
  viewMode,
  isYAMLViewerEnabled,
}: YamlViewSession): YamlUsageTracking => {
  // A ref: only read when the session ends, so marking never needs to re-render
  const flags = React.useRef({ ...NO_YAML_USAGE });

  return React.useMemo(
    () => ({
      mark: (flag) => {
        // The read-only editor also reports a change when its content is replaced for it
        if (flag === 'yamlEdited' && viewMode !== 'yaml-edit') {
          return;
        }
        // e.g. a deployment that opened straight in YAML and was never edited
        if (flag === 'yamlReverted' && !flags.current.yamlEdited) {
          return;
        }
        flags.current[flag] = true;
      },
      getProperties: () =>
        isYAMLViewerEnabled
          ? { ...flags.current, finalViewMode: viewMode === 'form' ? 'form' : 'yaml' }
          : undefined,
    }),
    [viewMode, isYAMLViewerEnabled],
  );
};
