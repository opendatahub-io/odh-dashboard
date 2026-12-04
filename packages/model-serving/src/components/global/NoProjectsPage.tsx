import * as React from 'react';
import { EmptyState, EmptyStateBody, EmptyStateFooter } from '@patternfly/react-core';
import { WrenchIcon } from '@patternfly/react-icons/dist/esm/icons/wrench-icon';
import { useNavigate } from 'react-router-dom';
import { useHostApi } from '@odh-dashboard/plugin-core';
import NewProjectButton from './NewProjectButton';

const NoProjectsPage: React.FC = () => {
  const navigate = useNavigate();
  const { createProject } = useHostApi();
  const supportsProjectCreation = createProject !== undefined;
  return (
    <EmptyState headingLevel="h4" icon={WrenchIcon} titleText="No projects">
      <EmptyStateBody>
        {supportsProjectCreation
          ? 'To deploy a model, first create a project.'
          : 'To deploy a model, ask your administrator for access to a deployment namespace.'}
      </EmptyStateBody>
      <EmptyStateFooter>
        <NewProjectButton
          onProjectCreated={(projectName) => navigate(`/ai-hub/models/deployments/${projectName}`)}
        />
      </EmptyStateFooter>
    </EmptyState>
  );
};

export default NoProjectsPage;
