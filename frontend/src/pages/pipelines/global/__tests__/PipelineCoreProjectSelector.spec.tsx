import * as React from 'react';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MemoryRouter } from 'react-router-dom';
import { useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import { ProjectObjectType } from '#~/concepts/design/utils';
import PipelineCoreProjectSelector from '#~/pages/pipelines/global/PipelineCoreProjectSelector';

jest.mock('@odh-dashboard/plugin-core/areas', () => ({
  SupportedArea: { MLFLOW: 'mlflow' },
  useIsAreaAvailable: jest.fn(),
}));

const mockUseIsAreaAvailable = jest.mocked(useIsAreaAvailable);
const getRedirectPath = (namespace: string) => `/pipelines/${namespace}`;

const renderSelector = (objectType: ProjectObjectType, mlflowEnabled: boolean) => {
  mockUseIsAreaAvailable.mockReturnValue({ status: mlflowEnabled } as ReturnType<
    typeof useIsAreaAvailable
  >);

  return render(
    <MemoryRouter>
      <PipelineCoreProjectSelector getRedirectPath={getRedirectPath} objectType={objectType} />
    </MemoryRouter>,
  );
};

const countStackSlots = () => document.querySelectorAll('.pf-v6-l-stack__item').length;

describe('PipelineCoreProjectSelector', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('renders the deprecation alert for the experiments page when MLflow is available', () => {
    renderSelector(ProjectObjectType.pipelineExperiment, true);

    // One slot for the alert and one for the selector, the layout the header had before.
    expect(countStackSlots()).toBe(2);
    expect(screen.getByTestId('pipeline-experiment-deprecated-alert-slot')).toBeInTheDocument();
    expect(screen.getByTestId('pipeline-project-selector')).toBeInTheDocument();
    expect(screen.getByTestId('pipeline-experiment-deprecated-alert')).toBeInTheDocument();
  });

  it('renders no alert slot when MLflow is unavailable', () => {
    renderSelector(ProjectObjectType.pipelineExperiment, false);

    expect(screen.queryByTestId('pipeline-experiment-deprecated-alert')).not.toBeInTheDocument();
    expect(
      screen.queryByTestId('pipeline-experiment-deprecated-alert-slot'),
    ).not.toBeInTheDocument();
    // A slot left for the alert would add a gutter above the selector.
    expect(countStackSlots()).toBe(1);
    expect(screen.getByTestId('pipeline-project-selector')).toBeInTheDocument();
  });

  it('renders no alert slot outside the experiments page', () => {
    renderSelector(ProjectObjectType.pipelineRun, true);

    expect(screen.queryByTestId('pipeline-experiment-deprecated-alert')).not.toBeInTheDocument();
    expect(
      screen.queryByTestId('pipeline-experiment-deprecated-alert-slot'),
    ).not.toBeInTheDocument();
    expect(countStackSlots()).toBe(1);
    expect(screen.getByTestId('pipeline-project-selector')).toBeInTheDocument();
  });

  it('keeps the project selector itself in every case', () => {
    renderSelector(ProjectObjectType.pipelineRun, false);

    expect(screen.getByTestId('pipeline-project-selector')).toBeInTheDocument();
    expect(screen.getByTestId('project-selector-toggle')).toBeInTheDocument();
  });
});
