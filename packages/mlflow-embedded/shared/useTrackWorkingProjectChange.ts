import React from 'react';
import type { TrackEvent } from '@odh-dashboard/analytics/types';

export type TrackWorkingProjectChangeOptions = {
  projectName?: string;
  enabled: boolean;
  trackEvent: TrackEvent;
  eventName: string;
  getEventProperties: (
    projectName: string,
  ) => Record<string, string | number | boolean | null | undefined>;
};

/** Tracks UPS project changes without emitting on initial render or transient invalid routes. */
export const useTrackWorkingProjectChange = ({
  projectName,
  enabled,
  trackEvent,
  eventName,
  getEventProperties,
}: TrackWorkingProjectChangeOptions): void => {
  const previousProjectRef = React.useRef<string>();

  React.useEffect(() => {
    if (!enabled) {
      previousProjectRef.current = undefined;
      return;
    }

    if (!projectName) {
      return;
    }

    if (previousProjectRef.current && previousProjectRef.current !== projectName) {
      trackEvent(eventName, getEventProperties(projectName));
    }

    previousProjectRef.current = projectName;
  }, [enabled, eventName, getEventProperties, projectName, trackEvent]);
};
