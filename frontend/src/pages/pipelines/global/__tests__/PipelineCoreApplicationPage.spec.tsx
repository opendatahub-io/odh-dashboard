import * as React from 'react';
import { render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MemoryRouter } from 'react-router-dom';
import { K8sStatusError } from '@odh-dashboard/k8s-core';
import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import { ProjectObjectType } from '#~/concepts/design/utils';
import { usePipelinesAPI } from '#~/concepts/pipelines/context';
import PipelineCoreApplicationPage from '#~/pages/pipelines/global/PipelineCoreApplicationPage';
import ExecutionRedirectNotice from '#~/pages/pipelines/global/runs/ExecutionRedirectNotice';

jest.mock('@odh-dashboard/plugin-core/areas', () => ({
  SupportedArea: { UNIFIED_PROJECT_SELECTOR: 'unified-project-selector', MLFLOW: 'mlflow' },
  useIsAreaAvailable: jest.fn(),
}));

jest.mock('#~/concepts/pipelines/context', () => ({
  usePipelinesAPI: jest.fn(),
  PipelineServerTimedOut: function PipelineServerTimedOutMock() {
    return <div data-testid="pipeline-server-timed-out" />;
  },
}));

jest.mock('#~/concepts/pipelines/NoPipelineServer', () => {
  const MockNoPipelineServer = () => <div data-testid="no-pipeline-server" />;
  MockNoPipelineServer.displayName = 'MockNoPipelineServer';
  return MockNoPipelineServer;
});

jest.mock('../PipelineCoreProjectSelector', () => {
  const { default: PipelineExperimentDeprecationAlert } = jest.requireActual(
    '../PipelineExperimentDeprecationAlert',
  );

  return {
    __esModule: true,
    // Mirrors the real selector's composition: off the gate the selector is the alert's host.
    default: function PipelineCoreProjectSelectorMock({
      getRedirectPath,
      objectType,
    }: {
      getRedirectPath: (namespace: string) => string;
      objectType?: ProjectObjectType;
    }) {
      return (
        <div data-testid="pipeline-project-selector" data-redirect-path={getRedirectPath('probe')}>
          <PipelineExperimentDeprecationAlert objectType={objectType} />
        </div>
      );
    },
  };
});

const mockUseIsAreaAvailable = jest.mocked(useIsAreaAvailable);
const mockUsePipelinesAPI = jest.mocked(usePipelinesAPI);

const getInvalidRedirectPath = (namespace: string) => `/pipelines/${namespace}`;

const buildK8sError = (code: number, message: string): Error =>
  new K8sStatusError({
    kind: 'Status',
    apiVersion: 'v1',
    status: 'Failure',
    message,
    reason: 'Forbidden',
    code,
  });

type MockPipelinesServer = Partial<ReturnType<typeof usePipelinesAPI>['pipelinesServer']>;

type RenderPageOptions = {
  upsEnabled?: boolean;
  mlflowEnabled?: boolean;
  objectType?: ProjectObjectType;
  pipelinesServer?: MockPipelinesServer;
  pipelineLoadError?: Error;
  accessDomain?: string;
  overrideTimeout?: boolean;
  headerNotice?: boolean;
};

const mockPipelinesAPI = ({
  pipelinesServer,
  pipelineLoadError,
}: Pick<RenderPageOptions, 'pipelinesServer' | 'pipelineLoadError'>) => {
  mockUsePipelinesAPI.mockReturnValue({
    pipelinesServer: {
      initializing: false,
      installed: true,
      compatible: true,
      timedOut: false,
      name: 'dspa',
      crStatus: undefined,
      isStarting: false,
      ...pipelinesServer,
    },
    pipelineLoadError,
  } as ReturnType<typeof usePipelinesAPI>);
};

const renderPage = ({
  upsEnabled = false,
  mlflowEnabled = false,
  objectType,
  pipelinesServer,
  pipelineLoadError,
  accessDomain,
  overrideTimeout,
  headerNotice,
}: RenderPageOptions = {}) => {
  // The page reads the gate, the deprecation alert reads MLflow.
  mockUseIsAreaAvailable.mockImplementation(
    (area) =>
      ({
        status: area === SupportedArea.MLFLOW ? mlflowEnabled : upsEnabled,
      } as ReturnType<typeof useIsAreaAvailable>),
  );
  mockPipelinesAPI({ pipelinesServer, pipelineLoadError });

  return render(
    <MemoryRouter
      initialEntries={[headerNotice ? '/pipelines?executionRedirect=detail' : '/pipelines']}
    >
      <PipelineCoreApplicationPage
        title="Pipelines"
        getRedirectPath={getInvalidRedirectPath}
        accessDomain={accessDomain}
        overrideTimeout={overrideTimeout}
        objectType={objectType}
        headerNotice={headerNotice ? <ExecutionRedirectNotice /> : undefined}
      >
        <div data-testid="page-children" />
      </PipelineCoreApplicationPage>
    </MemoryRouter>,
  );
};

const getPageHeader = (): HTMLElement => screen.getByTestId('app-page-header');

/**
 * The gate only moves the project selector into the masthead, so every state below must keep
 * rendering its own warning with the selector present off the gate and absent on it.
 */
const expectProjectSelector = (upsEnabled: boolean) => {
  if (upsEnabled) {
    expect(screen.queryByTestId('pipeline-project-selector')).not.toBeInTheDocument();
  } else {
    expect(within(getPageHeader()).getByTestId('pipeline-project-selector')).toBeInTheDocument();
  }
};

describe('PipelineCoreApplicationPage', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe.each([
    { label: 'disabled', upsEnabled: false, selectorVisible: true },
    { label: 'enabled', upsEnabled: true, selectorVisible: false },
  ])('with the unified project selector $label', ({ upsEnabled, selectorVisible }) => {
    it(`renders the project selector in the page header: ${selectorVisible}`, () => {
      renderPage({ upsEnabled });

      if (selectorVisible) {
        expect(within(getPageHeader()).getByTestId('pipeline-project-selector')).toHaveAttribute(
          'data-redirect-path',
          '/pipelines/probe',
        );
      } else {
        expect(screen.queryByTestId('pipeline-project-selector')).not.toBeInTheDocument();
      }
      // The project selector wrapper only exists off the gate; on it the header carries no alert.
      expect(
        within(getPageHeader()).queryByTestId('pipeline-experiment-deprecated-alert'),
      ).not.toBeInTheDocument();
      expect(within(getPageHeader()).getByTestId('app-page-title')).toHaveTextContent('Pipelines');
    });
  });

  describe.each([
    { label: 'disabled', upsEnabled: false },
    { label: 'enabled', upsEnabled: true },
  ])('pipeline server states with the unified project selector $label', ({ upsEnabled }) => {
    // Pinned to this gate so each state runs on both sides of the header change.
    const renderState = (options: Omit<RenderPageOptions, 'upsEnabled'> = {}) =>
      renderPage({ ...options, upsEnabled });

    it.each([
      { label: 'loading', pipelinesServer: { initializing: true } },
      { label: 'no server', pipelinesServer: { installed: false } },
      { label: 'forbidden', pipelineLoadError: buildK8sError(403, 'Forbidden') },
      { label: 'server error', pipelineLoadError: buildK8sError(500, 'Internal server error') },
    ])('keeps the execution redirect notice visible in the header during $label', (options) => {
      renderState({ ...options, headerNotice: true });
      expect(within(getPageHeader()).getByTestId('execution-redirect-notice')).toHaveTextContent(
        'This legacy execution link cannot select the corresponding task automatically.',
      );
      expect(screen.queryByTestId('page-children')).not.toBeInTheDocument();
    });

    it('renders the loading state and not the children while the server is initializing', () => {
      renderState({ pipelinesServer: { initializing: true } });

      expect(screen.getByTestId('loading-empty-state')).toBeInTheDocument();
      expect(screen.queryByTestId('page-children')).not.toBeInTheDocument();
    });

    it('renders the no-server empty state and not the children when the server is not installed', () => {
      renderState({ pipelinesServer: { installed: false } });

      expect(screen.getByTestId('no-pipeline-server')).toBeInTheDocument();
      expect(screen.queryByTestId('page-children')).not.toBeInTheDocument();
      expectProjectSelector(upsEnabled);
    });

    it('renders the children when the server is installed', () => {
      renderState();

      expect(screen.getByTestId('page-children')).toBeInTheDocument();
      expect(screen.queryByTestId('no-pipeline-server')).not.toBeInTheDocument();
    });

    it('renders the timed out state instead of the children when the server timed out and is compatible', () => {
      renderState({ pipelinesServer: { timedOut: true, compatible: true } });

      expect(screen.getByTestId('pipeline-server-timed-out')).toBeInTheDocument();
      expect(screen.queryByTestId('page-children')).not.toBeInTheDocument();
      expectProjectSelector(upsEnabled);
    });

    it('renders the children when the server timed out but is not compatible', () => {
      renderState({ pipelinesServer: { timedOut: true, compatible: false } });

      expect(screen.queryByTestId('pipeline-server-timed-out')).not.toBeInTheDocument();
      expect(screen.getByTestId('page-children')).toBeInTheDocument();
    });

    it('renders the children when the timeout handling is overridden', () => {
      renderState({
        pipelinesServer: { timedOut: true, compatible: true },
        overrideTimeout: true,
      });

      expect(screen.queryByTestId('pipeline-server-timed-out')).not.toBeInTheDocument();
      expect(screen.getByTestId('page-children')).toBeInTheDocument();
    });
  });

  describe.each([
    { label: 'disabled', upsEnabled: false },
    { label: 'enabled', upsEnabled: true },
  ])('pipeline load errors with the unified project selector $label', ({ upsEnabled }) => {
    const renderState = (options: Omit<RenderPageOptions, 'upsEnabled'> = {}) =>
      renderPage({ ...options, upsEnabled });

    it('renders the unauthorized page for a 403 error and not the children', () => {
      renderState({ pipelineLoadError: buildK8sError(403, 'Forbidden') });

      expect(screen.getByTestId('unauthorized-error')).toHaveTextContent(
        'To access pipelines, ask your administrator to adjust your permissions.',
      );
      expect(screen.queryByTestId('page-children')).not.toBeInTheDocument();
      expectProjectSelector(upsEnabled);
    });

    it('renders the unauthorized page with the custom access domain for a 403 error', () => {
      renderState({
        pipelineLoadError: buildK8sError(403, 'Forbidden'),
        accessDomain: 'artifacts',
      });

      expect(screen.getByTestId('unauthorized-error')).toHaveTextContent(
        'To access artifacts, ask your administrator to adjust your permissions.',
      );
    });

    it('renders the generic error state for a non-403 error', () => {
      renderState({
        pipelineLoadError: buildK8sError(500, 'Internal server error'),
      });

      expect(screen.queryByTestId('unauthorized-error')).not.toBeInTheDocument();
      expect(screen.getByTestId('error-empty-state')).toBeInTheDocument();
      expect(screen.getByText('Internal server error')).toBeInTheDocument();
      expect(screen.queryByTestId('page-children')).not.toBeInTheDocument();
      expectProjectSelector(upsEnabled);
    });
  });

  describe.each([
    { label: 'disabled', upsEnabled: false },
    { label: 'enabled', upsEnabled: true },
  ])(
    'experiment deprecation warning with the unified project selector $label',
    ({ upsEnabled }) => {
      it('renders the MLflow deprecation alert in the page header once', () => {
        renderPage({
          upsEnabled,
          mlflowEnabled: true,
          objectType: ProjectObjectType.pipelineExperiment,
        });

        const alerts = screen.getAllByTestId('pipeline-experiment-deprecated-alert');
        expect(alerts).toHaveLength(1);
        expect(within(getPageHeader()).getByTestId('pipeline-experiment-deprecated-alert')).toBe(
          alerts[0],
        );
        expect(screen.getByTestId('embedded-mlflow-experiments-link')).toBeInTheDocument();
      });

      it('omits the MLflow deprecation alert when MLflow is unavailable', () => {
        renderPage({
          upsEnabled,
          mlflowEnabled: false,
          objectType: ProjectObjectType.pipelineExperiment,
        });

        expect(
          screen.queryByTestId('pipeline-experiment-deprecated-alert'),
        ).not.toBeInTheDocument();
      });
    },
  );

  describe('header content with the unified project selector enabled', () => {
    it('renders no page header content for a page the alert does not apply to', () => {
      renderPage({
        upsEnabled: true,
        mlflowEnabled: true,
        objectType: ProjectObjectType.pipelineRun,
      });

      expect(screen.queryByTestId('pipeline-experiment-deprecated-alert')).not.toBeInTheDocument();
      expect(
        within(getPageHeader()).queryByTestId('pipeline-experiment-deprecated-alert'),
      ).not.toBeInTheDocument();
      expect(within(getPageHeader()).getByTestId('app-page-title')).toHaveTextContent('Pipelines');
    });

    it('renders no page header content when MLflow is unavailable on the experiments page', () => {
      renderPage({
        upsEnabled: true,
        mlflowEnabled: false,
        objectType: ProjectObjectType.pipelineExperiment,
      });

      expect(screen.queryByTestId('pipeline-experiment-deprecated-alert')).not.toBeInTheDocument();
      expect(
        within(getPageHeader()).queryByTestId('pipeline-experiment-deprecated-alert'),
      ).not.toBeInTheDocument();
      expect(within(getPageHeader()).getByTestId('app-page-title')).toHaveTextContent('Pipelines');
    });

    it('renders the alert inside the page header content when it applies', () => {
      renderPage({
        upsEnabled: true,
        mlflowEnabled: true,
        objectType: ProjectObjectType.pipelineExperiment,
      });

      const headerAlert = within(getPageHeader()).getByTestId(
        'pipeline-experiment-deprecated-alert',
      );
      expect(screen.getAllByTestId('pipeline-experiment-deprecated-alert')).toEqual([headerAlert]);
    });
  });
});
