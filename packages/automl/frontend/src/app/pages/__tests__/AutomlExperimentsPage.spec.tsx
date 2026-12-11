import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';
import React from 'react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { usePreferredNamespaceRedirect } from '~/app/hooks/usePreferredNamespaceRedirect';
import AutomlExperimentsPage from '~/app/pages/AutomlExperimentsPage';

let mockListStatusReport: { loaded: boolean; hasExperiments: boolean } = {
  loaded: false,
  hasExperiments: false,
};

jest.mock('~/app/components/experiments/AutomlExperiments', () => {
  const R = jest.requireActual<typeof import('react')>('react');
  const router = jest.requireActual<typeof import('react-router')>('react-router');
  function MockAutomlExperiments({
    onExperimentsListStatus,
  }: {
    onExperimentsListStatus?: (s: { loaded: boolean; hasExperiments: boolean }) => void;
  }) {
    const { namespace } = router.useParams();
    R.useEffect(() => {
      const snapshot = { ...mockListStatusReport };
      onExperimentsListStatus?.(snapshot);
    }, [namespace, mockListStatusReport.loaded, mockListStatusReport.hasExperiments]);
    return <div data-testid="mock-automl-experiments" />;
  }
  return { __esModule: true, default: MockAutomlExperiments };
});

// The unified selector derives projects from WorkingProjectContext; the legacy hook only
// supplies the remaining fields, so it intentionally reports no namespaces here.
jest.mock('~/app/hooks/usePreferredNamespaceRedirect', () => ({
  usePreferredNamespaceRedirect: jest.fn(),
}));

const mockUseNamespaceSelector = jest.fn();
jest.mock('mod-arch-core', () => ({
  ...jest.requireActual('mod-arch-core'),
  useNamespaceSelector: () => mockUseNamespaceSelector(),
}));

const mockUseWorkingProject = jest.fn();
jest.mock('@odh-dashboard/ui-core/context/WorkingProjectContext', () => ({
  ...jest.requireActual('@odh-dashboard/ui-core/context/WorkingProjectContext'),
  useWorkingProject: () => mockUseWorkingProject(),
}));

jest.mock('mod-arch-shared', () => ({
  ApplicationsPage: ({
    children,
    headerContent,
    empty,
    loaded,
    emptyStatePage,
  }: {
    children: React.ReactNode;
    headerContent?: React.ReactNode;
    empty: boolean;
    loaded: boolean;
    emptyStatePage: React.ReactNode;
  }) => (
    <div data-testid="applications-page">
      {loaded && !empty && headerContent ? (
        <div data-testid="page-header">{headerContent}</div>
      ) : null}
      {empty ? emptyStatePage : null}
      {loaded && !empty ? children : null}
    </div>
  ),
}));

jest.mock('~/app/components/common/AutomlHeader/AutomlHeader', () => ({
  __esModule: true,
  default: () => <span>AutoML</span>,
}));

const listedProjects = [
  { name: 'test-ns', displayName: 'test-ns' },
  { name: 'other-ns', displayName: 'other-ns' },
];

const listedWorkingProject = {
  projects: listedProjects,
  activeProject: listedProjects[0],
  selectProject: jest.fn(),
  status: 'listed',
};

const loadingWorkingProject = {
  projects: [],
  activeProject: null,
  selectProject: jest.fn(),
  status: 'loading',
};

const noProjectsWorkingProject = {
  projects: [],
  activeProject: null,
  selectProject: jest.fn(),
  status: 'empty-list',
};

const standaloneWorkingProject = {
  projects: [],
  activeProject: null,
  selectProject: jest.fn(),
  status: 'provider-absent',
};

function uiAtPath(initialPath: string) {
  return (
    <MemoryRouter key={initialPath} initialEntries={[initialPath]}>
      <Routes>
        <Route path="/experiments/:namespace?" element={<AutomlExperimentsPage />} />
      </Routes>
    </MemoryRouter>
  );
}

function renderPage(initialPath: string) {
  return render(uiAtPath(initialPath));
}

describe('AutomlExperimentsPage', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockListStatusReport = { loaded: false, hasExperiments: false };
    mockUseNamespaceSelector.mockReturnValue({
      namespaces: [],
      updatePreferredNamespace: jest.fn(),
      namespacesLoaded: true,
      namespacesLoadError: undefined,
    });
    mockUseWorkingProject.mockReturnValue(listedWorkingProject);
  });

  it('does not show header create experiment button while list status is loading', () => {
    mockListStatusReport = { loaded: false, hasExperiments: false };
    renderPage('/experiments/test-ns');
    expect(screen.queryByTestId('automl-header-create-experiment-button')).not.toBeInTheDocument();
  });

  it('does not show header create experiment button when list is loaded but has no experiments', () => {
    mockListStatusReport = { loaded: true, hasExperiments: false };
    renderPage('/experiments/test-ns');
    expect(screen.queryByTestId('automl-header-create-experiment-button')).not.toBeInTheDocument();
  });

  it('shows header create experiment button when list is loaded and has experiments', () => {
    mockListStatusReport = { loaded: true, hasExperiments: true };
    renderPage('/experiments/test-ns');
    expect(screen.getByTestId('automl-header-create-experiment-button')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Create AutoML optimization run' }),
    ).toBeInTheDocument();
  });

  it('does not show header create experiment button when namespace is invalid (empty application state)', () => {
    mockListStatusReport = { loaded: true, hasExperiments: true };
    renderPage('/experiments/unknown-ns');
    expect(screen.queryByTestId('automl-header-create-experiment-button')).not.toBeInTheDocument();
    expect(screen.getByText('Project not found')).toBeInTheDocument();
    expect(screen.getByText(/Project unknown-ns was not found/)).toBeInTheDocument();
  });

  it('does not show header create experiment button when there are no projects', () => {
    mockListStatusReport = { loaded: true, hasExperiments: true };
    mockUseWorkingProject.mockReturnValue(noProjectsWorkingProject);
    renderPage('/experiments/test-ns');
    expect(screen.queryByTestId('automl-header-create-experiment-button')).not.toBeInTheDocument();
    expect(screen.getByText('No projects')).toBeInTheDocument();
  });

  it('does not show page content while the project source is loading', () => {
    mockListStatusReport = { loaded: true, hasExperiments: true };
    mockUseWorkingProject.mockReturnValue(loadingWorkingProject);
    renderPage('/experiments/test-ns');
    expect(screen.queryByTestId('mock-automl-experiments')).not.toBeInTheDocument();
    expect(screen.queryByTestId('automl-header-create-experiment-button')).not.toBeInTheDocument();
  });

  it('hides header CTA during namespace switch until new list status loads', () => {
    mockListStatusReport = { loaded: true, hasExperiments: true };
    const { rerender } = renderPage('/experiments/test-ns');
    expect(screen.getByTestId('automl-header-create-experiment-button')).toBeInTheDocument();

    mockListStatusReport = { loaded: false, hasExperiments: false };
    rerender(uiAtPath('/experiments/other-ns'));
    expect(screen.queryByTestId('automl-header-create-experiment-button')).not.toBeInTheDocument();

    mockListStatusReport = { loaded: true, hasExperiments: false };
    rerender(uiAtPath('/experiments/other-ns'));
    expect(screen.queryByTestId('automl-header-create-experiment-button')).not.toBeInTheDocument();

    mockListStatusReport = { loaded: true, hasExperiments: true };
    rerender(uiAtPath('/experiments/other-ns'));
    expect(screen.getByTestId('automl-header-create-experiment-button')).toBeInTheDocument();
  });

  it('keeps the legacy project redirect and page content in standalone mode', () => {
    mockListStatusReport = { loaded: true, hasExperiments: false };
    mockUseWorkingProject.mockReturnValue(standaloneWorkingProject);
    mockUseNamespaceSelector.mockReturnValue({
      namespaces: [{ name: 'test-ns', displayName: 'test-ns' }],
      namespacesLoaded: true,
      namespacesLoadError: undefined,
      updatePreferredNamespace: jest.fn(),
    });

    renderPage('/experiments/test-ns');

    expect(screen.getByTestId('mock-automl-experiments')).toBeInTheDocument();
    expect(screen.queryByText('No projects')).not.toBeInTheDocument();
    expect(usePreferredNamespaceRedirect).toHaveBeenCalled();
  });

  it('leaves the legacy project redirect to the host when projects come from the host', () => {
    renderPage('/experiments/test-ns');

    expect(screen.getByTestId('mock-automl-experiments')).toBeInTheDocument();
    expect(usePreferredNamespaceRedirect).not.toHaveBeenCalled();
  });
});
