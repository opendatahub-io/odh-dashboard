import React from 'react';
import { render, screen } from '@testing-library/react';
import {
  ProjectsContext,
  type ProjectsContextType,
} from '@odh-dashboard/ui-core/context/ProjectsContext';
import MlflowBreadcrumbs from '../MlflowBreadcrumbs';

describe('MlflowBreadcrumbs', () => {
  it('should preserve the prompt route segment in prompt detail breadcrumbs', () => {
    render(
      <ProjectsContext.Provider value={{ projects: [] } as unknown as ProjectsContextType}>
        <MlflowBreadcrumbs
          basePath="/gen-ai-studio/prompts"
          workspace="my-project"
          breadcrumbs={[
            { label: 'Prompts', path: '/prompts' },
            { label: 'Team', path: '/prompts/team' },
            { label: 'team.prompt', path: '/prompts/team.prompt' },
          ]}
        />
      </ProjectsContext.Provider>,
    );

    expect(screen.getByRole('link', { name: 'Team' })).toHaveAttribute(
      'href',
      '/gen-ai-studio/prompts/prompts/team?workspace=my-project',
    );
  });
});
