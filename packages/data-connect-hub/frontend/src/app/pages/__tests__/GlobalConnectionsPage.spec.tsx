import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/jest-globals';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { useNamespaceSelector } from 'mod-arch-core';
import { useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import {
  useWorkingProject,
  WorkingProjectStatusValue,
} from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import GlobalConnectionsPage from '~/app/pages/GlobalConnectionsPage';

jest.mock('mod-arch-core', () => ({ useNamespaceSelector: jest.fn() }));
jest.mock('@odh-dashboard/plugin-core/areas', () => ({
  SupportedArea: { UNIFIED_PROJECT_SELECTOR: 'unified-project-selector' },
  useIsAreaAvailable: jest.fn(),
}));
jest.mock('@odh-dashboard/ui-core/context/WorkingProjectContext', () => ({
  WorkingProjectStatusValue: {
    Listed: 'listed',
    Loading: 'loading',
    ProjectSourceError: 'project-source-error',
  },
  useWorkingProject: jest.fn(),
}));
jest.mock('@odh-dashboard/ui-core/components/projectSelector/ProjectSelector', () => ({
  __esModule: true,
  default: ({ onSelection }: { onSelection: (project: string) => void }) => (
    <button type="button" data-testid="project-selector" onClick={() => onSelection('project-2')}>
      Select project 2
    </button>
  ),
}));

const renderPage = () =>
  render(
    <MemoryRouter initialEntries={['/settings/connections']}>
      <GlobalConnectionsPage />
    </MemoryRouter>,
  );

describe('GlobalConnectionsPage', () => {
  beforeEach(() => {
    jest
      .mocked(useIsAreaAvailable)
      .mockReturnValue({ status: false } as ReturnType<typeof useIsAreaAvailable>);
    jest.mocked(useNamespaceSelector).mockReturnValue({
      namespaces: [
        { name: 'project-1', displayName: 'Project 1' },
        { name: 'project-2', displayName: 'Project 2' },
      ],
      preferredNamespace: { name: 'project-1', displayName: 'Project 1' },
      updatePreferredNamespace: jest.fn(),
      namespacesLoaded: true,
      namespacesLoadError: undefined,
      initializationError: undefined,
      clearStoredNamespace: jest.fn(),
    });
    jest.mocked(useWorkingProject).mockReturnValue({
      projects: [{ name: 'masthead-project', displayName: 'Masthead project' }],
      status: WorkingProjectStatusValue.Listed,
      activeProject: { name: 'masthead-project', displayName: 'Masthead project' },
      selectProject: jest.fn(() => undefined),
    });
  });

  it('should show the warning for the current, changed, or removed source', async () => {
    const user = userEvent.setup();
    renderPage();
    const source = screen.getByTestId('global-connections-source');
    const save = screen.getByTestId('global-connections-save');
    expect(save).toBeDisabled();

    await user.selectOptions(source, 'project-1');
    expect(screen.getByText('Access will be revoked')).toBeVisible();
    await user.click(save);

    expect(screen.getByText('Connections will be shared')).toBeVisible();
    expect(save).toBeDisabled();

    await user.click(screen.getByTestId('project-selector'));
    expect(source).toHaveValue('project-1');

    await user.selectOptions(source, 'project-2');
    expect(screen.getByText('Access will be revoked')).toBeVisible();
    await user.selectOptions(source, '');
    expect(screen.getByText('Access will be revoked')).toBeVisible();
    expect(save).toBeEnabled();
  });

  it('should use masthead projects for the source dropdown when the unified selector is enabled', () => {
    jest
      .mocked(useIsAreaAvailable)
      .mockReturnValue({ status: true } as ReturnType<typeof useIsAreaAvailable>);
    renderPage();

    expect(screen.queryByTestId('project-selector')).not.toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Masthead project' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'Project 1' })).not.toBeInTheDocument();
  });
});
