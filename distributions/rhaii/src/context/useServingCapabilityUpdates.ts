import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useMatch } from 'react-router-dom';
import { usePluginStore } from '@openshift/dynamic-plugin-sdk';
import { SupportedArea } from '@odh-dashboard/plugin-core/areas';
import { useBootstrapState } from './AppBootstrapProvider';
import type { ServingCapabilities } from './fetchServingCapabilities';
import { DEPLOYMENT_WIZARD_ROUTE_PATTERN, DEPLOYMENTS_ROUTE_PATTERN } from '../routes';

export type ServingDiscoveryUpdate = {
  initialDiscoveryPending: boolean;
  wizardAvailability: 'available' | 'waiting' | 'unavailable';
  pending: boolean;
  applyNow?: () => void;
};

export const useServingCapabilityUpdates = (): {
  appliedCapabilities: ServingCapabilities | undefined;
  discoveryUpdate: ServingDiscoveryUpdate;
} => {
  const { capabilities, initialDiscoveryPending, unverifiedPlatforms } = useBootstrapState();
  const pluginStore = usePluginStore();
  const wizard = useMatch(DEPLOYMENT_WIZARD_ROUTE_PATTERN);
  const deployments = useMatch(DEPLOYMENTS_ROUTE_PATTERN);
  const [appliedCapabilities, setAppliedCapabilities] = useState<ServingCapabilities>();
  const hasServingPlatform = appliedCapabilities?.kServe || appliedCapabilities?.llmdServing;
  // A view without a serving platform can accept the first one immediately.
  const protectedView = hasServingPlatform
    ? wizard?.pathnameBase ?? deployments?.pathnameBase
    : undefined;
  const previousProtectedView = useRef<string>();

  const applyCapabilities = useCallback(() => {
    pluginStore.setFeatureFlags({
      [SupportedArea.K_SERVE]: capabilities.kServe,
      [SupportedArea.LLMD_SERVING]: capabilities.llmdServing,
    });
    setAppliedCapabilities(capabilities);
  }, [pluginStore, capabilities]);

  const kServeAvailabilityChanged = appliedCapabilities?.kServe !== capabilities.kServe;
  const llmdAvailabilityChanged = appliedCapabilities?.llmdServing !== capabilities.llmdServing;
  const capabilitiesChanged = kServeAvailabilityChanged || llmdAvailabilityChanged;

  useLayoutEffect(() => {
    const isProtectedView = protectedView !== undefined;
    const stayedOnProtectedView =
      isProtectedView && previousProtectedView.current === protectedView;
    previousProtectedView.current = protectedView;

    // Refreshing extensions can clear wizard inputs or remount the Deployments table.
    if (capabilitiesChanged && !stayedOnProtectedView) {
      applyCapabilities();
    }
  }, [applyCapabilities, capabilitiesChanged, protectedView]);

  const pending = appliedCapabilities !== undefined && capabilitiesChanged;
  const applyNow = pending && !wizard ? applyCapabilities : undefined;
  const waitingForPlatform = initialDiscoveryPending || unverifiedPlatforms.length > 0 || pending;
  const wizardAvailability = hasServingPlatform
    ? 'available'
    : waitingForPlatform
    ? 'waiting'
    : 'unavailable';
  const discoveryUpdate = useMemo<ServingDiscoveryUpdate>(
    () => ({
      initialDiscoveryPending,
      wizardAvailability,
      pending,
      applyNow,
    }),
    [initialDiscoveryPending, wizardAvailability, pending, applyNow],
  );

  return { appliedCapabilities, discoveryUpdate };
};
