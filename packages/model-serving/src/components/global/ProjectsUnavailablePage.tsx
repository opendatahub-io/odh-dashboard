import * as React from 'react';
import { EmptyState, EmptyStateBody } from '@patternfly/react-core';
import { LockIcon } from '@patternfly/react-icons/dist/esm/icons/lock-icon';

/**
 * Rendered when the project list could not be loaded (listing denied or failed) — as
 * opposed to genuinely having no projects. Avoids the misleading "create a project"
 * call-to-action of NoProjectsPage for callers who cannot list projects at all.
 */
const ProjectsUnavailablePage: React.FC<{ message?: string }> = ({ message }) => (
  <EmptyState
    headingLevel="h4"
    icon={LockIcon}
    titleText="Projects could not be loaded"
    data-testid="projects-unavailable"
  >
    <EmptyStateBody>
      {message ??
        'You do not have permission to list projects, or the project source is unavailable. Contact your administrator if you believe this is a mistake.'}
    </EmptyStateBody>
  </EmptyState>
);

export default ProjectsUnavailablePage;
