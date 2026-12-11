import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import { FlexItem } from '@patternfly/react-core';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import {
  useWorkingProject,
  WorkingProjectStatusValue,
} from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import { usePreferredNamespaceRedirect } from '~/app/hooks/usePreferredNamespaceRedirect';
import AutoragExperimentsPage from '~/app/pages/AutoragExperimentsPage';

jest.mock('@patternfly/react-core', () => {
  const actual =
    jest.requireActual<typeof import('@patternfly/react-core')>('@patternfly/react-core');
  return { ...actual, FlexItem: jest.fn(actual.FlexItem) };
});

jest.mock('@odh-dashboard/ui-core/context/WorkingProjectContext', () => ({
  ...jest.requireActual('@odh-dashboard/ui-core/context/WorkingProjectContext'),
  useWorkingProject: jest.fn(),
}));

jest.mock('~/app/hooks/usePreferredNamespaceRedirect', () => ({
  usePreferredNamespaceRedirect: jest.fn(),
}));

let mockListStatusReport: { loaded: boolean; hasExperiments: boolean } = {
  loaded: false,
  hasExperiments: false,
};

/** Captures payloads passed to onExperimentsListStatus from the mock child (passive useEffect; matches prod). */
const autoragMockChildNotifyLog: { loaded: boolean; hasExperiments: boolean }[] = [];

jest.mock('~/app/components/experiments/AutoragExperiments', () => {
  const R = jest.requireActual<typeof import('react')>('react');
  const router = jest.requireActual<typeof import('react-router')>('react-router');
  function MockAutoragExperiments({
    onExperimentsListStatus,
  }: {
    onExperimentsListStatus?: (s: { loaded: boolean; hasExperiments: boolean }) => void;
  }) {
    const { namespace } = router.useParams();
    R.useEffect(() => {
      const snapshot = { ...mockListStatusReport };
      autoragMockChildNotifyLog.push(snapshot);
      onExperimentsListStatus?.(snapshot);
    }, [namespace, mockListStatusReport.loaded, mockListStatusReport.hasExperiments]);
    return <div data-testid="mock-autorag-experiments" />;
  }
  return { __esModule: true, default: MockAutoragExperiments };
});

const mockUseNamespaceSelector = jest.fn();
jest.mock('mod-arch-core', () => ({
  ...jest.requireActual('mod-arch-core'),
  useNamespaceSelector: () => mockUseNamespaceSelector(),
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
  TitleWithIcon: ({ title }: { title: string }) => <span>{title}</span>,
  ProjectObjectType: { pipelineExperiment: 'pipelineExperiment' },
}));

const defaultNamespaceSelector = {
  namespaces: [{ name: 'test-ns' }, { name: 'other-ns' }],
  namespacesLoaded: true,
  namespacesLoadError: undefined,
};

let location: ReturnType<typeof useLocation>;
const LocationObserver = () => {
  location = useLocation();
  return null;
};

function uiAtPath(initialPath: string) {
  return (
    <MemoryRouter key={initialPath} initialEntries={[initialPath]}>
      <LocationObserver />
      <Routes>
        <Route path="/experiments/:namespace?" element={<AutoragExperimentsPage />} />
        <Route path="/projects" element={<div>Projects page</div>} />
      </Routes>
    </MemoryRouter>
  );
}

function renderPage(initialPath: string) {
  return render(uiAtPath(initialPath));
}

describe('AutoragExperimentsPage', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(useWorkingProject).mockReturnValue({
      status: WorkingProjectStatusValue.Listed,
      projects: [{ name: 'test-ns' }, { name: 'other-ns' }],
      activeProject: { name: 'test-ns' },
      selectProject: jest.fn(),
    });
    mockListStatusReport = { loaded: false, hasExperiments: false };
    autoragMockChildNotifyLog.length = 0;
    mockUseNamespaceSelector.mockReturnValue(defaultNamespaceSelector);
  });

  it('should render the header create-run action right-aligned', () => {
    mockListStatusReport = { loaded: true, hasExperiments: true };
    renderPage('/experiments/test-ns');

    expect(screen.getByTestId('autorag-header-create-run-button')).toBeInTheDocument();
    expect(FlexItem).toHaveBeenCalledWith(
      expect.objectContaining({
        align: { default: 'alignRight' },
        children: expect.objectContaining({
          props: expect.objectContaining({ 'data-testid': 'autorag-header-create-run-button' }),
        }),
      }),
      expect.anything(),
    );
  });

  it('should leave bare-route selection to the host project switcher', () => {
    const view = renderPage('/experiments');
    view.rerender(uiAtPath('/experiments'));
    expect(location.pathname).toBe('/experiments');
  });

  it('does not show header create run button while list status is loading', () => {
    mockListStatusReport = { loaded: false, hasExperiments: false };
    renderPage('/experiments/test-ns');
    expect(screen.queryByTestId('autorag-header-create-run-button')).not.toBeInTheDocument();
  });

  it('does not show header create run button when list is loaded but has no experiments', () => {
    mockListStatusReport = { loaded: true, hasExperiments: false };
    renderPage('/experiments/test-ns');
    expect(screen.queryByTestId('autorag-header-create-run-button')).not.toBeInTheDocument();
  });

  it('shows header create run button when list is loaded and has experiments', () => {
    mockListStatusReport = { loaded: true, hasExperiments: true };
    renderPage('/experiments/test-ns');
    expect(screen.getByTestId('autorag-header-create-run-button')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Create AutoRAG optimization run' }),
    ).toBeInTheDocument();
  });

  it('does not show header create run button when namespace is invalid (empty application state)', () => {
    mockListStatusReport = { loaded: true, hasExperiments: true };
    renderPage('/experiments/unknown-ns');
    expect(screen.queryByTestId('autorag-header-create-run-button')).not.toBeInTheDocument();
  });

  it('does not show header create run button when there are no projects', () => {
    mockListStatusReport = { loaded: true, hasExperiments: true };
    jest.mocked(useWorkingProject).mockReturnValue({
      status: WorkingProjectStatusValue.Listed,
      projects: [],
      activeProject: null,
      selectProject: jest.fn(),
    });
    renderPage('/experiments/test-ns');
    expect(screen.queryByTestId('autorag-header-create-run-button')).not.toBeInTheDocument();
  });

  it('should show the no-projects empty state with a Projects page action', async () => {
    const user = userEvent.setup();
    jest.mocked(useWorkingProject).mockReturnValue({
      status: WorkingProjectStatusValue.Listed,
      projects: [],
      activeProject: null,
      selectProject: jest.fn(),
    });
    renderPage('/experiments');

    expect(screen.getByRole('heading', { name: 'No projects' })).toBeInTheDocument();
    expect(
      screen.getByText('To create an AutoRAG experiment, first create a project.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'AutoRAG Infrastructure' })).toBeInTheDocument();
    expect(screen.queryByTestId('autorag-header-create-run-button')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Go to Projects page' }));

    expect(location.pathname).toBe('/projects');
    expect(screen.getByText('Projects page')).toBeInTheDocument();
  });

  it('hides header CTA during namespace switch until new list status loads', () => {
    mockUseNamespaceSelector.mockReturnValue(defaultNamespaceSelector);

    mockListStatusReport = { loaded: true, hasExperiments: true };
    const { rerender } = renderPage('/experiments/test-ns');
    expect(screen.getByTestId('autorag-header-create-run-button')).toBeInTheDocument();

    mockListStatusReport = { loaded: false, hasExperiments: false };
    rerender(uiAtPath('/experiments/other-ns'));
    expect(screen.queryByTestId('autorag-header-create-run-button')).not.toBeInTheDocument();

    mockListStatusReport = { loaded: true, hasExperiments: false };
    rerender(uiAtPath('/experiments/other-ns'));
    expect(screen.queryByTestId('autorag-header-create-run-button')).not.toBeInTheDocument();

    mockListStatusReport = { loaded: true, hasExperiments: true };
    rerender(uiAtPath('/experiments/other-ns'));
    expect(screen.getByTestId('autorag-header-create-run-button')).toBeInTheDocument();
  });

  it('after namespace change, header stays off until child reports new status (layout reset before passive notify)', () => {
    mockUseNamespaceSelector.mockReturnValue(defaultNamespaceSelector);

    mockListStatusReport = { loaded: true, hasExperiments: true };
    const { rerender } = renderPage('/experiments/test-ns');
    expect(screen.getByTestId('autorag-header-create-run-button')).toBeInTheDocument();

    const notifyCountBeforeSwitch = autoragMockChildNotifyLog.length;

    mockListStatusReport = { loaded: false, hasExperiments: false };
    rerender(uiAtPath('/experiments/other-ns'));

    expect(screen.queryByTestId('autorag-header-create-run-button')).not.toBeInTheDocument();

    const notifiesFromNewMount = autoragMockChildNotifyLog.slice(notifyCountBeforeSwitch);
    expect(notifiesFromNewMount[0]).toEqual({ loaded: false, hasExperiments: false });

    mockListStatusReport = { loaded: true, hasExperiments: true };
    rerender(uiAtPath('/experiments/other-ns'));
    expect(screen.getByTestId('autorag-header-create-run-button')).toBeInTheDocument();
  });

  it('keeps the legacy project redirect and page content in standalone mode', () => {
    mockListStatusReport = { loaded: true, hasExperiments: false };
    jest.mocked(useWorkingProject).mockReturnValue({
      status: WorkingProjectStatusValue.ProviderAbsent,
      projects: [],
      activeProject: null,
      selectProject: jest.fn(),
    });
    mockUseNamespaceSelector.mockReturnValue(defaultNamespaceSelector);

    renderPage('/experiments/test-ns');

    expect(screen.getByTestId('mock-autorag-experiments')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'No projects' })).not.toBeInTheDocument();
    expect(usePreferredNamespaceRedirect).toHaveBeenCalled();
  });

  it('leaves the legacy project redirect to the host when projects come from the host', () => {
    renderPage('/experiments/test-ns');

    expect(screen.getByTestId('mock-autorag-experiments')).toBeInTheDocument();
    expect(usePreferredNamespaceRedirect).not.toHaveBeenCalled();
  });
});
