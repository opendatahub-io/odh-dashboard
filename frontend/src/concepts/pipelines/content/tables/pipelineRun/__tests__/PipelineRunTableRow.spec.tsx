/* eslint-disable camelcase -- KFP v2beta1 field names */
import * as React from 'react';
import { render, screen } from '@testing-library/react';
import { BrowserRouter } from 'react-router-dom';
import { Table, Tbody } from '@patternfly/react-table';
import { buildMockRunKF } from '#~/__mocks__/mockRunKF';
import { IOArtifactKF, IOTypeKF } from '#~/concepts/pipelines/kfTypes';
import useTasksForPipelineRun from '#~/concepts/pipelines/apiHooks/useTasksForPipelineRun';
import PipelineRunTableRow from '#~/concepts/pipelines/content/tables/pipelineRun/PipelineRunTableRow';

jest.mock('#~/concepts/pipelines/context', () => ({
  usePipelinesAPI: jest.fn(() => ({
    namespace: 'test-namespace',
    refreshAllAPI: jest.fn(),
    api: {},
    getRecurringRunInformation: jest.fn(() => ({ data: null, loading: false })),
  })),
}));
jest.mock('#~/utilities/useNotification', () => ({
  __esModule: true,
  default: jest.fn(() => ({
    success: jest.fn(),
    error: jest.fn(),
    warning: jest.fn(),
    info: jest.fn(),
  })),
}));
jest.mock('#~/concepts/pipelines/content/tables/usePipelineRunVersionInfo', () => ({
  __esModule: true,
  default: jest.fn(() => ({ version: undefined, loaded: true, error: undefined })),
}));
jest.mock('#~/concepts/pipelines/content/tables/usePipelineRunExperimentInfo', () => ({
  __esModule: true,
  default: jest.fn(() => ({ experiment: undefined, loaded: true, error: undefined })),
}));
jest.mock('@odh-dashboard/plugin-core/areas', () => ({
  useIsAreaAvailable: jest.fn(() => ({ status: true })),
  SupportedArea: { MODEL_REGISTRY: 'model-registry' },
}));
jest.mock('#~/concepts/pipelines/apiHooks/useTasksForPipelineRun', () => ({
  __esModule: true,
  default: jest.fn(() => ({
    data: [],
    loaded: true,
    error: undefined,
    refresh: jest.fn(),
  })),
}));

const mockUseTasksForPipelineRun = jest.mocked(useTasksForPipelineRun);

describe('PipelineRunTableRow', () => {
  it('should render a raw run when an output group omits its artifacts field', () => {
    const omitted = {
      type: IOTypeKF.OUTPUT,
      artifact_key: 'model',
    } as IOArtifactKF;
    const run = buildMockRunKF({ display_name: 'raw-run', run_id: 'raw-run-id' });
    mockUseTasksForPipelineRun.mockReturnValue({
      data: [
        {
          name: 'train',
          task_id: 'task-1',
          run_id: run.run_id,
          outputs: { artifacts: [omitted] },
        },
      ],
      loaded: true,
      error: undefined,
      refresh: jest.fn(() => Promise.resolve(undefined)),
    });

    render(
      <BrowserRouter>
        <Table>
          <Tbody>
            <PipelineRunTableRow
              checkboxProps={{ isChecked: false, onToggle: jest.fn() }}
              hasRowActions={false}
              run={run}
            />
          </Tbody>
        </Table>
      </BrowserRouter>,
    );

    expect(mockUseTasksForPipelineRun).toHaveBeenCalledWith(run);
    expect(screen.getByText('raw-run')).toBeInTheDocument();
    expect(screen.queryByText('Model registered')).not.toBeInTheDocument();
  });
});
