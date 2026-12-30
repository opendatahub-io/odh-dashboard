import * as React from 'react';
import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import {
  WorkingProjectProvider,
  type ProjectIdentity,
} from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import CurrentWorkingProject from '#~/pages/projects/screens/projects/CurrentWorkingProject';

jest.mock('@odh-dashboard/plugin-core/areas', () => ({
  ...jest.requireActual('@odh-dashboard/plugin-core/areas'),
  useIsAreaAvailable: jest.fn(),
}));

const mockUseIsAreaAvailable = jest.mocked(useIsAreaAvailable);

describe('CurrentWorkingProject', () => {
  const activeProject: ProjectIdentity = {
    name: 'project-a',
    displayName: 'Project A',
  };

  it('should render the active project and details link', () => {
    mockUseIsAreaAvailable.mockReturnValue({ status: true } as ReturnType<
      typeof useIsAreaAvailable
    >);
    render(
      <MemoryRouter>
        <WorkingProjectProvider
          projects={[activeProject]}
          activeProject={activeProject}
          onProjectChange={jest.fn()}
        >
          <CurrentWorkingProject />
        </WorkingProjectProvider>
      </MemoryRouter>,
    );

    expect(screen.getByTestId('current-working-project')).toHaveTextContent(
      'Current working project',
    );
    expect(screen.getByTestId('current-working-project')).toHaveTextContent('Project A');
    expect(screen.getByTestId('current-working-project-link')).toHaveAttribute(
      'href',
      '/projects/project-a',
    );
    expect(screen.getByTestId('current-working-project-help')).toBeInTheDocument();
  });

  it('should render nothing when no active project exists', () => {
    mockUseIsAreaAvailable.mockReturnValue({ status: true } as ReturnType<
      typeof useIsAreaAvailable
    >);
    render(
      <MemoryRouter>
        <WorkingProjectProvider projects={[]} activeProject={null} onProjectChange={jest.fn()}>
          <CurrentWorkingProject />
        </WorkingProjectProvider>
      </MemoryRouter>,
    );

    expect(screen.queryByTestId('current-working-project')).not.toBeInTheDocument();
  });

  it('should render nothing when unified project selector is disabled', () => {
    mockUseIsAreaAvailable.mockReturnValue({ status: false } as ReturnType<
      typeof useIsAreaAvailable
    >);

    render(
      <MemoryRouter>
        <WorkingProjectProvider
          projects={[activeProject]}
          activeProject={activeProject}
          onProjectChange={jest.fn()}
        >
          <CurrentWorkingProject />
        </WorkingProjectProvider>
      </MemoryRouter>,
    );

    expect(screen.queryByTestId('current-working-project')).not.toBeInTheDocument();
  });
});
