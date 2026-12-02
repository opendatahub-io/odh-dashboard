import * as React from 'react';
import { Bullseye, EmptyState, PageSection, PageSectionVariants } from '@patternfly/react-core';
import { HomeIcon } from '@patternfly/react-icons';
import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import { useThemeContext } from '#~/app/ThemeContext';
import { ODH_PRODUCT_NAME } from '#~/utilities/const';
import ProjectsSection from './projects/ProjectsSection';
import './Home.scss';
import TaskAssistantSection from './taskAssistant/TaskAssistantSection';
import { useResourcesSection } from './resources/useResourcesSection';
import { useEnableTeamSection } from './useEnableTeamSection';

const Home: React.FC = () => {
  const { status: projectsAvailable } = useIsAreaAvailable(SupportedArea.DS_PROJECTS_VIEW);
  const { effectiveContrast } = useThemeContext();
  const resourcesSection = useResourcesSection();
  const enableTeamSection = useEnableTeamSection();

  return (
    <PageSection
      data-testid="home-page"
      className="odh-home-page"
      hasBodyWrapper={false}
      padding={{ default: 'noPadding' }}
      variant={
        effectiveContrast === 'glass' ? PageSectionVariants.default : PageSectionVariants.secondary
      }
    >
      {!projectsAvailable && !resourcesSection && !enableTeamSection ? (
        <PageSection
          hasBodyWrapper={false}
          data-testid="home-page-empty"
          variant={PageSectionVariants.default}
        >
          <Bullseye>
            <EmptyState
              headingLevel="h4"
              icon={HomeIcon}
              titleText={`Welcome to ${ODH_PRODUCT_NAME}`}
              variant="full"
            />
          </Bullseye>
        </PageSection>
      ) : (
        <>
          <ProjectsSection />
          <TaskAssistantSection />
          {resourcesSection}
          {enableTeamSection}
        </>
      )}
    </PageSection>
  );
};

export default Home;
