import * as React from 'react';
import { useLocation } from 'react-router-dom';
import { useTrackEvent } from '@odh-dashboard/analytics/react';
import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import { useAccessAllowed } from '@odh-dashboard/internal/concepts/userSSAR/useAccessAllowed';
import { verbModelAccess } from '@odh-dashboard/internal/concepts/userSSAR/utils';
import { ClusterQueueModel } from '@odh-dashboard/k8s-core/api/models';
import { ApplicationsPage } from '@odh-dashboard/ui-core';
import {
  Button,
  Card,
  CardBody,
  Content,
  Flex,
  FlexItem,
  PageGroup,
  PageSection,
  Stack,
  StackItem,
  Tab,
  TabContent,
  Tabs,
  TabTitleText,
  Title,
  Tooltip,
} from '@patternfly/react-core';
import { SyncAltIcon } from '@patternfly/react-icons';
import { relativeTime } from '@odh-dashboard/internal/utilities/time';
import {
  INFRASTRUCTURE_PAGE_DESCRIPTION,
  INFRASTRUCTURE_WORKLOADS_PAGE_DESCRIPTION,
  INFRASTRUCTURE_SECTIONS,
  INFRASTRUCTURE_TABS,
  getDefaultInfrastructureTab,
  getVisibleInfrastructureTabs,
  type InfrastructureTabId,
} from '../const';
import InfrastructureKueueHelpLink from '../components/InfrastructureKueueHelpLink';
import InfrastructureWorkloadsSection, {
  type InfrastructureWorkloadsRefreshState,
} from '../components/InfrastructureWorkloadsSection';
import {
  GPUAAS_EVENTS,
  QUOTA_USAGE_INTERACTION_TYPES,
  type PageViewedProperties,
  type QuotaUsageTabViewedProperties,
} from '../tracking/gpuaasTrackingConstants';
import ClusterSummaryCards from '../components/ClusterSummaryCards';
import HardwareUsageSection from '../components/HardwareUsageSection';
import BorrowingLendingSection from '../components/BorrowingLendingSection';
import QuotaUsageSection from '../components/QuotaUsageSection';
import useInfrastructureMetrics from '../hooks/useInfrastructureMetrics';
import useQuotaHierarchy from '../hooks/useQuotaHierarchy';
import type { QuotaTreeNode } from '../types';
import './InfrastructurePage.scss';

type SectionId = (typeof INFRASTRUCTURE_SECTIONS)[number]['id'];
type InfrastructureSection = (typeof INFRASTRUCTURE_SECTIONS)[number];

type InfrastructureLocationState = {
  tab?: string;
};

const isInfrastructureLocationState = (state: unknown): state is InfrastructureLocationState =>
  typeof state === 'object' &&
  state !== null &&
  ('tab' in state ? typeof state.tab === 'string' : true);

type QuotaUsageTreeCounts = Pick<
  QuotaUsageTabViewedProperties,
  'cohortCount' | 'clusterQueueCount' | 'hasUnassignedBucket'
>;

const getQuotaUsageTreeCounts = (tree: QuotaTreeNode[]): QuotaUsageTreeCounts => {
  const counts = tree.reduce(
    (result, node) => {
      const childCounts = getQuotaUsageTreeCounts(node.children);
      return {
        cohortCount:
          result.cohortCount + childCounts.cohortCount + (node.type === 'cohort' ? 1 : 0),
        clusterQueueCount:
          result.clusterQueueCount +
          childCounts.clusterQueueCount +
          (node.type === 'clusterQueue' ? 1 : 0),
        hasUnassignedBucket:
          result.hasUnassignedBucket ||
          childCounts.hasUnassignedBucket ||
          node.type === 'unassigned',
      };
    },
    { cohortCount: 0, clusterQueueCount: 0, hasUnassignedBucket: false },
  );

  return counts;
};

const getTabPanelId = (tabId: InfrastructureTabId): string => `infrastructure-tab-panel-${tabId}`;

type SectionRenderOptions = {
  headerAction?: React.ReactNode;
  descriptionAddon?: React.ReactNode;
};

const renderSectionHeader = (
  { id, title, description }: InfrastructureSection,
  { headerAction, descriptionAddon }: SectionRenderOptions = {},
): React.ReactNode => (
  <>
    <Flex
      alignItems={{ default: 'alignItemsCenter' }}
      justifyContent={{ default: 'justifyContentSpaceBetween' }}
      flexWrap={{ default: 'wrap' }}
      gap={{ default: 'gapMd' }}
    >
      <FlexItem>
        <Title headingLevel="h2" data-testid={`infrastructure-${id}-title`}>
          {title}
        </Title>
      </FlexItem>
      {headerAction && <FlexItem>{headerAction}</FlexItem>}
    </Flex>
    <Content component="p" data-testid={`infrastructure-${id}-description`}>
      {description}
      {descriptionAddon && <> {descriptionAddon}</>}
    </Content>
  </>
);

const renderInfrastructureSection = (
  infrastructureSection: InfrastructureSection,
  section: React.ReactNode,
  options: SectionRenderOptions = {},
): React.ReactNode => (
  <StackItem key={infrastructureSection.id}>
    <Stack hasGutter>
      <StackItem>{renderSectionHeader(infrastructureSection, options)}</StackItem>
      <StackItem>
        <Card
          isPlain={infrastructureSection.isPlain}
          data-testid={`infrastructure-${infrastructureSection.id}-section`}
        >
          {infrastructureSection.isPlain ? section : <CardBody>{section}</CardBody>}
        </Card>
      </StackItem>
    </Stack>
  </StackItem>
);

const InfrastructurePage: React.FC = () => {
  const [canAccessAdminTabs, adminAccessLoaded] = useAccessAllowed(
    verbModelAccess('list', ClusterQueueModel),
  );
  const adminTabsEnabled = adminAccessLoaded && canAccessAdminTabs;
  const metrics = useInfrastructureMetrics(adminTabsEnabled);
  const { refresh: refreshMetrics } = metrics;
  const quotaHierarchy = useQuotaHierarchy(canAccessAdminTabs, adminAccessLoaded);
  const { refresh: refreshQuotaHierarchy } = quotaHierarchy;
  const borrowingLendingRefreshRef = React.useRef<(() => void) | undefined>(undefined);
  const quotaWorkloadRefreshRef = React.useRef<(() => Promise<unknown>) | undefined>(undefined);
  const detailRefreshRef = React.useRef<() => Promise<unknown[]>>(() => Promise.resolve([]));
  const isKueueAvailable = useIsAreaAvailable(SupportedArea.KUEUE).status;
  const visibleTabs = getVisibleInfrastructureTabs(adminTabsEnabled);
  const showTabNavigation = visibleTabs.length > 1;
  const trackEvent = useTrackEvent();
  const location = useLocation();
  const requestedTab = isInfrastructureLocationState(location.state)
    ? location.state.tab
    : undefined;
  const hasTrackedPageView = React.useRef(false);
  const hasTrackedQuotaUsageView = React.useRef(false);
  const quotaUsageTabLoadedAt = React.useRef(Date.now());
  const [activeTabKey, setActiveTabKey] = React.useState<InfrastructureTabId>();
  const [tabRefreshKey, setTabRefreshKey] = React.useState(0);
  const [workloadsRefreshState, setWorkloadsRefreshState] =
    React.useState<InfrastructureWorkloadsRefreshState | null>(null);
  const [currentTime, setCurrentTime] = React.useState(() => Date.now());
  const utilizationContentRef = React.useRef<HTMLElement>(null);
  const quotaUsageContentRef = React.useRef<HTMLElement>(null);
  const workloadsContentRef = React.useRef<HTMLElement>(null);
  const tabContentRefs: Record<InfrastructureTabId, React.RefObject<HTMLElement>> = {
    utilization: utilizationContentRef,
    'quota-usage': quotaUsageContentRef,
    workloads: workloadsContentRef,
  };

  React.useEffect(() => {
    if (adminAccessLoaded && !visibleTabs.some((tab) => tab.id === activeTabKey)) {
      setActiveTabKey(
        visibleTabs.find((tab) => tab.id === requestedTab)?.id ??
          getDefaultInfrastructureTab(visibleTabs),
      );
    }
  }, [activeTabKey, adminAccessLoaded, requestedTab, visibleTabs]);

  React.useEffect(() => {
    const interval = window.setInterval(() => setCurrentTime(Date.now()), 20_000);
    return () => window.clearInterval(interval);
  }, []);

  React.useEffect(() => {
    if (
      adminAccessLoaded &&
      (!canAccessAdminTabs || metrics.loaded) &&
      !hasTrackedPageView.current
    ) {
      hasTrackedPageView.current = true;
      const totalAccelerators = metrics.accelerators?.total;
      const acceleratorsInUse = metrics.accelerators?.inUse;
      const props: PageViewedProperties = {
        path: '/observe-and-monitor/infrastructure',
        sectionCount: INFRASTRUCTURE_SECTIONS.length,
        hasKueueEnabled: isKueueAvailable,
        totalAccelerators,
        acceleratorsInUse,
        totalUtilizationPct:
          totalAccelerators && totalAccelerators > 0
            ? Math.round(((acceleratorsInUse ?? 0) / totalAccelerators) * 100)
            : undefined,
        avgComputeUtilPct: metrics.computeUtilization?.percentage,
        avgMemoryUtilPct: metrics.memoryUtilization?.percentage,
      };
      trackEvent(GPUAAS_EVENTS.PAGE_VIEWED, props);
    }
  }, [
    trackEvent,
    adminAccessLoaded,
    canAccessAdminTabs,
    metrics.loaded,
    metrics.accelerators,
    metrics.computeUtilization,
    metrics.memoryUtilization,
    isKueueAvailable,
  ]);

  React.useEffect(() => {
    if (activeTabKey !== 'quota-usage') {
      hasTrackedQuotaUsageView.current = false;
      return;
    }

    if (!quotaHierarchy.loaded || hasTrackedQuotaUsageView.current) {
      return;
    }

    const counts = getQuotaUsageTreeCounts(quotaHierarchy.data.tree);

    hasTrackedQuotaUsageView.current = true;
    const props: QuotaUsageTabViewedProperties = {
      path: '/observe-and-monitor/infrastructure',
      tabName: 'quota-usage',
      cohortCount: counts.cohortCount,
      clusterQueueCount: counts.clusterQueueCount,
      hasUnassignedBucket: counts.hasUnassignedBucket,
      hasKueueEnabled: isKueueAvailable,
    };
    trackEvent(GPUAAS_EVENTS.QUOTA_USAGE_TAB_VIEWED, props);
  }, [activeTabKey, isKueueAvailable, quotaHierarchy, trackEvent]);

  const handleRefresh = React.useCallback(() => {
    const secondsSinceLastUpdate = metrics.lastRefreshed
      ? Math.round((Date.now() - metrics.lastRefreshed.getTime()) / 1000)
      : undefined;
    refreshMetrics();
    borrowingLendingRefreshRef.current?.();
    trackEvent(GPUAAS_EVENTS.DATA_REFRESHED, {
      refreshSource: 'utilization',
      outcome: 'click',
      secondsSinceLastUpdate,
    });
  }, [metrics.lastRefreshed, refreshMetrics, trackEvent]);

  const refreshQuotaData = React.useCallback(async () => {
    await refreshQuotaHierarchy();
    await detailRefreshRef.current();
    await quotaWorkloadRefreshRef.current?.();
  }, [refreshQuotaHierarchy]);

  const handleQuotaRefresh = React.useCallback(async () => {
    const secondsSinceLastUpdate = quotaHierarchy.lastRefreshed
      ? Math.round((Date.now() - quotaHierarchy.lastRefreshed.getTime()) / 1000)
      : undefined;
    await refreshQuotaData();
    trackEvent(GPUAAS_EVENTS.DATA_REFRESHED, {
      refreshSource: 'quota-usage',
      outcome: 'click',
      secondsSinceLastUpdate,
    });
    trackEvent(GPUAAS_EVENTS.QUOTA_USAGE_TAB_INTERACTED, {
      interactionType: QUOTA_USAGE_INTERACTION_TYPES.refresh,
      secondsSinceTabLoad: Math.round((Date.now() - quotaUsageTabLoadedAt.current) / 1000),
    });
  }, [quotaHierarchy.lastRefreshed, refreshQuotaData, trackEvent]);

  React.useEffect(() => {
    if (tabRefreshKey === 0) {
      return;
    }

    if (activeTabKey === 'utilization') {
      refreshMetrics();
      borrowingLendingRefreshRef.current?.();
    } else {
      void refreshQuotaData();
    }
  }, [activeTabKey, refreshMetrics, refreshQuotaData, tabRefreshKey]);

  const registerDetailRefresh = React.useCallback((refresh: () => Promise<unknown[]>) => {
    detailRefreshRef.current = refresh;
  }, []);

  const registerBorrowingLendingRefresh = React.useCallback((refresh: () => void) => {
    borrowingLendingRefreshRef.current = refresh;
  }, []);

  const handleTabSelect = React.useCallback(
    (
      _event: React.MouseEvent<HTMLElement> | React.KeyboardEvent<HTMLElement>,
      eventKey: string | number,
    ) => {
      const tab = INFRASTRUCTURE_TABS.find((tabInfo) => tabInfo.id === eventKey);
      if (tab && tab.id !== activeTabKey) {
        if (tab.id === 'quota-usage') {
          quotaUsageTabLoadedAt.current = Date.now();
        }
        setActiveTabKey(tab.id);
        setTabRefreshKey((key) => key + 1);
      }
    },
    [activeTabKey],
  );

  const sectionComponents: Record<SectionId, React.ReactElement | null> = {
    cluster: <ClusterSummaryCards metrics={metrics} />,
    'hardware-usage': <HardwareUsageSection metrics={metrics} />,
    borrowing: <BorrowingLendingSection onRegisterRefresh={registerBorrowingLendingRefresh} />,
    'quota-usage': (
      <QuotaUsageSection
        tree={quotaHierarchy.data.tree}
        loaded={quotaHierarchy.loaded}
        error={quotaHierarchy.error}
        onRegisterWorkloadRefresh={(refresh) => {
          quotaWorkloadRefreshRef.current = refresh;
        }}
        onRegisterDetailRefresh={registerDetailRefresh}
      />
    ),
  };

  const renderRefreshBadge = (
    onRefresh: () => void,
    lastRefreshed: Date | null,
    testId = 'infrastructure-refresh-badge',
  ): React.ReactNode => {
    if (!lastRefreshed) {
      return null;
    }

    const refreshTime = relativeTime(currentTime, lastRefreshed.getTime());

    return (
      <Flex
        justifyContent={{ default: 'justifyContentFlexEnd' }}
        alignItems={{ default: 'alignItemsCenter' }}
        spaceItems={{ default: 'spaceItemsSm' }}
        data-testid={testId}
      >
        <FlexItem>
          <Tooltip content="Refresh">
            <Button variant="plain" aria-label="Refresh" onClick={onRefresh}>
              <SyncAltIcon />
            </Button>
          </Tooltip>
        </FlexItem>
        <FlexItem>
          <Content component="small" className="pf-v6-u-color-200">
            Updated {refreshTime === 'Just now' ? 'just now' : refreshTime}
          </Content>
        </FlexItem>
      </Flex>
    );
  };

  const getSectionRenderOptions = (section: InfrastructureSection): SectionRenderOptions => ({
    headerAction: section.refreshBadgeTestId
      ? renderRefreshBadge(
          section.id === 'quota-usage' ? handleQuotaRefresh : handleRefresh,
          section.id === 'quota-usage' ? quotaHierarchy.lastRefreshed : metrics.lastRefreshed,
          section.refreshBadgeTestId,
        )
      : undefined,
    descriptionAddon: section.showKueueHelpLink ? <InfrastructureKueueHelpLink /> : undefined,
  });

  const renderQuotaUsageTab = (): React.ReactNode => {
    const section = INFRASTRUCTURE_SECTIONS.find((entry) => entry.id === 'quota-usage');
    if (!section) {
      return null;
    }

    const options = getSectionRenderOptions(section);

    return (
      <>
        <div className="gpuaas-quota-usage-tab__header">
          {renderSectionHeader(section, options)}
        </div>
        <Card
          isPlain={section.isPlain}
          data-testid="infrastructure-quota-usage-section"
          className="gpuaas-quota-usage-tab__body pf-v6-u-h-100 pf-v6-u-min-height-0"
        >
          {sectionComponents['quota-usage']}
        </Card>
      </>
    );
  };

  const renderTabPanel = (tabId: InfrastructureTabId): React.ReactNode => {
    if (tabId === 'workloads') {
      return (
        <InfrastructureWorkloadsSection
          kueueAvailable={isKueueAvailable}
          canAccessAdminMetrics={canAccessAdminTabs}
          showHeading={showTabNavigation}
          onRefreshStateChange={showTabNavigation ? undefined : setWorkloadsRefreshState}
        />
      );
    }
    const tabInfo = INFRASTRUCTURE_TABS.find((entry) => entry.id === tabId);
    if (tabInfo?.layout === 'viewport') {
      return renderQuotaUsageTab();
    }

    const tabSections = INFRASTRUCTURE_SECTIONS.filter((section) => section.tab === tabId);

    return (
      <Stack hasGutter>
        {tabSections.map((section) =>
          renderInfrastructureSection(
            section,
            sectionComponents[section.id],
            getSectionRenderOptions(section),
          ),
        )}
      </Stack>
    );
  };

  return (
    <ApplicationsPage
      loaded={adminAccessLoaded}
      empty={false}
      noHeader
      provideChildrenPadding={false}
    >
      <PageGroup isFilled={false}>
        <PageSection
          hasBodyWrapper={false}
          id="infrastructure-hub-header"
          className={showTabNavigation ? 'pf-v6-u-pb-0' : undefined}
        >
          <Stack hasGutter>
            <StackItem>
              <Content component="h1" data-testid="app-page-title">
                Infrastructure
              </Content>
              <Flex
                alignItems={{ default: 'alignItemsCenter' }}
                justifyContent={{ default: 'justifyContentSpaceBetween' }}
                flexWrap={{ default: 'wrap' }}
                gap={{ default: 'gapMd' }}
              >
                <FlexItem>
                  <Content component="p" data-testid="app-page-description">
                    {showTabNavigation
                      ? INFRASTRUCTURE_PAGE_DESCRIPTION
                      : INFRASTRUCTURE_WORKLOADS_PAGE_DESCRIPTION}
                  </Content>
                </FlexItem>
                {!showTabNavigation && workloadsRefreshState ? (
                  <FlexItem>
                    {renderRefreshBadge(
                      workloadsRefreshState.onRefresh,
                      workloadsRefreshState.lastRefreshed,
                      'infrastructure-workloads-refresh',
                    )}
                  </FlexItem>
                ) : null}
              </Flex>
            </StackItem>
            {showTabNavigation ? (
              <StackItem>
                <Tabs
                  activeKey={activeTabKey}
                  onSelect={handleTabSelect}
                  aria-label="Infrastructure page tabs"
                  data-testid="infrastructure-tabs"
                >
                  {visibleTabs.map((tabInfo) => {
                    return (
                      <Tab
                        key={tabInfo.id}
                        eventKey={tabInfo.id}
                        title={
                          <>
                            <TabTitleText>{tabInfo.title}</TabTitleText>
                          </>
                        }
                        tabContentId={getTabPanelId(tabInfo.id)}
                        tabContentRef={tabContentRefs[tabInfo.id]}
                        data-testid={`infrastructure-tab-${tabInfo.id}`}
                      />
                    );
                  })}
                </Tabs>
              </StackItem>
            ) : null}
          </Stack>
        </PageSection>
      </PageGroup>
      <PageSection
        isFilled
        hasBodyWrapper={false}
        className="pf-v6-u-pt-0"
        id="infrastructure-hub-content"
      >
        {showTabNavigation ? (
          visibleTabs.map((tabInfo) => (
            <TabContent
              className={
                tabInfo.layout === 'viewport'
                  ? 'pf-v6-u-px-lg gpuaas-infrastructure-tab--viewport'
                  : tabInfo.id === 'workloads'
                  ? 'pf-v6-u-px-lg gpuaas-infrastructure-tab--workloads'
                  : 'pf-v6-u-px-lg gpuaas-infrastructure-tab--page'
              }
              key={tabInfo.id}
              id={getTabPanelId(tabInfo.id)}
              eventKey={tabInfo.id}
              ref={tabContentRefs[tabInfo.id]}
              hidden={activeTabKey !== tabInfo.id}
            >
              {activeTabKey === tabInfo.id ? renderTabPanel(tabInfo.id) : null}
            </TabContent>
          ))
        ) : (
          <div className="pf-v6-u-px-lg">{renderTabPanel('workloads')}</div>
        )}
      </PageSection>
    </ApplicationsPage>
  );
};

export default InfrastructurePage;
