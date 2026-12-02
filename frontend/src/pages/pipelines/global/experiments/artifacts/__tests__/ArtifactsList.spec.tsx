/* eslint-disable camelcase */
import * as React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { useGetArtifactsList } from '#~/concepts/pipelines/apiHooks/useGetArtifactsList';
import { PipelineArtifactTypeKF } from '#~/concepts/pipelines/kfTypes';
import { ArtifactsList } from '#~/pages/pipelines/global/experiments/artifacts/ArtifactsList';

jest.mock('#~/concepts/pipelines/apiHooks/useGetArtifactsList', () => ({
  useGetArtifactsList: jest.fn(),
}));
jest.mock('@odh-dashboard/k8s-core/api/errorUtils', () => ({
  getGenericErrorCode: jest.fn(() => null),
}));
jest.mock('@odh-dashboard/ui-core/components/UnauthorizedError', () => ({
  __esModule: true,
  default: () => <div data-testid="unauthorized-error" />,
}));
jest.mock('../ArtifactsTable', () => ({
  ArtifactsTable: ({
    onNextPage,
    onPreviousPage,
    onPageSizeChange,
    onFilterUpdate,
  }: {
    onNextPage: (page: number) => void;
    onPreviousPage: (page: number) => void;
    onPageSizeChange: (size: number) => void;
    onFilterUpdate: (key: string, value: string) => void;
  }) => (
    <div data-testid="artifacts-table">
      <button type="button" onClick={() => onNextPage(2)}>
        Next
      </button>
      <button type="button" onClick={() => onPreviousPage(1)}>
        Previous
      </button>
      <button type="button" onClick={() => onPageSizeChange(20)}>
        20 per page
      </button>
      <button type="button" onClick={() => onFilterUpdate('name', 'filtered')}>
        Filter
      </button>
    </div>
  ),
}));

describe('ArtifactsList', () => {
  const useGetArtifactsListMock = jest.mocked(useGetArtifactsList);

  beforeEach(() => jest.clearAllMocks());

  it('should show empty state when the REST response has no artifacts', () => {
    useGetArtifactsListMock.mockReturnValue({
      data: {},
      loaded: true,
      error: undefined,
      refresh: jest.fn(),
    });
    render(<ArtifactsList />);
    expect(screen.getByTestId('artifacts-list-empty-state')).toBeInTheDocument();
  });

  it('should retain pagination for an empty continuation page', () => {
    const artifact = { artifact_id: 'id', name: 'one', type: PipelineArtifactTypeKF.DATASET };
    useGetArtifactsListMock.mockImplementation((pageToken) => ({
      data: pageToken ? { artifacts: [] } : { artifacts: [artifact], next_page_token: 'next-page' },
      loaded: true,
      error: undefined,
      refresh: jest.fn(),
    }));
    render(<ArtifactsList />);
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByTestId('artifacts-table')).toBeInTheDocument();
    expect(screen.queryByTestId('artifacts-list-empty-state')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Previous' }));
    expect(useGetArtifactsListMock).toHaveBeenLastCalledWith(undefined, 10, undefined);
  });

  it('should show the table when artifacts exist', () => {
    useGetArtifactsListMock.mockReturnValue({
      data: {
        artifacts: [{ artifact_id: 'id', name: 'one', type: PipelineArtifactTypeKF.DATASET }],
      },
      loaded: true,
      error: undefined,
      refresh: jest.fn(),
    });
    render(<ArtifactsList />);
    expect(screen.getByTestId('artifacts-table')).toBeInTheDocument();
  });

  it('should display REST errors rather than treating them as an empty result', () => {
    const refresh = jest.fn();
    useGetArtifactsListMock.mockReturnValue({
      data: undefined,
      loaded: false,
      error: new Error('Failed'),
      refresh,
    });
    render(<ArtifactsList />);
    expect(screen.getByText('There was an issue loading artifacts')).toBeInTheDocument();
    expect(screen.getByText('Failed')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('should use the next-page token and reset pagination when a filter changes', () => {
    useGetArtifactsListMock.mockReturnValue({
      data: {
        artifacts: [{ artifact_id: 'id', name: 'one', type: PipelineArtifactTypeKF.DATASET }],
        next_page_token: 'token-2',
      },
      loaded: true,
      error: undefined,
      refresh: jest.fn(),
    });
    render(<ArtifactsList />);
    expect(useGetArtifactsListMock).toHaveBeenLastCalledWith(undefined, 10, undefined);
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(useGetArtifactsListMock).toHaveBeenLastCalledWith('token-2', 10, undefined);
    fireEvent.click(screen.getByRole('button', { name: 'Filter' }));
    expect(useGetArtifactsListMock).toHaveBeenLastCalledWith(
      undefined,
      10,
      JSON.stringify({
        predicates: [{ key: 'name', operation: 'IS_SUBSTRING', string_value: 'filtered' }],
      }),
    );
  });

  it('should reset the page token when the page size changes', () => {
    useGetArtifactsListMock.mockReturnValue({
      data: {
        artifacts: [{ artifact_id: 'id', name: 'one', type: PipelineArtifactTypeKF.DATASET }],
        next_page_token: 'token-2',
      },
      loaded: true,
      error: undefined,
      refresh: jest.fn(),
    });
    render(<ArtifactsList />);
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(useGetArtifactsListMock).toHaveBeenLastCalledWith('token-2', 10, undefined);
    fireEvent.click(screen.getByRole('button', { name: '20 per page' }));
    expect(useGetArtifactsListMock).toHaveBeenLastCalledWith(undefined, 20, undefined);
  });

  it('should keep the filter toolbar mounted while a new filtered request loads', () => {
    const artifact = { artifact_id: 'id', name: 'one', type: PipelineArtifactTypeKF.DATASET };
    useGetArtifactsListMock.mockImplementation((_token, _size, filter) => ({
      data: filter ? undefined : { artifacts: [artifact] },
      loaded: !filter,
      error: undefined,
      refresh: jest.fn(),
    }));
    render(<ArtifactsList />);
    fireEvent.click(screen.getByRole('button', { name: 'Filter' }));
    expect(screen.getByTestId('artifacts-table')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Filter' })).toBeInTheDocument();
  });

  it('should offer recovery from filter errors', () => {
    const artifact = { artifact_id: 'id', name: 'one', type: PipelineArtifactTypeKF.DATASET };
    useGetArtifactsListMock.mockImplementation((_token, _size, filter) => ({
      data: filter ? undefined : { artifacts: [artifact] },
      loaded: !filter,
      error: filter ? new Error('Unsupported filter') : undefined,
      refresh: jest.fn(),
    }));
    render(<ArtifactsList />);
    fireEvent.click(screen.getByRole('button', { name: 'Filter' }));
    expect(screen.getByText('Unsupported filter')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(screen.getByTestId('artifacts-table')).toBeInTheDocument();
  });

  it('should render unauthorized state for gRPC permission failures', () => {
    useGetArtifactsListMock.mockReturnValue({
      data: undefined,
      loaded: false,
      error: Object.assign(new Error('Permission denied'), { grpcCode: 7 }),
      refresh: jest.fn(),
    });
    render(<ArtifactsList />);
    expect(screen.getByTestId('unauthorized-error')).toBeInTheDocument();
  });
});
