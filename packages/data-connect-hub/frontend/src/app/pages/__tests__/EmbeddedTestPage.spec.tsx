import React from 'react';
import '@testing-library/jest-dom';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { WorkingProjectProvider } from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import { getNamespaces } from '~/app/api/k8s';
import EmbeddedTestPage from '~/app/pages/EmbeddedTestPage';
import type { EmbeddableConnectionSelectorProps, EmbeddableConnectionWizardProps } from '~/types';

jest.mock('~/app/api/k8s', () => ({ getNamespaces: jest.fn() }));
jest.mock('~/app/components/EmbeddableConnectionSelector/EmbeddableConnectionSelector', () => ({
  __esModule: true,
  default: ({ namespace }: EmbeddableConnectionSelectorProps) => (
    <div data-testid="test-selector-namespace">{namespace}</div>
  ),
}));
jest.mock('~/app/components/EmbeddableConnectionWizard/EmbeddableConnectionWizard', () => ({
  __esModule: true,
  default: ({ namespace }: EmbeddableConnectionWizardProps) => (
    <div data-testid="test-wizard-namespace">{namespace}</div>
  ),
}));

describe('EmbeddedTestPage projects', () => {
  const listNamespaces = jest.fn();
  const namespaces = [
    { name: 'project-one', displayName: 'Project One' },
    { name: 'project-two', displayName: 'Project Two' },
  ];

  const renderPage = (activeProjectName?: string) =>
    render(
      <MemoryRouter>
        <WorkingProjectProvider
          projects={namespaces}
          activeProject={namespaces.find((project) => project.name === activeProjectName) ?? null}
          onProjectChange={() => undefined}
        >
          <EmbeddedTestPage />
        </WorkingProjectProvider>
      </MemoryRouter>,
    );

  beforeEach(() => {
    jest.clearAllMocks();
    listNamespaces.mockResolvedValue(namespaces);
    jest.mocked(getNamespaces).mockReturnValue(listNamespaces);
  });

  it('should populate the real dropdown from DCH when the host project list is empty', async () => {
    const user = userEvent.setup();
    // No ProjectsContext provider: its project list defaults to empty.
    renderPage();

    expect(await screen.findByTestId('test-selector-namespace')).toHaveTextContent('project-one');
    expect(screen.getByTestId('test-wizard-namespace')).toHaveTextContent('project-one');
    await user.click(screen.getByTestId('project-selector-toggle'));
    expect(await screen.findByRole('menuitem', { name: 'Project One' })).toBeInTheDocument();
    await user.click(screen.getByRole('menuitem', { name: 'Project Two' }));

    expect(screen.getByTestId('test-selector-namespace')).toHaveTextContent('project-two');
    expect(screen.getByTestId('test-wizard-namespace')).toHaveTextContent('project-two');
    expect(getNamespaces).toHaveBeenCalledWith('');
    expect(listNamespaces).toHaveBeenCalledTimes(1);
  });

  it('should prefer the active project when it is returned by DCH', async () => {
    renderPage('project-two');
    expect(await screen.findByTestId('test-selector-namespace')).toHaveTextContent('project-two');
  });

  it('should display namespace names when display names are omitted', async () => {
    listNamespaces.mockResolvedValue([{ name: 'project-without-display-name' }]);
    renderPage();

    expect(await screen.findByTestId('test-selector-namespace')).toHaveTextContent(
      'project-without-display-name',
    );
    expect(screen.getByTestId('project-selector-toggle')).toHaveTextContent(
      'project-without-display-name',
    );
  });

  it('should fall back to a DCH project when the active project is not in its list', async () => {
    listNamespaces.mockResolvedValue([namespaces[0]]);
    renderPage('project-two');
    expect(await screen.findByTestId('test-selector-namespace')).toHaveTextContent('project-one');
  });

  it('should disable project selection while the namespace request is pending', () => {
    listNamespaces.mockReturnValue(new Promise(() => undefined));
    renderPage();

    expect(screen.getByTestId('project-selector-toggle')).toBeDisabled();
    expect(screen.queryByTestId('test-selector-namespace')).not.toBeInTheDocument();
  });

  it('should show a project request error instead of an unexplained empty dropdown', async () => {
    listNamespaces.mockRejectedValue(new Error('Namespace service unavailable'));
    renderPage();

    expect(await screen.findByText('Unable to load projects')).toBeInTheDocument();
    expect(screen.getByText('Namespace service unavailable')).toBeInTheDocument();
    expect(screen.getByTestId('project-selector-toggle')).toBeDisabled();
    expect(screen.queryByTestId('test-selector-namespace')).not.toBeInTheDocument();
  });

  it('should explain an empty DCH project list', async () => {
    listNamespaces.mockResolvedValue([]);
    renderPage();

    await waitFor(() => {
      expect(
        screen.getByText('No projects available to test embedded components'),
      ).toBeInTheDocument();
    });
    expect(screen.queryByTestId('test-selector-namespace')).not.toBeInTheDocument();
  });
});
