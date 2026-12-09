/* eslint-disable camelcase -- KFP v2beta1 field names */
import * as React from 'react';
import { render, screen } from '@testing-library/react';
import { BrowserRouter } from 'react-router-dom';
import { Table, Tbody } from '@patternfly/react-table';
import { buildMockRunKF } from '#~/__mocks__/mockRunKF';
import { useFetchRunArtifact } from '#~/concepts/pipelines/content/pipelinesDetails/pipelineRun/useFetchRunArtifact';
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
jest.mock('#~/concepts/pipelines/content/pipelinesDetails/pipelineRun/useFetchRunArtifact', () => ({
  useFetchRunArtifact: jest.fn(() => ({
    data: [],
    loaded: true,
    error: undefined,
    refresh: jest.fn(),
  })),
}));

const mockUseFetchRunArtifact = jest.mocked(useFetchRunArtifact);

describe('PipelineRunTableRow', () => {
  it('should render a run when registration artifacts are empty', () => {
    const run = buildMockRunKF({ display_name: 'raw-run', run_id: 'raw-run-id' });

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

    expect(mockUseFetchRunArtifact).toHaveBeenCalledWith(run.run_id);
    expect(screen.getByText('raw-run')).toBeInTheDocument();
    expect(screen.queryByText('Model registered')).not.toBeInTheDocument();
  });
});
