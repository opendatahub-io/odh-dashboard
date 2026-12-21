import React, { type FC, type PropsWithChildren } from 'react';
import { usePageTracking } from '@odh-dashboard/analytics';
import type { TrackPageEvent } from '@odh-dashboard/analytics/types';
import {
  IntegrationsContext,
  type IntegrationsStatusContextType,
} from '@odh-dashboard/plugin-core/integrations';
import ToastNotificationProvider from '@odh-dashboard/ui-core/contexts/ToastNotificationProvider';
import { AnalyticsTrackingProvider } from '@odh-dashboard/analytics/react';
import { useLocation } from 'react-router-dom';
import AppBootstrapProvider from './AppBootstrapProvider';
import HardwareProfilesContextProvider from './HardwareProfilesContextProvider';
import HostApiProvider from './HostApiProvider';
import ProjectsContextProvider from './ProjectsContextProvider';
import RhaiiAreaProvider from './RhaiiAreaProvider';
import { useRhaiiTracking } from './useRhaiiTracking';
import TiltFixturesProvider from '../development/tilt/TiltFixturesProvider';

const integrationsContextValue: IntegrationsStatusContextType = {
  integrationStatus: {},
  loaded: true,
  error: undefined,
  refresh: () => Promise.resolve(undefined),
};

const RhaiiPageTracking: FC<{ trackPageEvent: TrackPageEvent }> = ({ trackPageEvent }) => {
  const { pathname } = useLocation();
  usePageTracking(pathname, trackPageEvent);
  return null;
};

const RhaiiAnalyticsProvider: FC<PropsWithChildren> = ({ children }) => {
  const { tracking, ready } = useRhaiiTracking();
  return (
    <AnalyticsTrackingProvider value={tracking}>
      {ready && <RhaiiPageTracking trackPageEvent={tracking.trackPageEvent} />}
      {children}
    </AnalyticsTrackingProvider>
  );
};

const RhaiiAppProvider: FC<PropsWithChildren> = ({ children }) => {
  const appContent =
    process.env.RHAII_TILT_FIXTURES === 'true' ? (
      <TiltFixturesProvider>{children}</TiltFixturesProvider>
    ) : (
      children
    );

  return (
    <IntegrationsContext.Provider value={integrationsContextValue}>
      <AppBootstrapProvider>
        <RhaiiAnalyticsProvider>
          <RhaiiAreaProvider>
            <HardwareProfilesContextProvider>
              <ProjectsContextProvider>
                <HostApiProvider>
                  <ToastNotificationProvider>{appContent}</ToastNotificationProvider>
                </HostApiProvider>
              </ProjectsContextProvider>
            </HardwareProfilesContextProvider>
          </RhaiiAreaProvider>
        </RhaiiAnalyticsProvider>
      </AppBootstrapProvider>
    </IntegrationsContext.Provider>
  );
};

export default RhaiiAppProvider;
