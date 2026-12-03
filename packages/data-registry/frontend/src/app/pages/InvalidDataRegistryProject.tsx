import * as React from 'react';
import { Content, PageSection } from '@patternfly/react-core';
import { EmptyStateErrorMessage, ProjectObjectType, TitleWithIcon } from '@odh-dashboard/ui-core';
import ProjectSelector from '@odh-dashboard/ui-core/components/projectSelector/ProjectSelector';
import { useWorkingProject } from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import { DATA_REGISTRY_DESCRIPTION } from '~/app/utilities/const';
import { browseUrl } from '~/app/utilities/routes';

type InvalidDataRegistryProjectProps = {
  projectName: string;
  showHeader?: boolean;
};

const InvalidDataRegistryProject: React.FC<InvalidDataRegistryProjectProps> = ({
  projectName,
  showHeader = false,
}) => {
  const { projects, selectProject } = useWorkingProject();
  return (
    <>
      {showHeader ? (
        <PageSection
          hasBodyWrapper={false}
          className="odh-dashboard-page-header"
          data-testid="data-registry-invalid-header"
        >
          <Content component="h1" className="odh-dashboard-page-header__title">
            <TitleWithIcon title="Data assets" objectType={ProjectObjectType.dataRegistry} />
          </Content>
          <Content
            component="p"
            className="odh-dashboard-page-header__description"
            data-testid="data-registry-invalid-header-description"
          >
            {DATA_REGISTRY_DESCRIPTION}
          </Content>
        </PageSection>
      ) : null}
      <PageSection hasBodyWrapper={false} isFilled>
        <EmptyStateErrorMessage
          title="Project not found"
          bodyText={`Project ${projectName} was not found.`}
        >
          <ProjectSelector
            namespace={projectName}
            namespacesOverride={projects.map(({ name, displayName }) => ({
              name,
              displayName: displayName || name,
            }))}
            getSelectionHref={browseUrl}
            onSelection={(name) => {
              const project = projects.find((candidate) => candidate.name === name);
              if (project) {
                selectProject(project);
              }
            }}
            invalidDropdownPlaceholder="Select project"
            primary
          />
        </EmptyStateErrorMessage>
      </PageSection>
    </>
  );
};

export default InvalidDataRegistryProject;
