import * as React from 'react';
import { Content, Flex } from '@patternfly/react-core';
import type { AccessReviewResourceAttributes } from '@odh-dashboard/k8s-core';
import TitleWithIcon from '@odh-dashboard/ui-core/design/TitleWithIcon';
import { ApplicationsPage } from '@odh-dashboard/ui-core';
import { useAccessReview } from '@odh-dashboard/plugin-core/host-api';
import { ProjectsContext } from '#~/concepts/projects/ProjectsContext';
import { ProjectObjectType } from '#~/concepts/design/utils';
import LaunchJupyterButton from '#~/pages/projects/screens/projects/LaunchJupyterButton';
import { useAppContext } from '#~/app/AppContext';
import EmptyProjects from './EmptyProjects';
import ProjectListView from './ProjectListView';
import CurrentWorkingProject from './CurrentWorkingProject';

const accessReviewResource: AccessReviewResourceAttributes = {
  group: 'project.openshift.io',
  resource: 'projectrequests',
  verb: 'create',
};

const ProjectView: React.FC = () => {
  const { dashboardConfig } = useAppContext();
  const { projects } = React.useContext(ProjectsContext);
  const [allowCreate, rbacLoaded] = useAccessReview(accessReviewResource);

  return (
    <ApplicationsPage
      title={<TitleWithIcon title="Projects" objectType={ProjectObjectType.project} />}
      headerAction={
        dashboardConfig.spec.notebookController?.enabled ? <LaunchJupyterButton /> : undefined
      }
      headerActionAlignItems={{ default: 'alignItemsCenter' }}
      description={
        rbacLoaded ? (
          <Flex direction={{ default: 'column' }}>
            <Content>
              View your existing projects{allowCreate ? ' or create new projects' : ''}.
            </Content>
            <CurrentWorkingProject />
          </Flex>
        ) : undefined
      }
      loaded={rbacLoaded}
      empty={projects.length === 0}
      emptyStatePage={<EmptyProjects allowCreate={allowCreate} />}
      provideChildrenPadding
    >
      <ProjectListView allowCreate={allowCreate} />
    </ApplicationsPage>
  );
};

export default ProjectView;
