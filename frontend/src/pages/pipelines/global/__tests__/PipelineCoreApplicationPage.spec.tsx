import * as React from 'react';
import { render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MemoryRouter } from 'react-router-dom';
import { K8sStatusError } from '@odh-dashboard/k8s-core';
import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import { ProjectObjectType } from '#~/concepts/design/utils';
import { usePipelinesAPI } from '#~/concepts/pipelines/context';
import PipelineCoreApplicationPage from '#~/pages/pipelines/global/PipelineCoreApplicationPage';

jest.mock('@odh-dashboard/plugin-core/areas', () => ({
  ...jest.requireActual('@odh-dashboard/plugin-core/areas'),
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
    // The selector belongs to the masthead now, so the page must never render this one.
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
  mlflowEnabled?: boolean;
  objectType?: ProjectObjectType;
  pipelinesServer?: MockPipelinesServer;
  pipelineLoadError?: Error;
  accessDomain?: string;
  overrideTimeout?: boolean;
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
  mlflowEnabled = false,
  objectType,
  pipelinesServer,
  pipelineLoadError,
  accessDomain,
  overrideTimeout,
}: RenderPageOptions = {}) => {
  // The deprecation alert reads the MLflow area.
  mockUseIsAreaAvailable.mockImplementation(
    (area) =>
      ({
        status: area === SupportedArea.MLFLOW && mlflowEnabled,
      } as ReturnType<typeof useIsAreaAvailable>),
  );
  mockPipelinesAPI({ pipelinesServer, pipelineLoadError });

  return render(
    <MemoryRouter>
      <PipelineCoreApplicationPage
        title="Pipelines"
        getRedirectPath={getInvalidRedirectPath}
        accessDomain={accessDomain}
        overrideTimeout={overrideTimeout}
        objectType={objectType}
      >
        <div data-testid="page-children" />
      </PipelineCoreApplicationPage>
    </MemoryRouter>,
  );
};

const getPageHeader = (): HTMLElement => screen.getByTestId('app-page-header');

/**
 * The project selector lives in the masthead, so the page header never hosts one in any state.
 */
const expectProjectSelector = () => {
  expect(screen.queryByTestId('pipeline-project-selector')).not.toBeInTheDocument();
};

describe('PipelineCoreApplicationPage', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('renders no project selector in the page header', () => {
    renderPage();

    expectProjectSelector();
    expect(
      within(getPageHeader()).queryByTestId('pipeline-experiment-deprecated-alert'),
    ).not.toBeInTheDocument();
    expect(within(getPageHeader()).getByTestId('app-page-title')).toHaveTextContent('Pipelines');
  });

  describe('pipeline server states', () => {
    it('renders the loading state and not the children while the server is initializing', () => {
      renderPage({ pipelinesServer: { initializing: true } });

      expect(screen.getByTestId('loading-empty-state')).toBeInTheDocument();
      expect(screen.queryByTestId('page-children')).not.toBeInTheDocument();
    });

    it('renders the no-server empty state and not the children when the server is not installed', () => {
      renderPage({ pipelinesServer: { installed: false } });

      expect(screen.getByTestId('no-pipeline-server')).toBeInTheDocument();
      expect(screen.queryByTestId('page-children')).not.toBeInTheDocument();
      expectProjectSelector();
    });

    it('renders the children when the server is installed', () => {
      renderPage();

      expect(screen.getByTestId('page-children')).toBeInTheDocument();
      expect(screen.queryByTestId('no-pipeline-server')).not.toBeInTheDocument();
    });

    it('renders the timed out state instead of the children when the server timed out and is compatible', () => {
      renderPage({ pipelinesServer: { timedOut: true, compatible: true } });

      expect(screen.getByTestId('pipeline-server-timed-out')).toBeInTheDocument();
      expect(screen.queryByTestId('page-children')).not.toBeInTheDocument();
      expectProjectSelector();
    });

    it('renders the children when the server timed out but is not compatible', () => {
      renderPage({ pipelinesServer: { timedOut: true, compatible: false } });

      expect(screen.queryByTestId('pipeline-server-timed-out')).not.toBeInTheDocument();
      expect(screen.getByTestId('page-children')).toBeInTheDocument();
    });

    it('renders the children when the timeout handling is overridden', () => {
      renderPage({
        pipelinesServer: { timedOut: true, compatible: true },
        overrideTimeout: true,
      });

      expect(screen.queryByTestId('pipeline-server-timed-out')).not.toBeInTheDocument();
      expect(screen.getByTestId('page-children')).toBeInTheDocument();
    });
  });

  describe('pipeline load errors', () => {
    it('renders the unauthorized page for a 403 error and not the children', () => {
      renderPage({ pipelineLoadError: buildK8sError(403, 'Forbidden') });

      expect(screen.getByTestId('unauthorized-error')).toHaveTextContent(
        'To access pipelines, ask your administrator to adjust your permissions.',
      );
      expect(screen.queryByTestId('page-children')).not.toBeInTheDocument();
      expectProjectSelector();
    });

    it('renders the unauthorized page with the custom access domain for a 403 error', () => {
      renderPage({
        pipelineLoadError: buildK8sError(403, 'Forbidden'),
        accessDomain: 'artifacts',
      });

      expect(screen.getByTestId('unauthorized-error')).toHaveTextContent(
        'To access artifacts, ask your administrator to adjust your permissions.',
      );
    });

    it('renders the generic error state for a non-403 error', () => {
      renderPage({
        pipelineLoadError: buildK8sError(500, 'Internal server error'),
      });

      expect(screen.queryByTestId('unauthorized-error')).not.toBeInTheDocument();
      expect(screen.getByTestId('error-empty-state')).toBeInTheDocument();
      expect(screen.getByText('Internal server error')).toBeInTheDocument();
      expect(screen.queryByTestId('page-children')).not.toBeInTheDocument();
      expectProjectSelector();
    });
  });

  describe('experiment deprecation warning', () => {
    it('renders the MLflow deprecation alert in the page header once', () => {
      renderPage({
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
        mlflowEnabled: false,
        objectType: ProjectObjectType.pipelineExperiment,
      });

      expect(screen.queryByTestId('pipeline-experiment-deprecated-alert')).not.toBeInTheDocument();
    });
  });

  describe('header content', () => {
    it('renders no page header content for a page the alert does not apply to', () => {
      renderPage({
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
