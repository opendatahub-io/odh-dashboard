import React from 'react';
import { PageSection, Tab, TabContent, Tabs, TabTitleText } from '@patternfly/react-core';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ProjectObjectType, TitleWithIcon } from '@odh-dashboard/ui-core';
import { useDataConnectHubProjectSelection } from '~/app/hooks/useDataConnectHubProjectSelection';
import ApplicationsPage from '~/app/components/ApplicationsPage';
import ConnectionTypesTab from '~/app/pages/ConnectionTypesTab';
import ConnectionsTab from '~/app/pages/ConnectionsTab';

type TabKey = 'connection-types' | 'connections';

type MainPageProps = {
  activeTabKey: TabKey;
};

const MainPage: React.FC<MainPageProps> = ({ activeTabKey }) => {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { selectedProject, availableProjects, projectsLoaded, projectsError, projectSelector } =
    useDataConnectHubProjectSelection();

  return (
    <ApplicationsPage
      title={<TitleWithIcon title="Connections" objectType={ProjectObjectType.connections} />}
      loaded={projectsLoaded}
      loadError={projectsError}
      errorMessage="Unable to load projects"
      empty={projectsLoaded && availableProjects.length === 0}
      emptyMessage="No projects available"
      headerContent={projectSelector}
    >
      <PageSection type="tabs">
        <Tabs
          activeKey={activeTabKey}
          onSelect={(_event, tabKey) => {
            const nextSearch = searchParams.toString();
            navigate(`../${String(tabKey)}${nextSearch ? `?${nextSearch}` : ''}`, {
              relative: 'path',
            });
          }}
        >
          <Tab
            eventKey="connection-types"
            title={<TabTitleText>Connection types</TabTitleText>}
            tabContentId="tab-content-connection-types"
            data-testid="tab-connection-types"
          />
          <Tab
            eventKey="connections"
            title={<TabTitleText>Connections</TabTitleText>}
            tabContentId="tab-content-connections"
            data-testid="tab-connections"
          />
        </Tabs>
      </PageSection>
      <TabContent
        id="tab-content-connection-types"
        eventKey="connection-types"
        activeKey={activeTabKey}
        hidden={activeTabKey !== 'connection-types'}
      >
        <ConnectionTypesTab namespace={selectedProject} />
      </TabContent>
      <TabContent
        id="tab-content-connections"
        eventKey="connections"
        activeKey={activeTabKey}
        hidden={activeTabKey !== 'connections'}
      >
        <ConnectionsTab
          key={selectedProject}
          namespace={selectedProject}
          isActive={activeTabKey === 'connections'}
        />
      </TabContent>
    </ApplicationsPage>
  );
};

export default MainPage;
