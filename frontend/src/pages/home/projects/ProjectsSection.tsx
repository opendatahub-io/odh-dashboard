import * as React from 'react';
import {
  Button,
  EmptyState,
  EmptyStateBody,
  EmptyStateVariant,
  Flex,
  FlexItem,
  PageSection,
  Stack,
  StackItem,
  Content,
} from '@patternfly/react-core';
import { Link, useNavigate } from 'react-router-dom';
import useDimensions from 'react-cool-dimensions';
import { ExclamationCircleIcon } from '@patternfly/react-icons';
import type { AccessReviewResourceAttributes, ProjectKind } from '@odh-dashboard/k8s-core';
import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import { useAccessReview } from '@odh-dashboard/plugin-core/host-api';
import { getDisplayNameFromK8sResource } from '@odh-dashboard/k8s-core';
import { useWorkingProject } from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import { WORKING_PROJECT_REVIEW_EVENT } from '#~/const';
import ManageProjectModal from '#~/pages/projects/screens/projects/ManageProjectModal';
import { ProjectsContext } from '#~/concepts/projects/ProjectsContext';
import EvenlySpacedGallery from '#~/components/EvenlySpacedGallery';
import { isAiProject } from '#~/concepts/projects/utils';
import ProjectChangeConfirmation from '#~/pages/projects/screens/projects/ProjectChangeConfirmation';
import ProjectsSectionHeader from './ProjectsSectionHeader';
import EmptyProjectsCard from './EmptyProjectsCard';
import ProjectsLoading from './ProjectsLoading';
import ProjectCard from './ProjectCard';
import CreateProjectCard from './CreateProjectCard';

const accessReviewResource: AccessReviewResourceAttributes = {
  group: 'project.openshift.io',
  resource: 'projectrequests',
  verb: 'create',
};

const MAX_SHOWN_PROJECTS = 5;
const MIN_CARD_WIDTH = 225;

const ProjectsSection: React.FC = () => {
  const navigate = useNavigate();

  const { status: projectsAvailable } = useIsAreaAvailable(SupportedArea.DS_PROJECTS_VIEW);
  const { status: unifiedProjectSelectorEnabled } = useIsAreaAvailable(
    SupportedArea.UNIFIED_PROJECT_SELECTOR,
  );
  const { activeProject } = useWorkingProject();
  const { projects: allProjects, loaded, loadError } = React.useContext(ProjectsContext);
  const [allowCreate, rbacLoaded] = useAccessReview(accessReviewResource);
  const [createProjectOpen, setCreateProjectOpen] = React.useState<boolean>(false);
  const [pendingProjectNavigation, setPendingProjectNavigation] = React.useState<ProjectKind>();
  const [visibleCardCount, setVisibleCardCount] = React.useState<number>(5);

  const { observe } = useDimensions({
    onResize: ({ width }) => {
      setVisibleCardCount(Math.min(MAX_SHOWN_PROJECTS, Math.floor(width / MIN_CARD_WIDTH)));
    },
  });

  const projects = React.useMemo(() => allProjects.filter(isAiProject), [allProjects]);

  const shownProjects = React.useMemo(
    () => (loaded ? projects.slice(0, visibleCardCount) : []),
    [loaded, projects, visibleCardCount],
  );

  if (!projectsAvailable) {
    return null;
  }

  const numCards = Math.min(projects.length + 1, visibleCardCount);
  const showCreateCard = projects.length < visibleCardCount;

  const onCreateProject = () => setCreateProjectOpen(true);
  const onProjectClick = (project: ProjectKind) => {
    const projectName = project.metadata.name;
    if (
      !projectName ||
      !unifiedProjectSelectorEnabled ||
      !activeProject ||
      projectName === activeProject.name
    ) {
      if (projectName) {
        navigate(`/projects/${projectName}`);
      }
      return;
    }
    setPendingProjectNavigation(project);
  };

  return (
    <>
      <ProjectChangeConfirmation
        project={
          pendingProjectNavigation
            ? {
                name: pendingProjectNavigation.metadata.name || '',
                displayName: getDisplayNameFromK8sResource(pendingProjectNavigation),
              }
            : undefined
        }
        onConfirm={(project) => {
          navigate(`/projects/${project.name}`);
          setPendingProjectNavigation(undefined);
        }}
        onCancel={() => setPendingProjectNavigation(undefined)}
      />
      <PageSection variant="secondary" hasBodyWrapper={false} data-testid="landing-page-projects">
        <Stack hasGutter>
          <StackItem>
            <ProjectsSectionHeader
              showCreate={!showCreateCard}
              allowCreate={allowCreate}
              onCreateProject={onCreateProject}
            />
          </StackItem>
          <StackItem>
            {loadError ? (
              <EmptyState
                headingLevel="h3"
                icon={ExclamationCircleIcon}
                titleText="Error loading projects"
                variant={EmptyStateVariant.lg}
                data-id="error-empty-state"
                data-testid="error-empty-state"
              >
                <EmptyStateBody>{loadError.message}</EmptyStateBody>
              </EmptyState>
            ) : !rbacLoaded || !loaded ? (
              <ProjectsLoading />
            ) : !projects.length ? (
              <EmptyProjectsCard allowCreate={allowCreate} onCreateProject={onCreateProject} />
            ) : (
              <div ref={observe}>
                <EvenlySpacedGallery hasGutter itemCount={numCards}>
                  {shownProjects.map((project) => (
                    <ProjectCard
                      key={project.metadata.name}
                      project={project}
                      onProjectClick={onProjectClick}
                    />
                  ))}
                  {showCreateCard ? (
                    <CreateProjectCard
                      allowCreate={allowCreate}
                      onCreateProject={onCreateProject}
                    />
                  ) : null}
                </EvenlySpacedGallery>
              </div>
            )}
          </StackItem>
          <StackItem>
            <Flex gap={{ default: 'gapMd' }} alignItems={{ default: 'alignItemsCenter' }}>
              <FlexItem>
                {shownProjects.length ? (
                  <Content>
                    <Content component="small">
                      {shownProjects.length < projects.length
                        ? `${shownProjects.length} of ${projects.length} AI projects`
                        : 'Showing all AI projects'}
                    </Content>
                  </Content>
                ) : null}
              </FlexItem>
              <FlexItem>
                <Button
                  data-testid="goto-projects-link"
                  variant="link"
                  isInline
                  component={(props: React.ComponentProps<'a'>) => (
                    <Link {...props} to="/projects" />
                  )}
                >
                  Go to <b>Projects</b>
                </Button>
              </FlexItem>
            </Flex>
          </StackItem>
        </Stack>
        {createProjectOpen && (
          <ManageProjectModal
            onClose={(newProjectName) => {
              if (newProjectName) {
                if (unifiedProjectSelectorEnabled) {
                  window.dispatchEvent(
                    new CustomEvent(WORKING_PROJECT_REVIEW_EVENT, {
                      detail: { projectName: newProjectName },
                    }),
                  );
                } else {
                  navigate(`/projects/${newProjectName}`);
                }
                setCreateProjectOpen(false);
                return;
              }
              setCreateProjectOpen(false);
            }}
          />
        )}
      </PageSection>
    </>
  );
};

export default ProjectsSection;
