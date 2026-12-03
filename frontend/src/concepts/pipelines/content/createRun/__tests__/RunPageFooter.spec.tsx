/* eslint-disable camelcase */
import * as React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { mockProjectK8sResource } from '@odh-dashboard/k8s-core/__mocks__/mockProjectK8sResource';
import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import useIsMlflowPipelinesAvailable from '#~/concepts/mlflow/hooks/useIsMlflowPipelinesAvailable';
import { usePipelinesAPI } from '#~/concepts/pipelines/context';
import RunPageFooter from '#~/concepts/pipelines/content/createRun/RunPageFooter';
import { handleSubmit } from '#~/concepts/pipelines/content/createRun/submitUtils';
import {
  PipelineVersionToUse,
  RunFormData,
  RunTypeOption,
} from '#~/concepts/pipelines/content/createRun/types';
import { getDefaultMlflowFormData } from '#~/concepts/pipelines/content/createRun/utils';
import { buildMockExperimentKF, buildMockPipeline, buildMockPipelineVersion } from '#~/__mocks__';

jest.mock('@odh-dashboard/plugin-core/areas', () => ({
  ...jest.requireActual('@odh-dashboard/plugin-core/areas'),
  useIsAreaAvailable: jest.fn(),
}));

jest.mock('#~/concepts/pipelines/context', () => ({
  usePipelinesAPI: jest.fn(),
}));

jest.mock('#~/concepts/mlflow/hooks/useIsMlflowPipelinesAvailable', () => ({
  __esModule: true,
  default: jest.fn(),
}));

jest.mock('#~/concepts/pipelines/content/createRun/submitUtils', () => ({
  handleSubmit: jest.fn(),
}));

jest.mock('#~/concepts/analyticsTracking/segmentIOUtils', () => ({
  fireFormTrackingEvent: jest.fn(),
}));

const mockUseIsAreaAvailable = jest.mocked(useIsAreaAvailable);
const mockUsePipelinesAPI = jest.mocked(usePipelinesAPI);
const mockUseIsMlflowPipelinesAvailable = jest.mocked(useIsMlflowPipelinesAvailable);
const mockHandleSubmit = jest.mocked(handleSubmit);

const createPath = '/pipelines/project-a/runs/create';

const pipeline = buildMockPipeline();
const version = buildMockPipelineVersion({ pipeline_id: pipeline.pipeline_id });

const formData: RunFormData = {
  project: mockProjectK8sResource({ k8sName: 'project-a', displayName: 'Project A' }),
  nameDesc: { name: 'Test run', description: '' },
  pipeline,
  version,
  versionToUse: PipelineVersionToUse.PROVIDED,
  experiment: buildMockExperimentKF({ display_name: 'Default' }),
  mlflow: getDefaultMlflowFormData(),
  runType: { type: RunTypeOption.ONE_TRIGGER },
  params: {},
};

let unmountFooter: () => void;
let rerenderFooter: () => void;
let currentNamespace = 'project-a';

const LocationProbe: React.FC = () => {
  const location = useLocation();
  return <span data-testid="current-path">{location.pathname}</span>;
};

const FooterHost: React.FC = () => {
  const [isFooterMounted, setFooterMounted] = React.useState(true);
  const [, setRenderCount] = React.useState(0);
  unmountFooter = () => setFooterMounted(false);
  // The project change moves the route without unmounting the footer on purpose.
  rerenderFooter = () => setRenderCount((count) => count + 1);

  return isFooterMounted ? (
    <RunPageFooter data={formData} contextPath="/pipelines/project-a/runs" />
  ) : null;
};

const renderFooter = () =>
  render(
    <MemoryRouter initialEntries={[createPath]}>
      <LocationProbe />
      <Routes>
        <Route path={createPath} element={<FooterHost />} />
        <Route
          path="/pipelines/project-a/runs/:runId"
          element={<div data-testid="run-details-page" />}
        />
        <Route path="*" element={<div data-testid="unknown-page" />} />
      </Routes>
    </MemoryRouter>,
  );

const flushPromises = async (): Promise<void> => {
  await act(async () => {
    await new Promise((resolve) => {
      setImmediate(resolve);
    });
  });
};

describe('RunPageFooter submit after unmount', () => {
  beforeEach(() => {
    mockUseIsAreaAvailable.mockImplementation(
      (area) =>
        ({
          status: area === SupportedArea.UNIFIED_PROJECT_SELECTOR,
        } as ReturnType<typeof useIsAreaAvailable>),
    );
    mockUseIsMlflowPipelinesAvailable.mockReturnValue({
      available: false,
      loaded: true,
      error: false,
    });
    mockUsePipelinesAPI.mockImplementation(
      () => ({ api: {}, namespace: currentNamespace } as ReturnType<typeof usePipelinesAPI>),
    );
    currentNamespace = 'project-a';
  });

  it('navigates when the submit resolves while the page is still mounted', async () => {
    mockHandleSubmit.mockResolvedValue({ run_id: 'run-1' } as never);

    renderFooter();
    fireEvent.click(screen.getByTestId('run-page-submit-button'));

    await waitFor(() => expect(screen.getByTestId('current-path')).toHaveTextContent(createPath));
    await waitFor(() =>
      expect(screen.getByTestId('current-path')).toHaveTextContent(
        '/pipelines/project-a/runs/run-1',
      ),
    );
  });

  it('does not navigate when the submit resolves after the footer unmounted', async () => {
    let resolveSubmit: (run: { run_id: string }) => void = () => undefined;
    mockHandleSubmit.mockReturnValue(
      new Promise((resolve) => {
        resolveSubmit = resolve;
      }) as never,
    );

    renderFooter();
    fireEvent.click(screen.getByTestId('run-page-submit-button'));
    expect(mockHandleSubmit).toHaveBeenCalledTimes(1);

    act(() => unmountFooter());
    expect(screen.queryByTestId('run-page-submit-button')).not.toBeInTheDocument();

    resolveSubmit({ run_id: 'run-1' });
    await flushPromises();

    expect(screen.getByTestId('current-path')).toHaveTextContent(createPath);
    expect(screen.queryByTestId('run-details-page')).not.toBeInTheDocument();
  });

  it('navigates when the submit resolves after the footer unmounted without the feature gate', async () => {
    mockUseIsAreaAvailable.mockImplementation(
      () => ({ status: false } as ReturnType<typeof useIsAreaAvailable>),
    );
    let resolveSubmit: (run: { run_id: string }) => void = () => undefined;
    mockHandleSubmit.mockReturnValue(
      new Promise((resolve) => {
        resolveSubmit = resolve;
      }) as never,
    );

    renderFooter();
    fireEvent.click(screen.getByTestId('run-page-submit-button'));
    expect(mockHandleSubmit).toHaveBeenCalledTimes(1);

    act(() => unmountFooter());
    expect(screen.queryByTestId('run-page-submit-button')).not.toBeInTheDocument();

    resolveSubmit({ run_id: 'run-1' });
    await flushPromises();

    // Without the gate there is no stale-result guard, so the legacy navigation still happens.
    expect(screen.getByTestId('current-path')).toHaveTextContent('/pipelines/project-a/runs/run-1');
    expect(screen.getByTestId('run-details-page')).toBeInTheDocument();
  });

  it('does not navigate when the project changes while the submit is still pending', async () => {
    let resolveSubmit: (run: { run_id: string }) => void = () => undefined;
    mockHandleSubmit.mockReturnValue(
      new Promise((resolve) => {
        resolveSubmit = resolve;
      }) as never,
    );

    renderFooter();
    fireEvent.click(screen.getByTestId('run-page-submit-button'));
    expect(mockHandleSubmit).toHaveBeenCalledTimes(1);

    // The route moves to project B while the submit is in flight and the footer stays mounted.
    currentNamespace = 'project-b';
    act(() => rerenderFooter());
    expect(screen.getByTestId('run-page-submit-button')).toBeInTheDocument();

    resolveSubmit({ run_id: 'run-1' });
    await flushPromises();

    expect(screen.getByTestId('current-path')).toHaveTextContent(createPath);
    expect(screen.queryByTestId('run-details-page')).not.toBeInTheDocument();
  });
});
