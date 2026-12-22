export { initSegment, redHatSegmentEndpoints } from './initSegment';
export type { InitSegmentOptions, SegmentConnectionOptions } from './initSegment';
export { useSegmentSetup } from './useSegmentSetup';
export { useBufferedSegmentTracking } from './useBufferedSegmentTracking';
export { usePageTracking } from './usePageTracking';
export type { SegmentSetupOptions } from './useSegmentSetup';
export { createSegmentTracking } from './createSegmentTracking';
export type { SegmentTrackingOptions } from './createSegmentTracking';
export {
  fireTrackingEvent,
  firePageEvent,
  fireIdentifyEvent,
  identifySegmentSession,
  resolveTrackPageContext,
  computeAnonymousUserId,
  isSegmentReady,
  subscribeToSegmentReady,
  notifySegmentReady,
} from './segmentUtils';
export type { BaseTrackingEventProperties } from './segmentUtils';
