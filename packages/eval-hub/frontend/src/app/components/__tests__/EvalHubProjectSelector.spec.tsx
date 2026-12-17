import * as React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import * as ModArchCore from 'mod-arch-core';
import { useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import {
  useWorkingProject,
  WorkingProjectStatusValue,
} from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import EvalHubProjectSelector from '~/app/components/EvalHubProjectSelector';

jest.mock('@odh-dashboard/plugin-core/areas', () => ({
  ...jest.requireActual('@odh-dashboard/plugin-core/areas'),
  useIsAreaAvailable: jest.fn(),
}));
jest.mock('@odh-dashboard/ui-core/context/WorkingProjectContext', () => ({
  ...jest.requireActual('@odh-dashboard/ui-core/context/WorkingProjectContext'),
  useWorkingProject: jest.fn(),
}));

const mockNavigate = jest.fn();

jest.mock('react-router-dom', () => ({
  ...jest.requireActual('react-router-dom'),
  useNavigate: () => mockNavigate,
}));

jest.mock('mod-arch-core', () => ({
  useNamespaceSelector: jest.fn(),
}));

jest.mock('@odh-dashboard/ui-core/components/projectSelector/ProjectSelector', () => ({
  __esModule: true,
  default: ({
    onSelection,
    namespace,
    isLoading,
    namespacesOverride,
  }: {
    onSelection: (name: string) => void;
    namespace: string;
    isLoading: boolean;
    namespacesOverride: { name: string; displayName?: string }[];
  }) => (
    <div data-testid="project-selector">
      <span data-testid="selector-namespace">{namespace}</span>
      <span data-testid="selector-loading">{String(isLoading)}</span>
      <span data-testid="selector-options">{JSON.stringify(namespacesOverride)}</span>
      <button data-testid="select-project" onClick={() => onSelection('new-project')}>
        Select
      </button>
    </div>
  ),
}));

const mockUseNamespaceSelector = jest.mocked(ModArchCore.useNamespaceSelector);

describe('EvalHubProjectSelector', () => {
  const mockGetRedirectPath = jest.fn((ns: string) => `/eval-hub/${ns}`);
  const mockUpdatePreferredNamespace = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(useWorkingProject).mockReturnValue({
      status: WorkingProjectStatusValue.Listed,
      projects: [{ name: 'new-project' }],
      activeProject: null,
      selectProject: jest.fn(),
    });
    jest
      .mocked(useIsAreaAvailable)
      .mockReturnValue({ status: false } as ReturnType<typeof useIsAreaAvailable>);
    mockUseNamespaceSelector.mockReturnValue({
      namespaces: [{ name: 'project-a' }, { name: 'new-project' }],
      updatePreferredNamespace: mockUpdatePreferredNamespace,
      namespacesLoaded: true,
      preferredNamespace: undefined,
    } as unknown as ReturnType<typeof ModArchCore.useNamespaceSelector>);
  });

  it('should render the project selector', () => {
    render(
      <MemoryRouter>
        <EvalHubProjectSelector namespace="project-a" getRedirectPath={mockGetRedirectPath} />
      </MemoryRouter>,
    );
    expect(screen.getByTestId('project-selector')).toBeInTheDocument();
  });

  it('should recover using shared projects without writing the legacy preference', () => {
    jest
      .mocked(useIsAreaAvailable)
      .mockReturnValue({ status: true } as ReturnType<typeof useIsAreaAvailable>);
    mockUseNamespaceSelector.mockReturnValue({
      ...mockUseNamespaceSelector(),
      namespaces: [],
      namespacesLoaded: false,
    });
    render(
      <MemoryRouter>
        <EvalHubProjectSelector namespace="project-a" getRedirectPath={mockGetRedirectPath} />
      </MemoryRouter>,
    );
    expect(screen.getByTestId('project-selector')).toBeInTheDocument();
    expect(screen.getByTestId('selector-loading')).toHaveTextContent('false');
    expect(screen.getByTestId('selector-options')).toHaveTextContent(
      JSON.stringify([{ name: 'new-project', displayName: 'new-project' }]),
    );
    fireEvent.click(screen.getByTestId('select-project'));
    expect(mockUpdatePreferredNamespace).not.toHaveBeenCalled();
    expect(jest.mocked(useWorkingProject)().selectProject).not.toHaveBeenCalled();
    expect(mockNavigate).toHaveBeenCalledWith({
      pathname: '/eval-hub/new-project',
      search: '',
    });
  });

  it('should use the shared loading status when UPS is enabled', () => {
    jest
      .mocked(useIsAreaAvailable)
      .mockReturnValue({ status: true } as ReturnType<typeof useIsAreaAvailable>);
    jest.mocked(useWorkingProject).mockReturnValue({
      ...jest.mocked(useWorkingProject)(),
      status: WorkingProjectStatusValue.Loading,
      projects: [],
    });
    render(
      <MemoryRouter>
        <EvalHubProjectSelector getRedirectPath={mockGetRedirectPath} />
      </MemoryRouter>,
    );
    expect(screen.getByTestId('selector-loading')).toHaveTextContent('true');
    fireEvent.click(screen.getByTestId('select-project'));
    expect(mockNavigate).not.toHaveBeenCalled();
    expect(mockUpdatePreferredNamespace).not.toHaveBeenCalled();
  });

  it('should pass namespace to the selector', () => {
    render(
      <MemoryRouter>
        <EvalHubProjectSelector namespace="project-a" getRedirectPath={mockGetRedirectPath} />
      </MemoryRouter>,
    );
    expect(screen.getByTestId('selector-namespace')).toHaveTextContent('project-a');
  });

  it('should pass empty string when namespace is undefined', () => {
    render(
      <MemoryRouter>
        <EvalHubProjectSelector getRedirectPath={mockGetRedirectPath} />
      </MemoryRouter>,
    );
    expect(screen.getByTestId('selector-namespace')).toHaveTextContent('');
  });

  it('should show loading state when namespaces are not loaded', () => {
    mockUseNamespaceSelector.mockReturnValue({
      namespaces: [],
      updatePreferredNamespace: mockUpdatePreferredNamespace,
      namespacesLoaded: false,
      preferredNamespace: undefined,
    } as unknown as ReturnType<typeof ModArchCore.useNamespaceSelector>);

    render(
      <MemoryRouter>
        <EvalHubProjectSelector namespace="project-a" getRedirectPath={mockGetRedirectPath} />
      </MemoryRouter>,
    );
    expect(screen.getByTestId('selector-loading')).toHaveTextContent('true');
  });

  it('should navigate and update preferred namespace on selection', () => {
    render(
      <MemoryRouter>
        <EvalHubProjectSelector namespace="project-a" getRedirectPath={mockGetRedirectPath} />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByTestId('select-project'));

    expect(mockUpdatePreferredNamespace).toHaveBeenCalledWith({ name: 'new-project' });
    expect(mockGetRedirectPath).toHaveBeenCalledWith('new-project');
    expect(mockNavigate).toHaveBeenCalledWith({
      pathname: '/eval-hub/new-project',
      search: '',
    });
  });

  it('should preserve the current search params when changing projects', () => {
    render(
      <MemoryRouter initialEntries={['/eval-hub/project-a?tab=runs']}>
        <EvalHubProjectSelector namespace="project-a" getRedirectPath={mockGetRedirectPath} />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByTestId('select-project'));

    expect(mockNavigate).toHaveBeenCalledWith({
      pathname: '/eval-hub/new-project',
      search: '?tab=runs',
    });
  });
});
