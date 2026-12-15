import * as React from 'react';
import {
  Button,
  EmptyState,
  EmptyStateActions,
  EmptyStateBody,
  EmptyStateFooter,
  EmptyStateVariant,
} from '@patternfly/react-core';
import { useNavigate } from 'react-router-dom';
import emptyStateImage from '~/app/bgimages/empty-state.svg';
import { projectHomeRoute } from '~/app/routes';

const NoProjectsIcon: React.FC = () => <img src={emptyStateImage} alt="Evaluations" />;

const EvalHubNoProjects: React.FC = () => {
  const navigate = useNavigate();
  const projectsRoute = projectHomeRoute();

  return (
    <EmptyState
      headingLevel="h2"
      icon={NoProjectsIcon}
      titleText="No projects"
      variant={EmptyStateVariant.lg}
      data-testid="eval-hub-no-projects"
    >
      <EmptyStateBody>To create an evaluation, first create a project.</EmptyStateBody>
      {projectsRoute ? (
        <EmptyStateFooter>
          <EmptyStateActions>
            <Button
              variant="primary"
              data-testid="go-to-projects-button"
              onClick={() => navigate(projectsRoute)}
            >
              Go to Projects page
            </Button>
          </EmptyStateActions>
        </EmptyStateFooter>
      ) : null}
    </EmptyState>
  );
};

export default EvalHubNoProjects;
