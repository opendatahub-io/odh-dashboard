import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useMatch } from 'react-router-dom';
import { usePluginStore } from '@openshift/dynamic-plugin-sdk';
import { SupportedArea } from '@odh-dashboard/plugin-core/areas';
import { useBootstrapState } from './AppBootstrapProvider';
import type { ServingCapabilities } from './fetchServingCapabilities';
import { DEPLOYMENT_WIZARD_ROUTE_PATTERN, DEPLOYMENTS_ROUTE_PATTERN } from '../routes';
import { isRecord } from '../utils/typeGuards';

const getEditPlatform = (state: unknown): keyof ServingCapabilities | undefined => {
  if (!isRecord(state) || !isRecord(state.existingDeployment)) {
    return undefined;
  }
  switch (state.existingDeployment.modelServingPlatformId) {
    case SupportedArea.K_SERVE:
      return 'kServe';
    case SupportedArea.LLMD_SERVING:
      return 'llmdServing';
    default:
      return undefined;
  }
};

export type ServingDiscoveryUpdate = {
  initialDiscoveryPending: boolean;
  wizardAvailability: 'available' | 'waiting' | 'unavailable';
  pending: boolean;
  applyNow?: () => void;
  protectDeploymentsView?: () => void;
};

export const useServingCapabilityUpdates = (): {
  appliedCapabilities: ServingCapabilities | undefined;
  discoveryUpdate: ServingDiscoveryUpdate;
} => {
  const { capabilities, initialDiscoveryPending, unverifiedPlatforms } = useBootstrapState();
  const pluginStore = usePluginStore();
  const { state } = useLocation();
  const wizard = useMatch(DEPLOYMENT_WIZARD_ROUTE_PATTERN);
  const deployments = useMatch(DEPLOYMENTS_ROUTE_PATTERN);
  const deploymentsPath = wizard ? undefined : deployments?.pathnameBase;
  const [appliedCapabilities, setAppliedCapabilities] = useState<ServingCapabilities>();
  const hasServingPlatform = appliedCapabilities?.kServe || appliedCapabilities?.llmdServing;
  const editPlatform = wizard ? getEditPlatform(state) : undefined;
  const canOpenWizard = editPlatform ? appliedCapabilities?.[editPlatform] : hasServingPlatform;
  // An edit waiting for its platform can accept discovery updates before the wizard mounts.
  const protectedView =
    (canOpenWizard ? wizard?.pathnameBase : undefined) ??
    (hasServingPlatform && !initialDiscoveryPending ? deploymentsPath : undefined);
  const previousProtectedView = useRef<string>();
  const interactedDeploymentsPath = useRef<string>();

  const protectDeploymentsView = useCallback(() => {
    interactedDeploymentsPath.current = deploymentsPath;
  }, [deploymentsPath]);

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

    if (interactedDeploymentsPath.current !== deploymentsPath) {
      interactedDeploymentsPath.current = undefined;
    }

    // Refreshing extensions can clear wizard inputs or remount the Deployments table.
    if (capabilitiesChanged && !stayedOnProtectedView && !interactedDeploymentsPath.current) {
      applyCapabilities();
    }
  }, [applyCapabilities, capabilitiesChanged, deploymentsPath, protectedView]);

  const pending = appliedCapabilities !== undefined && capabilitiesChanged;
  const applyNow = pending && !wizard ? applyCapabilities : undefined;
  const waitingForEditPlatform =
    editPlatform && (unverifiedPlatforms.includes(editPlatform) || capabilities[editPlatform]);
  const waitingForAnyPlatform = unverifiedPlatforms.length > 0 || pending;
  const waitingForPlatform =
    initialDiscoveryPending || (editPlatform ? waitingForEditPlatform : waitingForAnyPlatform);
  const wizardAvailability = canOpenWizard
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
      protectDeploymentsView: initialDiscoveryPending ? protectDeploymentsView : undefined,
    }),
    [initialDiscoveryPending, wizardAvailability, pending, applyNow, protectDeploymentsView],
  );

  return { appliedCapabilities, discoveryUpdate };
};
