/* eslint-disable camelcase */
import * as React from 'react';
import { screen, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { setupTrackingTest } from '~/__tests__/unit/testUtils/setupTrackingTest';
import { EvaluationJob, EvaluationJobsResult, HardwareProfileInfo } from '~/app/types';
import { mockEvaluationJob } from '~/__tests__/unit/testUtils/mockEvaluationData';
import { evaluationCreateCollectionEntryRoute } from '~/app/routes';
import {
  mockBenchmarkSuiteCollections,
  mockCuratedBenchmarkSuiteCollections,
} from '~/app/mockBenchmarkSuiteCollections';
import EvaluationsPage from '~/app/pages/EvaluationsPage';

import { EVAL_HUB_EVENTS } from '~/app/tracking/evalhubTrackingConstants';

const { mockTrackEvent, render } = setupTrackingTest();

const mockRefresh = jest.fn();

const mockUseCollectionsQuery = jest.fn();
const mockUseDeleteCollectionMutation = jest.fn();
const mockDeleteCollection = jest.fn();
const mockNotificationSuccess = jest.fn();
const mockNotificationError = jest.fn();
const mockUseEvaluationJobs = jest.fn<
  [EvaluationJobsResult, boolean, Error | undefined, jest.Mock],
  []
>();
const mockUseCanCreateCollections = jest.fn();

const mockUseEvalHubHealth = jest.fn<
  { isHealthy: boolean; loaded: boolean; error: Error | undefined },
  []
>();

jest.mock('~/app/hooks/useEvaluationJobs', () => ({
  useEvaluationJobs: () => mockUseEvaluationJobs(),
}));

jest.mock('~/app/hooks/useEvalHubHealth', () => ({
  __esModule: true,
  default: () => mockUseEvalHubHealth(),
}));

const mockUseEvaluationJobDetailPolling = jest.fn<
  { polledJobDataMap: Map<string, EvaluationJob>; isWarning: boolean },
  []
>();

jest.mock('~/app/hooks/useEvaluationJobDetailPolling', () => ({
  __esModule: true,
  default: () => mockUseEvaluationJobDetailPolling(),
}));

const mockUseHardwareProfiles = jest.fn<
  {
    profiles: HardwareProfileInfo[];
    loaded: boolean;
    error: Error | undefined;
    compatibilityError: Error | undefined;
  },
  []
>();

jest.mock('~/app/hooks/useHardwareProfiles', () => ({
  useHardwareProfiles: () => mockUseHardwareProfiles(),
}));

const mockUseUser = jest.fn<{ clusterAdmin: boolean }, []>();

jest.mock('~/app/hooks/useUser', () => ({
  __esModule: true,
  default: () => mockUseUser(),
}));

jest.mock('@odh-dashboard/ui-core', () => ({
  ...jest.requireActual('@odh-dashboard/ui-core'),
  WhosMyAdministrator: () => <div data-testid="whos-my-administrator" />,
  ...require('~/__tests__/unit/testUtils/mocks').mockApplicationsPageModule(),
}));

jest.mock('mod-arch-core', () => ({
  NotificationContext: jest.requireActual('react').createContext({
    notificationCount: 0,
    updateNotificationCount: jest.fn(),
    dispatch: jest.fn(),
  }),
  useNamespaceSelector: jest.fn().mockReturnValue({
    namespaces: [{ name: 'test-project' }],
    updatePreferredNamespace: jest.fn(),
    namespacesLoaded: true,
  }),
  asEnumMember: jest.fn((val: unknown) => val),
  DeploymentMode: { Federated: 'federated', Standalone: 'standalone', Kubeflow: 'kubeflow' },
  handleRestFailures: jest.fn((p: Promise<unknown>) => p),
  restDELETE: jest.fn(),
  restGET: jest.fn(),
  isModArchResponse: jest.fn(() => true),
}));

jest.mock('~/app/components/EvaluationStatusModal', () => ({
  __esModule: true,
  default: ({
    job,
    namespace,
    polledJobData,
  }: {
    job?: unknown;
    namespace: string;
    polledJobData?: { hardware_config?: { queue?: { name?: string } } };
  }) =>
    job ? (
      <div
        data-testid="evaluation-status-modal"
        data-namespace={namespace}
        data-queue={polledJobData?.hardware_config?.queue?.name ?? 'none'}
      />
    ) : null,
}));

jest.mock('~/app/components/StartEvaluationRunModal', () => ({
  __esModule: true,
  default: ({
    collection,
    isOpen,
    onSuccess,
  }: {
    collection?: { name: string };
    isOpen: boolean;
    onSuccess?: () => void;
  }) =>
    isOpen ? (
      <>
        <div data-testid="evaluations-page-start-evaluation-run-modal">{collection?.name}</div>
        <button type="button" data-testid="evaluation-run-success" onClick={onSuccess} />
      </>
    ) : null,
}));

jest.mock('~/app/components/CuratedSuiteRunModal', () => ({
  __esModule: true,
  default: ({
    collection,
    isOpen,
    onSuccess,
  }: {
    collection?: { name: string };
    isOpen: boolean;
    onSuccess?: () => void;
  }) =>
    isOpen ? (
      <>
        <div data-testid="curated-suite-start-evaluation-run-modal">{collection?.name}</div>
        <button type="button" data-testid="curated-suite-run-success" onClick={onSuccess} />
      </>
    ) : null,
}));

// Lazy-loaded in the page; stub so the header-import test does not depend on
// chunk loading / Monaco in jsdom (same pattern as the other page modals).
jest.mock('~/app/components/ImportCollectionModal', () => ({
  __esModule: true,
  default: ({ isOpen }: { isOpen: boolean }) =>
    isOpen ? <div data-testid="import-collection-modal" /> : null,
}));

jest.mock('~/app/context/CollectionsContext', () => ({
  useCollectionsContext: jest.fn().mockReturnValue({
    response: { items: [] },
    loaded: true,
    loadError: undefined,
    refresh: jest.fn(),
  }),
}));

jest.mock('~/app/hooks/collections', () => ({
  useCollectionsQuery: (...args: unknown[]) => mockUseCollectionsQuery(...args),
  useDeleteCollectionMutation: (...args: unknown[]) => mockUseDeleteCollectionMutation(...args),
  useCanCreateCollections: (...args: unknown[]) => mockUseCanCreateCollections(...args),
  useImportCollectionMutation: () => ({
    isPending: false,
    reset: jest.fn(),
    mutate: jest.fn(),
  }),
}));

jest.mock('~/app/hooks/useProviders', () => ({
  useProviders: () => ({ providers: [], loaded: true, loadError: undefined }),
}));

// Monaco cannot run in jsdom; the import dialog's code editor is stubbed.
jest.mock('monaco-editor', () => ({ __esModule: true, editor: {} }), { virtual: true });
jest.mock('@monaco-editor/react', () => ({ loader: { config: jest.fn() } }));
jest.mock('@patternfly/react-code-editor', () => ({
  ...jest.requireActual('@patternfly/react-code-editor'),
  CodeEditor: () => null,
}));

jest.mock('~/app/hooks/useNotification', () => ({
  useNotification: () => ({
    success: mockNotificationSuccess,
    error: mockNotificationError,
  }),
}));

jest.mock('@odh-dashboard/internal/concepts/projects/ProjectIconWithSize', () =>
  require('~/__tests__/unit/testUtils/mocks').mockProjectIconWithSizeModule(),
);

jest.mock('@odh-dashboard/internal/types', () =>
  require('~/__tests__/unit/testUtils/mocks').mockIconSizeModule(),
);

jest.mock('@odh-dashboard/ui-core/components/projectSelector/ProjectSelector', () =>
  require('~/__tests__/unit/testUtils/mocks').mockProjectSelectorModule(),
);

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: false } },
});

const LocationDisplay: React.FC = () => {
  const { pathname, search, state } = useLocation();
  return (
    <>
      <div data-testid="location-pathname">{pathname}</div>
      <div data-testid="location-search">{search}</div>
      <div data-testid="location-state">{JSON.stringify(state ?? null)}</div>
    </>
  );
};

describe('EvaluationsPage', () => {
  const renderPage = (namespace: string, search = '') =>
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={[`/${namespace}${search}`]}>
          <LocationDisplay />
          <Routes>
            <Route path="/:namespace" element={<EvaluationsPage />} />
            <Route path="/evaluation/:namespace/create-suite" element={<div />} />
            <Route path="/evaluation/:namespace/create/collections/new" element={<div />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

  const selectRunsTab = () => {
    fireEvent.click(screen.getByTestId('runs-tab'));
  };

  const clickFilterOption = (testId: string) => {
    fireEvent.click(within(screen.getByTestId(testId)).getByRole('checkbox'));
  };

  beforeEach(() => {
    jest.clearAllMocks();
    queryClient.clear();
    mockUseEvalHubHealth.mockReturnValue({ isHealthy: true, loaded: true, error: undefined });
    mockUseEvaluationJobs.mockReturnValue([
      { jobs: [], totalCount: 0, truncated: false },
      true,
      undefined,
      mockRefresh,
    ]);
    mockUseUser.mockReturnValue({ clusterAdmin: true });
    mockUseCanCreateCollections.mockReturnValue({ data: true, isError: false, isPending: false });
    mockUseEvaluationJobDetailPolling.mockReturnValue({
      polledJobDataMap: new Map(),
      isWarning: false,
    });
    mockUseHardwareProfiles.mockReturnValue({
      profiles: [],
      loaded: true,
      error: undefined,
      compatibilityError: undefined,
    });
    mockDeleteCollection.mockResolvedValue(undefined);
    mockUseDeleteCollectionMutation.mockReturnValue({
      error: null,
      isPending: false,
      mutateAsync: mockDeleteCollection,
      reset: jest.fn(),
    });
    mockUseCollectionsQuery.mockImplementation((_namespace: string, scope?: string) => ({
      data: {
        items:
          scope === 'system'
            ? mockCuratedBenchmarkSuiteCollections()
            : mockBenchmarkSuiteCollections(),
      },
      isLoading: false,
      error: null,
    }));
  });

  it('should show the Technology Preview inline notification above the tabs', () => {
    renderPage('test-project');
    const alert = screen.getByTestId('evalhub-tech-preview-alert');
    expect(alert).toBeInTheDocument();
    expect(alert).toHaveTextContent(
      'The AI Evaluations UI is in Technology Preview; the AI Evaluations back end is Generally Available.',
    );
    // The notification sits above the page tabs.
    expect(alert.compareDocumentPosition(screen.getByTestId('evaluations-page-tabs'))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
  });

  it('should default to the Gallery tab with curated suite filters', () => {
    renderPage('test-project');
    expect(screen.getByTestId('applications-page')).toBeInTheDocument();
    expect(screen.getByText('Evaluations')).toBeInTheDocument();
    expect(screen.getByTestId('gallery-tab')).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByTestId('gallery-tab-content')).toBeInTheDocument();
    expect(screen.getByTestId('gallery-tab-description')).toHaveTextContent(
      'Browse and run benchmark collections curated by Red Hat. Collections that you run are saved to the Custom collections tab for easy access.',
    );
    expect(screen.queryByTestId('create-suite-card')).not.toBeInTheDocument();
    expect(screen.getByTestId('benchmark-suite-card-clawbench')).toBeInTheDocument();
    expect(
      screen.getByTestId('benchmark-suite-card-curated-open-llm-leaderboard-v2'),
    ).toBeInTheDocument();
    expect(screen.getByTestId('benchmark-suites-category-filter')).toBeInTheDocument();
    expect(screen.getByTestId('benchmark-suites-more-filters-toggle')).toHaveTextContent(
      'Show more filters',
    );
    expect(screen.queryByTestId('benchmark-suites-industry-filter')).not.toBeInTheDocument();
    expect(screen.queryByTestId('benchmark-suites-tags-filter')).not.toBeInTheDocument();
    expect(screen.queryByTestId('benchmark-suites-task-filter')).not.toBeInTheDocument();
    expect(screen.queryByTestId('benchmark-suites-modality-filter')).not.toBeInTheDocument();
    // TEMP: Keep model-only behavior until EvalHub supports more evaluation_targets; restore this code when support is added.
    /*
    expect(screen.getByTestId('benchmark-suites-evaluates-filter')).toBeInTheDocument();
    */
    expect(screen.getByTestId('benchmark-suites-benchmarks-filter')).toBeInTheDocument();
    const filterOrder = [
      'benchmark-suites-category-filter',
      'benchmark-suites-benchmarks-filter',
      'benchmark-suites-metrics-filter',
      // TEMP: Keep model-only behavior until EvalHub supports more evaluation_targets; restore this code when support is added.
      // 'benchmark-suites-evaluates-filter',
    ];
    filterOrder.slice(0, -1).forEach((filterId, index) => {
      expect(
        screen
          .getByTestId(filterId)
          .compareDocumentPosition(screen.getByTestId(filterOrder[index + 1])),
      ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    });
    expect(screen.queryByTestId('benchmark-suites-pagination-top')).not.toBeInTheDocument();
    expect(screen.queryByTestId('benchmark-suites-sort-toggle')).not.toBeInTheDocument();
    expect(screen.getByPlaceholderText('Search collections')).toBeInTheDocument();
    expect(screen.getByTestId('page-description')).toHaveTextContent(
      'Evaluate models using curated benchmark collections. Start with a curated collection, customize it, or create your own. Add a collection to your project to use it in your evaluations.',
    );
  });

  it('should navigate to collection creation from the page header', () => {
    renderPage('test-project');

    fireEvent.click(screen.getByTestId('create-suite-header-button'));

    expect(screen.getByTestId('location-pathname')).toHaveTextContent(
      evaluationCreateCollectionEntryRoute('test-project'),
    );
  });

  it('disables the create entry point when collection creation permission is denied', () => {
    mockUseCanCreateCollections.mockReturnValue({ data: false, isError: false, isPending: false });
    renderPage('test-project');

    expect(screen.getByTestId('create-suite-header-button')).toBeDisabled();
  });

  it('should show prerequisites and gate only judge-model suites behind customization', () => {
    const ids = ['trustworthiness-v1', 'tool-use-v1', 'multimodal-v1', 'unmapped-suite'];
    const collections = mockCuratedBenchmarkSuiteCollections()
      .slice(0, ids.length)
      .map((collection, index) => ({
        ...collection,
        resource: { ...collection.resource, id: ids[index] },
        benchmarks: collection.benchmarks?.map((benchmark, benchmarkIndex) =>
          index === 0 && benchmarkIndex === 0
            ? { ...benchmark, parameters: { ...benchmark.parameters, judge_model: '' } }
            : benchmark,
        ),
      }));
    mockUseCollectionsQuery.mockImplementation((_namespace: string, scope?: string) => ({
      data: {
        items: scope === 'system' ? collections : mockBenchmarkSuiteCollections(),
      },
      isLoading: false,
      error: null,
    }));

    renderPage('test-project');

    expect(
      screen.getByTestId('benchmark-suite-card-prerequisite-trustworthiness-v1'),
    ).toHaveTextContent('Requires a judge model.');
    expect(screen.getByTestId('benchmark-suite-card-prerequisite-tool-use-v1')).toHaveTextContent(
      'Requires a model that supports multiple tool/function calls.',
    );
    expect(screen.getByTestId('benchmark-suite-card-prerequisite-multimodal-v1')).toHaveTextContent(
      'Requires a vision-language model that supports image inputs.',
    );

    const judgeModelAction = screen.getByTestId(
      'benchmark-suite-card-primary-action-trustworthiness-v1',
    );
    expect(judgeModelAction).toHaveTextContent('Customize');
    expect(judgeModelAction).toHaveClass('pf-m-secondary');
    expect(
      screen.queryByTestId('benchmark-suite-card-dropdown-toggle-trustworthiness-v1'),
    ).not.toBeInTheDocument();

    ['tool-use-v1', 'multimodal-v1'].forEach((collectionId) => {
      const action = screen.getByTestId(`benchmark-suite-card-primary-action-${collectionId}`);
      expect(action).toHaveTextContent('Run');
      expect(
        screen.getByTestId(`benchmark-suite-card-dropdown-toggle-${collectionId}`),
      ).toBeInTheDocument();
    });

    expect(
      screen.getByTestId('benchmark-suite-card-primary-action-unmapped-suite'),
    ).toHaveTextContent('Run');
    expect(
      screen.getByTestId('benchmark-suite-card-dropdown-toggle-unmapped-suite'),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('benchmark-suite-card-primary-action-trustworthiness-v1'));
    expect(screen.getByTestId('location-pathname')).toHaveTextContent(
      '/evaluation/test-project/create/collections/trustworthiness-v1/copy',
    );
  });

  it('should navigate to the Gallery from the Runs empty state and emit the gallery view event', () => {
    renderPage('test-project', '?tab=runs');

    fireEvent.click(screen.getByTestId('view-gallery-button'));

    expect(screen.getByTestId('location-search')).toHaveTextContent('?tab=gallery');
    expect(mockTrackEvent).toHaveBeenCalledWith(
      EVAL_HUB_EVENTS.COLLECTION_GALLERY_VIEWED,
      {
        event_source: 'evalhub_ui',
        collection_type: 'system',
        provider_type: 'unknown',
        surface: 'collection_gallery',
      },
      expect.objectContaining({ pageContextPolicy: expect.any(Function) }),
    );
    expect(mockTrackEvent).toHaveBeenCalledTimes(1);
  });

  it('should open the suite details drawer when selecting a Gallery suite name', () => {
    renderPage('test-project');

    fireEvent.click(screen.getByTestId('benchmark-suite-card-name-clawbench'));

    expect(screen.getByTestId('collection-drawer-panel')).toBeInTheDocument();
    expect(screen.getByTestId('collection-drawer-panel')).toHaveTextContent('ClawBench');
    expect(screen.getByTestId('collection-drawer-panel')).toHaveTextContent('Run');
  });

  it('should offer Gallery suite customization from the details drawer', () => {
    renderPage('test-project');

    fireEvent.click(screen.getByTestId('benchmark-suite-card-name-clawbench'));
    fireEvent.click(screen.getByTestId('customize-benchmark-suite-button'));

    expect(screen.getByTestId('location-pathname')).toHaveTextContent(
      '/evaluation/test-project/create/collections/clawbench/copy',
    );
    expect(screen.getByTestId('location-state')).toHaveTextContent('{"source":"gallery"}');
  });

  it('should use the curated run flow from the Gallery details drawer', () => {
    renderPage('test-project');

    fireEvent.click(screen.getByTestId('benchmark-suite-card-name-clawbench'));
    fireEvent.click(screen.getByTestId('use-benchmark-suite-button'));

    expect(screen.getByTestId('curated-suite-start-evaluation-run-modal')).toHaveTextContent(
      'ClawBench',
    );
  });

  // TEMP: Keep model-only behavior until EvalHub supports more evaluation_targets; restore this code when support is added.
  /*
  it('should filter Gallery suites by evaluation target', () => {
    renderPage('test-project');

    fireEvent.click(screen.getByTestId('benchmark-suites-evaluates-filter'));
    expect(
      screen.getByTestId('benchmark-suites-evaluates-filter-option-agent'),
    ).toBeInTheDocument();
    expect(
      screen.getByTestId('benchmark-suites-evaluates-filter-option-model'),
    ).toBeInTheDocument();

    clickFilterOption('benchmark-suites-evaluates-filter-option-model');

    expect(
      screen.getByTestId('benchmark-suite-card-curated-open-llm-leaderboard-v2'),
    ).toBeInTheDocument();
    expect(screen.queryByTestId('benchmark-suite-card-clawbench')).not.toBeInTheDocument();
  });
  */

  it('should hide the Gallery evaluation target filter', () => {
    renderPage('test-project');

    expect(screen.queryByTestId('benchmark-suites-evaluates-filter')).not.toBeInTheDocument();
  });

  it('should filter Gallery suites by benchmark, category, tags, task, metric, modality, and industry', () => {
    renderPage('test-project');

    fireEvent.click(screen.getByTestId('benchmark-suites-more-filters-toggle'));

    fireEvent.click(screen.getByTestId('benchmark-suites-benchmarks-filter'));
    expect(
      screen.getByTestId('benchmark-suites-benchmarks-filter-option-code-generation'),
    ).toBeInTheDocument();
    clickFilterOption('benchmark-suites-benchmarks-filter-option-code-generation');
    expect(
      screen.getByTestId('benchmark-suite-card-software-engineering-agent-suite'),
    ).toBeInTheDocument();
    expect(screen.queryByTestId('benchmark-suite-card-clawbench')).not.toBeInTheDocument();

    clickFilterOption('benchmark-suites-benchmarks-filter-option-code-generation');
    fireEvent.click(screen.getByTestId('benchmark-suites-benchmarks-filter'));
    fireEvent.click(screen.getByTestId('benchmark-suites-category-filter'));
    expect(screen.getByTestId('benchmark-suites-category-filter-option-code')).toBeInTheDocument();
    clickFilterOption('benchmark-suites-category-filter-option-code');
    expect(
      screen.getByTestId('benchmark-suite-card-software-engineering-agent-suite'),
    ).toBeInTheDocument();
    expect(screen.queryByTestId('benchmark-suite-card-clawbench')).not.toBeInTheDocument();

    clickFilterOption('benchmark-suites-category-filter-option-code');
    fireEvent.click(screen.getByTestId('benchmark-suites-category-filter'));
    fireEvent.click(screen.getByTestId('benchmark-suites-tags-filter'));
    expect(screen.getByTestId('benchmark-suites-tags-filter-option-code')).toBeInTheDocument();
    clickFilterOption('benchmark-suites-tags-filter-option-code');
    expect(
      screen.getByTestId('benchmark-suite-card-software-engineering-agent-suite'),
    ).toBeInTheDocument();
    expect(screen.queryByTestId('benchmark-suite-card-clawbench')).not.toBeInTheDocument();

    clickFilterOption('benchmark-suites-tags-filter-option-code');
    fireEvent.click(screen.getByTestId('benchmark-suites-tags-filter'));
    fireEvent.click(screen.getByTestId('benchmark-suites-task-filter'));
    expect(
      screen.getByTestId('benchmark-suites-task-filter-option-code_generation'),
    ).toBeInTheDocument();
    clickFilterOption('benchmark-suites-task-filter-option-code_generation');
    expect(
      screen.getByTestId('benchmark-suite-card-software-engineering-agent-suite'),
    ).toBeInTheDocument();
    expect(screen.queryByTestId('benchmark-suite-card-clawbench')).not.toBeInTheDocument();

    clickFilterOption('benchmark-suites-task-filter-option-code_generation');
    fireEvent.click(screen.getByTestId('benchmark-suites-task-filter'));
    fireEvent.click(screen.getByTestId('benchmark-suites-modality-filter'));
    expect(screen.getByTestId('benchmark-suites-modality-filter-option-code')).toBeInTheDocument();
    clickFilterOption('benchmark-suites-modality-filter-option-code');
    expect(
      screen.getByTestId('benchmark-suite-card-software-engineering-agent-suite'),
    ).toBeInTheDocument();
    expect(screen.queryByTestId('benchmark-suite-card-clawbench')).not.toBeInTheDocument();

    clickFilterOption('benchmark-suites-modality-filter-option-code');
    fireEvent.click(screen.getByTestId('benchmark-suites-modality-filter'));
    fireEvent.click(screen.getByTestId('benchmark-suites-metrics-filter'));
    expect(
      screen.getByTestId('benchmark-suites-metrics-filter-option-accuracy'),
    ).toBeInTheDocument();
    clickFilterOption('benchmark-suites-metrics-filter-option-accuracy');
    expect(
      screen.getByTestId('benchmark-suite-card-software-engineering-agent-suite'),
    ).toBeInTheDocument();
    expect(screen.queryByTestId('benchmark-suite-card-clawbench')).not.toBeInTheDocument();

    clickFilterOption('benchmark-suites-metrics-filter-option-accuracy');
    fireEvent.click(screen.getByTestId('benchmark-suites-metrics-filter'));
    fireEvent.click(screen.getByTestId('benchmark-suites-industry-filter'));
    expect(screen.getByTestId('benchmark-suites-industry-filter-option-telco')).toBeInTheDocument();
    clickFilterOption('benchmark-suites-industry-filter-option-telco');
    expect(
      screen.getByTestId('benchmark-suite-card-software-engineering-agent-suite'),
    ).toBeInTheDocument();
    expect(screen.queryByTestId('benchmark-suite-card-clawbench')).not.toBeInTheDocument();
  });

  it('should allow multiple selections within a Gallery filter', () => {
    renderPage('test-project');

    fireEvent.click(screen.getByTestId('benchmark-suites-category-filter'));
    clickFilterOption('benchmark-suites-category-filter-option-code');
    clickFilterOption('benchmark-suites-category-filter-option-trustworthiness');

    expect(screen.getByTestId('benchmark-suites-category-filter-badge')).toHaveTextContent('2');
    expect(
      screen.getByTestId('benchmark-suite-card-software-engineering-agent-suite'),
    ).toBeInTheDocument();
    expect(
      screen.getByTestId('benchmark-suite-card-curated-agent-safety-suite'),
    ).toBeInTheDocument();
  });

  it('should track collection filter values and ignore empty values', () => {
    renderPage('test-project');

    mockTrackEvent.mockClear();
    const searchInput = screen.getByPlaceholderText('Search collections');
    fireEvent.change(searchInput, { target: { value: '  suite  ' } });
    expect(mockTrackEvent).not.toHaveBeenCalled();

    fireEvent.keyDown(searchInput, { key: 'Enter' });
    expect(mockTrackEvent).toHaveBeenCalledWith(
      EVAL_HUB_EVENTS.BENCHMARK_COLLECTION_FILTER_APPLIED,
      {
        event_source: 'evalhub_ui',
        collection_type: 'system',
        provider_type: 'unknown',
        filterType: 'search',
        value: '5',
        surface: 'collection_gallery',
      },
      expect.objectContaining({ pageContextPolicy: expect.any(Function) }),
    );

    mockTrackEvent.mockClear();
    fireEvent.change(searchInput, { target: { value: '' } });
    fireEvent.keyDown(searchInput, { key: 'Enter' });
    expect(mockTrackEvent).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('benchmark-suites-category-filter'));
    clickFilterOption('benchmark-suites-category-filter-option-trustworthiness');
    clickFilterOption('benchmark-suites-category-filter-option-code');
    expect(mockTrackEvent).toHaveBeenLastCalledWith(
      EVAL_HUB_EVENTS.BENCHMARK_COLLECTION_FILTER_APPLIED,
      {
        event_source: 'evalhub_ui',
        collection_type: 'system',
        provider_type: 'unknown',
        filterType: 'category',
        value: 'code, trustworthiness',
        surface: 'collection_gallery',
      },
      expect.objectContaining({ pageContextPolicy: expect.any(Function) }),
    );

    mockTrackEvent.mockClear();
    clickFilterOption('benchmark-suites-category-filter-option-code');
    expect(mockTrackEvent).toHaveBeenCalledWith(
      EVAL_HUB_EVENTS.BENCHMARK_COLLECTION_FILTER_APPLIED,
      {
        event_source: 'evalhub_ui',
        collection_type: 'system',
        provider_type: 'unknown',
        filterType: 'category',
        value: 'trustworthiness',
        surface: 'collection_gallery',
      },
      expect.objectContaining({ pageContextPolicy: expect.any(Function) }),
    );

    mockTrackEvent.mockClear();
    clickFilterOption('benchmark-suites-category-filter-option-trustworthiness');
    expect(mockTrackEvent).not.toHaveBeenCalled();
  });

  it('should not gate the Custom collections tab on the Runs request', () => {
    mockUseEvaluationJobs.mockReturnValue([
      { jobs: [], totalCount: 0, truncated: false },
      false,
      new Error('Runs unavailable'),
      mockRefresh,
    ]);

    renderPage('test-project', '?tab=evaluate');

    expect(screen.getByTestId('evaluate-tab')).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByTestId('evaluate-tab')).toHaveAttribute(
      'aria-label',
      'Custom collections tab',
    );
    expect(screen.getByTestId('benchmark-suites-gallery')).toBeInTheDocument();
    expect(screen.getByTestId('benchmark-suites-filter-toolbar')).toBeInTheDocument();
    expect(screen.getByTestId('benchmark-suites-sort-toggle')).toHaveTextContent(
      'Date created (newest first)',
    );
    expect(
      screen
        .getByTestId('benchmark-suites-name-filter')
        .compareDocumentPosition(screen.getByTestId('benchmark-suites-sort-toggle')),
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(screen.getByTestId('benchmark-suites-pagination-top')).toBeInTheDocument();
    expect(screen.queryByTestId('evalhub-load-error-admin-empty-state')).not.toBeInTheDocument();
  });

  it('should render the evaluation tabs in the new order', () => {
    renderPage('test-project');

    const tabs = screen.getAllByRole('tab');
    expect(tabs.map((tab) => tab.textContent)).toEqual([
      'Gallery',
      'Custom collections',
      'Individual benchmarks',
      'Runs',
    ]);
  });

  it('should render the collections empty state with the design copy and actions', () => {
    mockUseCollectionsQuery.mockImplementation((_namespace: string, scope?: string) => ({
      data: {
        items: scope === 'system' ? mockCuratedBenchmarkSuiteCollections() : [],
      },
      isLoading: false,
      error: null,
    }));

    renderPage('test-project', '?tab=evaluate');

    expect(screen.getByTestId('eval-hub-collections-empty-state')).toBeInTheDocument();
    expect(screen.getByTestId('eval-hub-collections-empty-state-body')).toHaveTextContent(
      'Create a benchmark collection to group benchmarks and pass criteria, or start with a curated collection in the gallery.',
    );
    const primary = screen.getByTestId('collections-empty-state-primary-action');
    expect(primary).toHaveTextContent('View gallery');
    expect(screen.getByTestId('collections-empty-state-create-button')).toHaveTextContent(
      'Create collection',
    );
    expect(screen.getByTestId('collections-empty-state-import-button')).toHaveTextContent(
      'Import collection',
    );

    fireEvent.click(primary);
    expect(screen.getByTestId('location-search')).toHaveTextContent('?tab=gallery');
  });

  it('should keep the collections gallery visible while tenant suites are loading', () => {
    mockUseCollectionsQuery.mockReturnValue({
      data: undefined,
      isLoading: true,
      isFetching: true,
      error: null,
    });

    renderPage('test-project', '?tab=evaluate');

    const loadingCards = screen.getAllByTestId('benchmark-suite-card-loading');
    expect(loadingCards).toHaveLength(6);
    expect(screen.getByTestId('benchmark-suites-gallery').children).toHaveLength(6);
    expect(
      loadingCards[0].querySelectorAll('.evalhub-benchmark-suite-card__loading-title'),
    ).toHaveLength(1);
  });

  it('should not render the removed recent collections hero or browse benchmarks card', () => {
    renderPage('test-project', '?tab=evaluate');

    expect(
      screen.queryByRole('heading', { name: 'Recent benchmark collections' }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'View all' })).not.toBeInTheDocument();
    expect(screen.queryByTestId('browse-all-benchmarks')).not.toBeInTheDocument();
    expect(screen.queryByTestId('browse-all-benchmarks-explore')).not.toBeInTheDocument();
  });

  it('should track create-suite opens from the tenant gallery surface', () => {
    renderPage('test-project', '?tab=evaluate');

    fireEvent.click(screen.getByTestId('create-suite-header-button'));

    expect(mockTrackEvent).toHaveBeenCalledWith(
      EVAL_HUB_EVENTS.COLLECTION_CREATE_OPENED,
      {
        event_source: 'evalhub_ui',
        collection_type: 'unknown',
        provider_type: 'unknown',
        surface: 'my_benchmark_suites',
      },
      expect.objectContaining({ pageContextPolicy: expect.any(Function) }),
    );
  });

  it('should show the suite contextual actions and delete confirmation modal', () => {
    renderPage('test-project', '?tab=evaluate');

    fireEvent.click(screen.getByTestId('benchmark-suite-card-menu-model-suite-2'));

    expect(screen.getByRole('menuitem', { name: 'Edit' })).toBeEnabled();
    expect(screen.getByText('Duplicate')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }));

    expect(screen.getByTestId('benchmark-suite-delete-modal')).toBeInTheDocument();
    expect(screen.getByTestId('benchmark-suite-delete-modal')).toHaveTextContent(
      'The Model suite 2 collection will be permanently deleted.',
    );

    fireEvent.click(screen.getByTestId('benchmark-suite-delete-cancel'));

    expect(screen.queryByTestId('benchmark-suite-delete-modal')).not.toBeInTheDocument();
    expect(mockTrackEvent).not.toHaveBeenCalledWith(
      EVAL_HUB_EVENTS.COLLECTION_DELETED,
      expect.anything(),
      expect.objectContaining({ pageContextPolicy: expect.any(Function) }),
    );
  });

  it('should navigate to the copy suite page from Duplicate', () => {
    renderPage('test-project', '?tab=evaluate');

    fireEvent.click(screen.getByTestId('benchmark-suite-card-menu-model-suite-2'));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Duplicate' }));

    expect(screen.getByTestId('location-pathname')).toHaveTextContent(
      '/evaluation/test-project/create/collections/model-suite-2/copy',
    );
    expect(screen.getByTestId('location-state')).toHaveTextContent('{"source":"evaluate"}');
    expect(mockTrackEvent).toHaveBeenCalledWith(
      EVAL_HUB_EVENTS.COLLECTION_CUSTOMIZE_CLICKED,
      expect.objectContaining({
        surface: 'my_benchmark_suites',
      }),
      expect.objectContaining({ pageContextPolicy: expect.any(Function) }),
    );
  });

  it('should navigate to the edit suite page with the Evaluate tab as its source', () => {
    renderPage('test-project', '?tab=evaluate');

    fireEvent.click(screen.getByTestId('benchmark-suite-card-menu-model-suite-2'));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Edit' }));

    expect(screen.getByTestId('location-pathname')).toHaveTextContent(
      '/evaluation/test-project/create/collections/model-suite-2/edit',
    );
    expect(screen.getByTestId('location-state')).toHaveTextContent('{"source":"evaluate"}');
    expect(mockTrackEvent).toHaveBeenCalledWith(
      EVAL_HUB_EVENTS.COLLECTION_EDIT_OPENED,
      expect.objectContaining({
        surface: 'my_benchmark_suites',
      }),
      expect.objectContaining({ pageContextPolicy: expect.any(Function) }),
    );
    expect(
      mockTrackEvent.mock.calls.filter(([name]) => name === EVAL_HUB_EVENTS.COLLECTION_EDIT_OPENED),
    ).toHaveLength(1);
  });

  it('should show a success notification after deleting a benchmark suite', async () => {
    renderPage('test-project', '?tab=evaluate');

    fireEvent.click(screen.getByTestId('benchmark-suite-card-menu-model-suite-2'));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }));
    fireEvent.click(screen.getByTestId('benchmark-suite-delete-confirm'));

    await waitFor(() => expect(mockDeleteCollection).toHaveBeenCalledWith('model-suite-2'));
    expect(mockNotificationSuccess).toHaveBeenCalledWith(
      'Collection deleted',
      '"Model suite 2" has been deleted.',
    );
    expect(mockTrackEvent).toHaveBeenCalledWith(
      EVAL_HUB_EVENTS.COLLECTION_DELETED,
      {
        event_source: 'evalhub_ui',
        collection_type: 'custom',
        provider_type: 'mock_eval_suite',

        outcome: 'success',
      },
      expect.objectContaining({ pageContextPolicy: expect.any(Function) }),
    );
  });

  it('should render the tenant benchmark suites most recent first on the Custom collections tab', () => {
    const createdAtById: Record<string, string> = {
      'trace-evaluation-suite': '2026-05-01T00:00:00Z',
      'model-suite-7': '2026-04-01T00:00:00Z',
      'model-suite-2': '2026-03-01T00:00:00Z',
      'code-quality-suite': '2026-02-01T00:00:00Z',
      'agent-safety-suite': '2026-01-01T00:00:00Z',
    };
    const collections = mockBenchmarkSuiteCollections()
      .filter(({ resource }) => resource.id in createdAtById)
      .map((collection) => ({
        ...collection,
        resource: {
          ...collection.resource,
          created_at: createdAtById[collection.resource.id],
        },
      }))
      .toReversed();
    mockUseCollectionsQuery.mockReturnValue({
      // eslint-disable-next-line camelcase
      data: { items: collections, total_count: 125 },
      isLoading: false,
      error: null,
    });

    renderPage('test-project', '?tab=evaluate');

    const expectedOrder = [
      'trace-evaluation-suite',
      'model-suite-7',
      'model-suite-2',
      'code-quality-suite',
      'agent-safety-suite',
    ];
    expectedOrder.slice(0, -1).forEach((suiteId, index) => {
      expect(
        screen
          .getByTestId(`benchmark-suite-card-name-${suiteId}`)
          .compareDocumentPosition(
            screen.getByTestId(`benchmark-suite-card-name-${expectedOrder[index + 1]}`),
          ),
      ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    });
    expect(screen.getByTestId('benchmark-suites-sort-toggle')).toHaveTextContent(
      'Date created (newest first)',
    );
    expect(mockUseCollectionsQuery).toHaveBeenCalledWith(
      'test-project',
      'tenant',
      undefined,
      undefined,
      undefined,
      undefined,
    );
  });

  it('should hide Red Hat validated collections until more evaluation targets are available', () => {
    renderPage('test-project', '?tab=evaluate');

    expect(screen.queryByTestId('start-single-benchmark-button')).not.toBeInTheDocument();
    expect(screen.queryByTestId('curated-suite-categories')).not.toBeInTheDocument();
  });

  it('should render the individual benchmarks tab with the benchmark catalog', () => {
    renderPage('test-project', '?tab=individual-benchmarks');

    expect(screen.getByTestId('individual-benchmarks-tab')).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(screen.getByTestId('individual-benchmarks-tab-content')).toBeInTheDocument();
    expect(screen.getByTestId('individual-benchmarks-description')).toHaveTextContent(
      'Select a benchmark to run on your model, agent, or dataset.',
    );
    expect(screen.getByPlaceholderText('Search benchmarks')).toBeInTheDocument();
    expect(screen.getByTestId('benchmarks-filter-toolbar')).toBeInTheDocument();
    expect(screen.getByTestId('benchmarks-empty-state')).toBeInTheDocument();
    expect(screen.getByTestId('page-title')).toHaveTextContent('Evaluations');
    expect(screen.queryByRole('heading', { name: 'Select benchmark' })).not.toBeInTheDocument();
  });

  it('should switch to the individual benchmarks tab and record it in the URL', () => {
    renderPage('test-project');

    fireEvent.click(screen.getByTestId('individual-benchmarks-tab'));

    expect(screen.getByTestId('location-search')).toHaveTextContent('?tab=individual-benchmarks');
    expect(screen.getByTestId('individual-benchmarks-tab-content')).toBeInTheDocument();
  });

  it('should track opening the benchmark catalog when the individual benchmarks tab is active', () => {
    renderPage('test-project', '?tab=individual-benchmarks');

    expect(mockTrackEvent).toHaveBeenCalledWith(
      EVAL_HUB_EVENTS.BENCHMARK_CATALOG_OPENED,
      {
        event_source: 'evalhub_ui',
        collection_type: 'unknown',
        provider_type: 'unknown',
        surface: 'my_benchmark_suites',
      },
      expect.objectContaining({ pageContextPolicy: expect.any(Function) }),
    );
  });

  it('should open the import dialog from the page header', async () => {
    // The dialog is React.lazy-loaded. Resolve its module up front so a cold, coverage-instrumented
    // transform on CI does not race findByTestId's default 1s timeout.
    await import('~/app/components/ImportCollectionModal');
    renderPage('test-project', '?tab=evaluate');

    fireEvent.click(screen.getByTestId('import-collection-button'));

    expect(await screen.findByTestId('import-collection-modal')).toBeInTheDocument();
  }, 30_000);

  it('should disable the header import button when the user cannot import collections', () => {
    mockUseCanCreateCollections.mockReturnValue({
      data: false,
      isPending: false,
      isError: false,
    });

    renderPage('test-project', '?tab=evaluate');

    expect(screen.getByTestId('import-collection-button')).toBeDisabled();
  });

  it('should navigate to the create collection flow from the header with the Evaluate origin', () => {
    renderPage('test-project', '?tab=evaluate');

    fireEvent.click(screen.getByTestId('create-suite-header-button'));

    expect(screen.getByTestId('location-pathname')).toHaveTextContent(
      '/evaluation/test-project/create/collections/new',
    );
    expect(screen.getByTestId('location-state')).toHaveTextContent('"source":"evaluate"');
    expect(mockTrackEvent).toHaveBeenCalledWith(
      EVAL_HUB_EVENTS.COLLECTION_CREATE_OPENED,
      {
        event_source: 'evalhub_ui',
        collection_type: 'unknown',
        provider_type: 'unknown',
        surface: 'my_benchmark_suites',
      },
      expect.objectContaining({ pageContextPolicy: expect.any(Function) }),
    );
  });

  it('should use the Gallery origin when creating a collection from the Gallery tab', () => {
    renderPage('test-project');

    fireEvent.click(screen.getByTestId('create-suite-header-button'));

    expect(screen.getByTestId('location-state')).toHaveTextContent('"source":"gallery"');
    expect(mockTrackEvent).toHaveBeenCalledWith(
      EVAL_HUB_EVENTS.COLLECTION_CREATE_OPENED,
      {
        event_source: 'evalhub_ui',
        collection_type: 'unknown',
        provider_type: 'unknown',
        surface: 'collection_gallery',
      },
      expect.objectContaining({ pageContextPolicy: expect.any(Function) }),
    );
  });

  it('should open the start evaluation run modal for a suite', () => {
    renderPage('test-project', '?tab=evaluate');

    fireEvent.click(
      within(screen.getByTestId('benchmark-suite-card-model-suite-2')).getByRole('button', {
        name: 'Run',
      }),
    );

    expect(screen.getByTestId('evaluations-page-start-evaluation-run-modal')).toHaveTextContent(
      'Model suite 2',
    );
  });

  it('should refresh evaluations before navigating to the Runs tab after a successful run', async () => {
    let resolveRefresh: (() => void) | undefined;
    const refresh = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveRefresh = resolve;
        }),
    );
    mockUseEvaluationJobs.mockReturnValue([
      { jobs: [], totalCount: 0, truncated: false },
      true,
      undefined,
      refresh,
    ]);
    renderPage('test-project', '?tab=evaluate');

    fireEvent.click(screen.getAllByRole('button', { name: 'Run' })[0]);
    fireEvent.click(screen.getByTestId('evaluation-run-success'));

    expect(refresh).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('location-search')).toHaveTextContent('?tab=evaluate');

    resolveRefresh?.();

    await waitFor(() =>
      expect(screen.getByTestId('location-search')).toHaveTextContent('?tab=runs'),
    );
  });

  it('should refresh evaluations before navigating after a successful Gallery run', async () => {
    let resolveRefresh: (() => void) | undefined;
    const refresh = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveRefresh = resolve;
        }),
    );
    mockUseEvaluationJobs.mockReturnValue([
      { jobs: [], totalCount: 0, truncated: false },
      true,
      undefined,
      refresh,
    ]);
    renderPage('test-project');

    fireEvent.click(screen.getByTestId('benchmark-suite-card-primary-action-clawbench'));
    fireEvent.click(screen.getByTestId('curated-suite-run-success'));

    expect(refresh).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('location-search')).toHaveTextContent('');

    resolveRefresh?.();

    await waitFor(() =>
      expect(screen.getByTestId('location-search')).toHaveTextContent('?tab=runs'),
    );
  });

  it('should use the Runs tab from the URL and render its content description', () => {
    const jobs = [mockEvaluationJob({ id: 'job-1', name: 'Test Eval', state: 'completed' })];
    mockUseEvaluationJobs.mockReturnValue([
      { jobs, totalCount: jobs.length, truncated: false },
      true,
      undefined,
      mockRefresh,
    ]);
    renderPage('test-project', '?tab=runs');

    expect(screen.getByTestId('runs-tab')).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByTestId('evaluations-table')).toBeInTheDocument();
    expect(screen.getByTestId('page-description')).toHaveTextContent(
      'Evaluate models using curated benchmark collections. Start with a curated collection, customize it, or create your own. Add a collection to your project to use it in your evaluations.',
    );
    expect(screen.getByTestId('runs-tab-description')).toHaveTextContent(
      'Start and manage evaluation runs for models, agents, and datasets.',
    );
  });

  it('should show a truncation alert when the evaluation jobs list is truncated', () => {
    const jobs = [mockEvaluationJob({ id: 'job-1', name: 'Test Eval', state: 'completed' })];
    mockUseEvaluationJobs.mockReturnValue([
      { jobs, totalCount: 2500, truncated: true },
      true,
      undefined,
      mockRefresh,
    ]);
    renderPage('test-project', '?tab=runs');

    const alert = screen.getByTestId('evaluations-truncated-alert');
    expect(alert).toBeInTheDocument();
    expect(alert).toHaveTextContent('Showing 1 of 2500 evaluation runs.');
  });

  it('should not show a truncation alert when the list is complete', () => {
    const jobs = [mockEvaluationJob({ id: 'job-1', name: 'Test Eval', state: 'completed' })];
    mockUseEvaluationJobs.mockReturnValue([
      { jobs, totalCount: jobs.length, truncated: false },
      true,
      undefined,
      mockRefresh,
    ]);
    renderPage('test-project', '?tab=runs');

    expect(screen.queryByTestId('evaluations-truncated-alert')).not.toBeInTheDocument();
  });

  describe('hardware profile queue derivation', () => {
    const profileModeJob = mockEvaluationJob({
      id: 'job-profile',
      name: 'Profile Evaluation',
      state: 'pending',
      hardwareConfig: { hardware_profile_name: 'gpu-default' },
    });
    const queueBackedProfiles: HardwareProfileInfo[] = [
      {
        name: 'gpu-default',
        scheduling_type: 'queue',
        queue_name: 'tenant-gpu-queue',
        identifiers: [],
      },
    ];

    it('should show Queued for a pending profile-mode job when its hardware profile is queue-backed', () => {
      mockUseEvaluationJobs.mockReturnValue([
        { jobs: [profileModeJob], totalCount: 1, truncated: false },
        true,
        undefined,
        mockRefresh,
      ]);
      mockUseHardwareProfiles.mockReturnValue({
        profiles: queueBackedProfiles,
        loaded: true,
        error: undefined,
        compatibilityError: undefined,
      });
      renderPage('test-project', '?tab=runs');

      const row = screen.getByText('Profile Evaluation').closest('tr');
      expect(row).not.toBeNull();
      expect(within(row!).getByTestId('evaluation-status-button')).toHaveTextContent('Queued');

      fireEvent.click(screen.getByTestId('filter-type-toggle'));
      fireEvent.click(screen.getByRole('option', { name: 'Status' }));
      fireEvent.click(screen.getByTestId('filter-status-toggle'));
      fireEvent.click(screen.getByRole('option', { name: 'Queued' }));

      expect(screen.getByText('Profile Evaluation')).toBeInTheDocument();
    });

    it('should show Pending for a pending profile-mode job when hardware profiles are unavailable', () => {
      mockUseEvaluationJobs.mockReturnValue([
        { jobs: [profileModeJob], totalCount: 1, truncated: false },
        true,
        undefined,
        mockRefresh,
      ]);
      renderPage('test-project', '?tab=runs');

      const row = screen.getByText('Profile Evaluation').closest('tr');
      expect(row).not.toBeNull();
      expect(within(row!).getByTestId('evaluation-status-button')).toHaveTextContent('Pending');
    });

    it('should show Pending for a pending profile-mode job when the /info request fails', () => {
      mockUseEvaluationJobs.mockReturnValue([
        { jobs: [profileModeJob], totalCount: 1, truncated: false },
        true,
        undefined,
        mockRefresh,
      ]);
      mockUseHardwareProfiles.mockReturnValue({
        profiles: [],
        loaded: true,
        error: new Error('info request failed'),
        compatibilityError: undefined,
      });
      renderPage('test-project', '?tab=runs');

      const row = screen.getByText('Profile Evaluation').closest('tr');
      expect(row).not.toBeNull();
      expect(within(row!).getByTestId('evaluation-status-button')).toHaveTextContent('Pending');
    });

    it('should queue-enrich an already-open status modal when profile info arrives after opening', async () => {
      mockUseEvaluationJobs.mockReturnValue([
        { jobs: [profileModeJob], totalCount: 1, truncated: false },
        true,
        undefined,
        mockRefresh,
      ]);
      // /info has not resolved yet — no queue-backed profiles available when the modal opens.
      renderPage('test-project', '?tab=runs');

      const row = screen.getByText('Profile Evaluation').closest('tr');
      expect(row).not.toBeNull();
      expect(within(row!).getByTestId('evaluation-status-button')).toHaveTextContent('Pending');

      const statusLabel = within(row!).getByTestId('evaluation-status-button');
      fireEvent.click(within(statusLabel).getByRole('button'));
      await waitFor(() =>
        expect(screen.getByTestId('evaluation-status-modal')).toBeInTheDocument(),
      );
      expect(screen.getByTestId('evaluation-status-modal')).toHaveAttribute('data-queue', 'none');

      // /info resolves with queue-backed profiles after the modal is already open.
      mockUseHardwareProfiles.mockReturnValue({
        profiles: queueBackedProfiles,
        loaded: true,
        error: undefined,
        compatibilityError: undefined,
      });
      // Re-render the page; switching tabs preserves the open modal.
      fireEvent.click(screen.getByTestId('gallery-tab'));
      fireEvent.click(screen.getByTestId('runs-tab'));

      await waitFor(() =>
        expect(screen.getByTestId('evaluation-status-modal')).toHaveAttribute(
          'data-queue',
          'tenant-gpu-queue',
        ),
      );
    });

    it('should queue-enrich an open status modal when a newer detail snapshot omits the profile', async () => {
      // Detail polling returns a newer snapshot that omits hardware_config entirely —
      // the profile name only exists on the raw list job.
      const detailJob = mockEvaluationJob({
        id: 'job-profile',
        name: 'Profile Evaluation',
        state: 'pending',
        createdAt: '2026-02-20T10:05:00Z',
      });
      mockUseEvaluationJobs.mockReturnValue([
        { jobs: [profileModeJob], totalCount: 1, truncated: false },
        true,
        undefined,
        mockRefresh,
      ]);
      mockUseEvaluationJobDetailPolling.mockReturnValue({
        polledJobDataMap: new Map([['job-profile', detailJob]]),
        isWarning: false,
      });
      // /info has not resolved yet — no queue-backed profiles available when the modal opens.
      renderPage('test-project', '?tab=runs');

      const row = screen.getByText('Profile Evaluation').closest('tr');
      expect(row).not.toBeNull();

      const statusLabel = within(row!).getByTestId('evaluation-status-button');
      fireEvent.click(within(statusLabel).getByRole('button'));
      await waitFor(() =>
        expect(screen.getByTestId('evaluation-status-modal')).toBeInTheDocument(),
      );
      expect(screen.getByTestId('evaluation-status-modal')).toHaveAttribute('data-queue', 'none');

      // /info resolves with queue-backed profiles after the modal is already open.
      mockUseHardwareProfiles.mockReturnValue({
        profiles: queueBackedProfiles,
        loaded: true,
        error: undefined,
        compatibilityError: undefined,
      });
      // Re-render the page; switching tabs preserves the open modal.
      fireEvent.click(screen.getByTestId('gallery-tab'));
      fireEvent.click(screen.getByTestId('runs-tab'));

      await waitFor(() =>
        expect(screen.getByTestId('evaluation-status-modal')).toHaveAttribute(
          'data-queue',
          'tenant-gpu-queue',
        ),
      );
    });
  });

  it('should persist tab selection in the URL when switching tabs', () => {
    renderPage('test-project');
    selectRunsTab();

    expect(screen.getByTestId('location-search')).toHaveTextContent('?tab=runs');
  });

  it('should render the project selector with the current namespace', () => {
    renderPage('test-project');
    expect(screen.getByTestId('project-selector')).toHaveTextContent('test-project');
  });

  describe('when EvalHub service is unavailable', () => {
    beforeEach(() => {
      mockUseEvalHubHealth.mockReturnValue({ isHealthy: false, loaded: true, error: undefined });
    });

    describe('when user is a cluster admin', () => {
      beforeEach(() => {
        mockUseUser.mockReturnValue({ clusterAdmin: true });
      });

      it('should show the admin unavailable empty state', () => {
        renderPage('test-project');
        expect(screen.getByTestId('evalhub-unavailable-empty-state')).toBeInTheDocument();
        expect(screen.queryByTestId('create-suite-header-button')).not.toBeInTheDocument();
      });

      it('should display the correct admin unavailable message', () => {
        renderPage('test-project');
        expect(
          screen.getByText(
            /To use evaluations, enable the evaluation service using the TrustyAI Operator/,
          ),
        ).toBeInTheDocument();
      });
    });

    describe('when user is not a cluster admin', () => {
      beforeEach(() => {
        mockUseUser.mockReturnValue({ clusterAdmin: false });
      });

      it('should show the non-admin empty state', () => {
        renderPage('test-project');
        expect(screen.getByTestId('evalhub-nonadmin-empty-state')).toBeInTheDocument();
      });

      it('should display the correct non-admin message', () => {
        renderPage('test-project');
        expect(
          screen.getByText(
            /To use this service, request that your administrator enable evaluations for this cluster/,
          ),
        ).toBeInTheDocument();
      });

      it('should show the Who is my administrator link', () => {
        renderPage('test-project');
        expect(screen.getByTestId('whos-my-administrator')).toBeInTheDocument();
      });
    });
  });

  describe('when the health check fails with a real error', () => {
    it('should not show the unavailable empty state', () => {
      mockUseEvalHubHealth.mockReturnValue({
        isHealthy: false,
        loaded: true,
        error: new Error('Network Error'),
      });
      renderPage('test-project');
      expect(screen.queryByTestId('evalhub-unavailable-empty-state')).not.toBeInTheDocument();
    });
  });

  describe('when EvalHub service is healthy', () => {
    it('should show empty state when there are no evaluation runs', () => {
      renderPage('test-project');
      selectRunsTab();
      expect(screen.getByTestId('eval-hub-empty-state')).toBeInTheDocument();
      expect(screen.queryByTestId('runs-tab-description')).not.toBeInTheDocument();
    });

    it('should render the evaluations table when evaluations exist', () => {
      const jobs = [mockEvaluationJob({ id: 'job-1', name: 'Test Eval', state: 'completed' })];
      mockUseEvaluationJobs.mockReturnValue([
        { jobs, totalCount: jobs.length, truncated: false },
        true,
        undefined,
        mockRefresh,
      ]);
      renderPage('test-project');
      selectRunsTab();

      expect(screen.queryByTestId('eval-hub-empty-state')).not.toBeInTheDocument();
      expect(screen.getByTestId('evaluations-table')).toBeInTheDocument();
    });

    it('should clear the selected job when navigating to a different namespace', async () => {
      const jobs = [mockEvaluationJob({ id: 'job-1', name: 'Test Eval', state: 'failed' })];
      mockUseEvaluationJobs.mockReturnValue([
        { jobs, totalCount: jobs.length, truncated: false },
        true,
        undefined,
        mockRefresh,
      ]);

      const NavigateHelper: React.FC = () => {
        const navigate = useNavigate();
        return (
          <button data-testid="navigate-ns-b" onClick={() => navigate('/ns-b')}>
            Go to ns-b
          </button>
        );
      };

      render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter initialEntries={['/ns-a']}>
            <LocationDisplay />
            <NavigateHelper />
            <Routes>
              <Route path="/:namespace" element={<EvaluationsPage />} />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>,
      );

      selectRunsTab();
      const statusLabel = screen.getByTestId('evaluation-status-button');
      fireEvent.click(within(statusLabel).getByRole('button'));
      await waitFor(() => {
        expect(screen.getByTestId('evaluation-status-modal')).toBeInTheDocument();
      });
      expect(screen.getByTestId('evaluation-status-modal')).toHaveAttribute(
        'data-namespace',
        'ns-a',
      );

      fireEvent.click(screen.getByTestId('navigate-ns-b'));
      await waitFor(() => {
        expect(screen.queryByTestId('evaluation-status-modal')).not.toBeInTheDocument();
      });
    });
  });
});
