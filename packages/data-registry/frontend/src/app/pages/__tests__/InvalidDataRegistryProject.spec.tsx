import * as React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { WorkingProjectProvider } from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import InvalidDataRegistryProject from '~/app/pages/InvalidDataRegistryProject';
import { DATA_REGISTRY_DESCRIPTION } from '~/app/utilities/const';

const LocationCapture: React.FC = () => {
  const location = useLocation();
  return <span data-testid="location">{`${location.pathname}${location.search}`}</span>;
};

describe('InvalidDataRegistryProject', () => {
  it('should list and navigate to supplied projects without a legacy ProjectsContext provider', async () => {
    const selectProject = jest.fn();
    render(
      <MemoryRouter initialEntries={['/ai-hub/data/browse?project=missing']}>
        <WorkingProjectProvider
          projects={[{ name: 'project-a', displayName: 'Project A' }, { name: 'project-b' }]}
          activeProject={null}
          status="route-invalid"
          onProjectChange={selectProject}
        >
          <InvalidDataRegistryProject projectName="missing" />
        </WorkingProjectProvider>
        <LocationCapture />
      </MemoryRouter>,
    );

    expect(screen.queryByRole('heading', { name: 'Data assets' })).not.toBeInTheDocument();
    expect(screen.queryByText('No projects')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Select project/i }));
    fireEvent.change(screen.getByPlaceholderText('Project name'), {
      target: { value: 'project-b' },
    });
    const destination = screen.getByRole('menuitem', { name: 'project-b' });
    expect(destination).toHaveAttribute('href', '/ai-hub/data/browse?project=project-b');
    fireEvent.click(destination);
    expect(selectProject).toHaveBeenCalledWith({ name: 'project-b' });
    await waitFor(() =>
      expect(screen.getByTestId('location').textContent).toBe(
        '/ai-hub/data/browse?project=project-b',
      ),
    );
  });

  it('should render the Data Registry header and standard invalid-project empty state when requested', () => {
    render(
      <MemoryRouter initialEntries={['/ai-hub/data/browse/assets/table/missing/default/asset']}>
        <WorkingProjectProvider
          projects={[{ name: 'project-a', displayName: 'Project A' }]}
          activeProject={null}
          status="route-invalid"
          onProjectChange={jest.fn()}
        >
          <InvalidDataRegistryProject projectName="missing" showHeader />
        </WorkingProjectProvider>
      </MemoryRouter>,
    );

    expect(screen.getByRole('heading', { name: 'Data assets' })).toBeInTheDocument();
    expect(screen.getByText(DATA_REGISTRY_DESCRIPTION)).toBeInTheDocument();
    expect(screen.getByTestId('empty-state-title')).toHaveTextContent(
      'Project missing was not found.',
    );
    expect(screen.getByTestId('empty-state-title').querySelector('svg')).toBeInTheDocument();
  });
});
