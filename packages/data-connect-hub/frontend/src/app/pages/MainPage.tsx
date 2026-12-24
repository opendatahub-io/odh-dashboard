import React from 'react';
import { PageSection, Tab, TabContent, Tabs, TabTitleText } from '@patternfly/react-core';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ProjectObjectType, TitleWithIcon } from '@odh-dashboard/ui-core';
import {
  requiresWorkingProjectSelection,
  useWorkingProject,
} from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import ApplicationsPage from '~/app/components/ApplicationsPage';
import ConnectionTypesTab from '~/app/pages/ConnectionTypesTab';
import ConnectionsTab from '~/app/pages/ConnectionsTab';

const PROJECT_QUERY_PARAM = 'project';
type TabKey = 'connection-types' | 'connections';

type MainPageProps = {
  activeTabKey: TabKey;
};

const MainPage: React.FC<MainPageProps> = ({ activeTabKey }) => {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const {
    activeProject,
    projects: workingProjects,
    status: workingProjectStatus,
  } = useWorkingProject();

  const requestedProject = searchParams.get(PROJECT_QUERY_PARAM);
  const requestedWorkingProject = workingProjects.find(
    (project) => project.name === requestedProject,
  );
  const selectedProject = requestedWorkingProject?.name ?? activeProject?.name ?? '';

  return (
    <ApplicationsPage
      title={<TitleWithIcon title="Connections" objectType={ProjectObjectType.connections} />}
      loaded={!requiresWorkingProjectSelection(workingProjectStatus)}
      empty={!requiresWorkingProjectSelection(workingProjectStatus) && workingProjects.length === 0}
      emptyMessage="No projects available"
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
