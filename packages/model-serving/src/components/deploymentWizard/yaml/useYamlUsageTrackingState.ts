import React from 'react';
import type { ModelDeploymentWizardViewMode } from '../ModelDeploymentWizard';

const NO_YAML_USAGE = {
  /** Switching into YAML; opening the page already in YAML does not count. */
  yamlOpened: false,
  /** Typed, pasted or uploaded; not the form regenerating it or the read-only preview. */
  yamlEdited: false,
  /** Discarded YAML edits for the saved form inputs; only counts once there are edits. */
  yamlReverted: false,
};

type YamlUsageFlag = keyof typeof NO_YAML_USAGE;

type YamlUsageProperties = Record<YamlUsageFlag, boolean> & {
  finalViewMode: 'form' | 'yaml';
};

type YamlViewSession = {
  viewMode: ModelDeploymentWizardViewMode;
  isYAMLViewerEnabled: boolean;
};

export type YamlUsageTracking = {
  /**
   * Record a flag for what the user did, from the action's handler, or the session the wizard is
   * in, from `useYamlViewSession` on every render. Whether a flag counts is decided here.
   */
  mark: (flagOrSession: YamlUsageFlag | YamlViewSession) => void;
  /** `undefined` when there was no YAML view, so "could not use it" isn't "did not use it". */
  getProperties: () => YamlUsageProperties | undefined;
};

/** Outside a wizard: dropped rather than breaking the action. */
export const NO_YAML_USAGE_TRACKING: YamlUsageTracking = {
  mark: () => undefined,
  getProperties: () => undefined,
};

export const useYamlUsageTrackingState = (): YamlUsageTracking => {
  // Read only when the user acts, so neither needs to re-render
  const flags = React.useRef({ ...NO_YAML_USAGE });
  const session = React.useRef<YamlViewSession>();

  return React.useMemo(
    () => ({
      mark: (flagOrSession) => {
        if (typeof flagOrSession !== 'string') {
          session.current = flagOrSession;
          return;
        }
        // The read-only editor also reports a change when its content is replaced for it
        if (flagOrSession === 'yamlEdited' && session.current?.viewMode !== 'yaml-edit') {
          return;
        }
        // e.g. a deployment that opened straight in YAML and was never edited
        if (flagOrSession === 'yamlReverted' && !flags.current.yamlEdited) {
          return;
        }
        flags.current[flagOrSession] = true;
      },
      getProperties: () =>
        session.current?.isYAMLViewerEnabled
          ? {
              ...flags.current,
              finalViewMode: session.current.viewMode === 'form' ? 'form' : 'yaml',
            }
          : undefined,
    }),
    [],
  );
};
