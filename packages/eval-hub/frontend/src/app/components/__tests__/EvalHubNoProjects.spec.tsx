import * as React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import EvalHubNoProjects from '~/app/components/EvalHubNoProjects';

const LocationPath: React.FC = () => {
  const { pathname } = useLocation();
  return <span data-testid="location-path">{pathname}</span>;
};

const renderWithRouter = () =>
  render(
    <MemoryRouter initialEntries={['/evaluation']}>
      <Routes>
        <Route
          path="/evaluation"
          element={
            <>
              <EvalHubNoProjects />
              <LocationPath />
            </>
          }
        />
        <Route path="/projects" element={<LocationPath />} />
      </Routes>
    </MemoryRouter>,
  );

describe('EvalHubNoProjects', () => {
  it('should render the no projects empty state', () => {
    renderWithRouter();
    expect(screen.getByTestId('eval-hub-no-projects')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'No projects' })).toBeInTheDocument();
  });

  it('should render the instruction body text', () => {
    renderWithRouter();
    expect(
      screen.getByText('To create an evaluation, first create a project.'),
    ).toBeInTheDocument();
  });

  it('should render the empty state illustration', () => {
    renderWithRouter();
    expect(screen.getByAltText('Evaluations')).toBeInTheDocument();
  });

  it('should navigate to the projects page when the action is clicked', () => {
    renderWithRouter();
    fireEvent.click(screen.getByRole('button', { name: 'Go to Projects page' }));

    expect(screen.getByTestId('location-path')).toHaveTextContent('/projects');
  });
});
