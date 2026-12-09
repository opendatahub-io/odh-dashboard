/* eslint-disable camelcase */
import * as React from 'react';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { loadRemote } from '@module-federation/runtime';
import { setupTrackingTest } from '~/__tests__/unit/testUtils/setupTrackingTest';
import MlflowRunTabs from '~/app/components/MlflowRunTabs';
import { EVAL_HUB_EVENTS } from '~/app/tracking/evalhubTrackingConstants';

const { mockTrackEvent, render } = setupTrackingTest();

jest.mock('@module-federation/runtime', () => ({
  loadRemote: jest.fn(),
}));

const mockLoadRemote = jest.mocked(loadRemote);

const RemoteComponent = jest.fn(() => <div data-testid="remote-run-tabs" />);

const defaultProps = { experimentId: '16', runUuid: 'run-1', workspace: 'test-ns' };

/** Flushes pending promise reactions without advancing timers. */
async function flushMicrotasks(): Promise<void> {
  await act(async () => {
    // Awaiting act flushes queued microtasks (promise reactions) only.
  });
}

/**
 * Advances jest fake timers past the component's automatic retry backoff
 * (RETRY_DELAY_MS * attempt: 1s after the first failure, 2s after the second),
 * flushing the intermediate promise reactions via act.
 */
async function advancePastAutoRetries(): Promise<void> {
  // Let the initial attempt's rejection flush so the first backoff timer exists.
  await flushMicrotasks();
  await act(async () => {
    jest.advanceTimersByTime(1000);
  });
  await act(async () => {
    jest.advanceTimersByTime(2000);
  });
}

beforeEach(() => {
  jest.clearAllMocks();
});

afterEach(() => {
  jest.useRealTimers();
});

describe('MlflowRunTabs', () => {
  it('should render a spinner while the remote is loading', () => {
    mockLoadRemote.mockReturnValue(
      new Promise(() => {
        // Intentionally never resolves — keeps the component in the loading state.
      }),
    );

    render(<MlflowRunTabs {...defaultProps} />);

    expect(screen.getByTestId('mlflow-run-tabs-loading')).toBeInTheDocument();
    expect(mockLoadRemote).toHaveBeenCalledWith('mlflowEmbedded/MlflowRunTabsWrapper');
  });

  it('should render the remote component with the run props once loaded', async () => {
    mockLoadRemote.mockResolvedValue({ default: RemoteComponent });

    render(<MlflowRunTabs {...defaultProps} />);

    await waitFor(() => expect(screen.getByTestId('remote-run-tabs')).toBeInTheDocument());
    expect(RemoteComponent).toHaveBeenCalledWith(
      expect.objectContaining(defaultProps),
      expect.anything(),
    );
  });

  it('should keep the current run in place until the next run is ready', async () => {
    const mockRemoteMount = jest.fn();
    const mockRemoteUnmount = jest.fn();
    const StatefulRemote = ({
      runUuid,
      onTabChange,
    }: {
      runUuid: string;
      onTabChange?: (tabName: string) => void;
    }) => {
      const [initialRunUuid] = React.useState(runUuid);
      React.useEffect(() => {
        mockRemoteMount();
        return () => mockRemoteUnmount();
      }, []);
      return (
        <div data-testid="remote-run-tabs">
          {initialRunUuid}
          <button onClick={() => onTabChange?.('overview')}>Ready</button>
        </div>
      );
    };
    mockLoadRemote.mockResolvedValue({ default: StatefulRemote });

    const { rerender } = render(<MlflowRunTabs {...defaultProps} />);
    await waitFor(() =>
      expect(screen.getByTestId('mlflow-run-tabs-active')).toHaveTextContent('run-1'),
    );

    const nextProps = { ...defaultProps, runUuid: 'run-2' };
    rerender(<MlflowRunTabs {...nextProps} />);

    expect(screen.getByTestId('mlflow-run-tabs-active')).toHaveTextContent('run-1');
    const pending = screen.getByTestId('mlflow-run-tabs-pending');
    expect(pending).toHaveTextContent('run-2');
    expect(pending).toHaveAttribute('aria-hidden', 'true');
    expect(screen.getByTestId('mlflow-run-tabs-active').parentElement).toHaveAttribute(
      'aria-busy',
      'true',
    );
    expect(screen.queryByTestId('mlflow-run-tabs-loading')).not.toBeInTheDocument();
    expect(mockRemoteMount).toHaveBeenCalledTimes(2);
    expect(mockRemoteUnmount).not.toHaveBeenCalled();

    fireEvent.click(within(pending).getByRole('button', { name: 'Ready', hidden: true }));

    expect(screen.getByTestId('mlflow-run-tabs-active')).toHaveTextContent('run-2');
    expect(screen.queryByTestId('mlflow-run-tabs-pending')).not.toBeInTheDocument();
    expect(mockRemoteMount).toHaveBeenCalledTimes(2);
    expect(mockRemoteUnmount).toHaveBeenCalledTimes(1);
    expect(mockLoadRemote).toHaveBeenCalledTimes(1);
  });

  it('should ignore a stale ready callback after a newer run is selected', async () => {
    const readyCallbacks = new Map<string, () => void>();
    const StatefulRemote = ({
      runUuid,
      onTabChange,
    }: {
      runUuid: string;
      onTabChange?: (tabName: string) => void;
    }) => {
      readyCallbacks.set(runUuid, () => onTabChange?.('overview'));
      return <div>{runUuid}</div>;
    };
    mockLoadRemote.mockResolvedValue({ default: StatefulRemote });

    const { rerender } = render(<MlflowRunTabs {...defaultProps} />);
    await waitFor(() =>
      expect(screen.getByTestId('mlflow-run-tabs-active')).toHaveTextContent('run-1'),
    );

    rerender(<MlflowRunTabs {...defaultProps} runUuid="run-2" />);
    rerender(<MlflowRunTabs {...defaultProps} runUuid="run-3" />);

    act(() => readyCallbacks.get('run-2')?.());
    expect(screen.getByTestId('mlflow-run-tabs-active')).toHaveTextContent('run-1');
    expect(screen.getByTestId('mlflow-run-tabs-pending')).toHaveTextContent('run-3');

    act(() => readyCallbacks.get('run-3')?.());
    expect(screen.getByTestId('mlflow-run-tabs-active')).toHaveTextContent('run-3');
    expect(screen.queryByTestId('mlflow-run-tabs-pending')).not.toBeInTheDocument();
    expect(mockLoadRemote).toHaveBeenCalledTimes(1);
  });

  it('should render nothing when the remote resolves without a component', async () => {
    mockLoadRemote.mockResolvedValue(undefined);

    const { container } = render(<MlflowRunTabs {...defaultProps} />);

    await waitFor(() =>
      expect(screen.queryByTestId('mlflow-run-tabs-loading')).not.toBeInTheDocument(),
    );
    expect(container.firstChild).toBeNull();
  });

  it('should retry automatically and recover from a transient load failure', async () => {
    jest.useFakeTimers();
    mockLoadRemote
      .mockRejectedValueOnce(new Error('transient blip'))
      .mockResolvedValue({ default: RemoteComponent });

    render(<MlflowRunTabs {...defaultProps} />);

    // Flush the initial rejection, then advance past the 1s backoff to the retry.
    await flushMicrotasks();
    await act(async () => {
      jest.advanceTimersByTime(1000);
    });

    expect(mockLoadRemote).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('remote-run-tabs')).toBeInTheDocument();
    expect(screen.queryByTestId('mlflow-run-tabs-error')).not.toBeInTheDocument();
    expect(mockTrackEvent).not.toHaveBeenCalled();
  });

  it('should show a retryable error and track the event after exhausting automatic retries', async () => {
    jest.useFakeTimers();
    mockLoadRemote.mockRejectedValue(new Error('chunk 404'));

    render(<MlflowRunTabs {...defaultProps} />);

    await advancePastAutoRetries();

    expect(mockLoadRemote).toHaveBeenCalledTimes(3);
    expect(screen.getByTestId('mlflow-run-tabs-error')).toBeInTheDocument();
    expect(mockTrackEvent).toHaveBeenCalledTimes(1);
    expect(mockTrackEvent).toHaveBeenCalledWith(
      EVAL_HUB_EVENTS.MLFLOW_RUN_TABS_LOAD_FAILED,
      {
        event_source: 'evalhub_ui',
        collection_type: 'unknown',
        provider_type: 'unknown',
      },
      expect.objectContaining({ pageContextPolicy: expect.any(Function) }),
    );
  });

  it('should restart the load cycle when Try again is clicked', async () => {
    jest.useFakeTimers();
    mockLoadRemote.mockRejectedValue(new Error('stale remote entry'));

    render(<MlflowRunTabs {...defaultProps} />);

    await advancePastAutoRetries();
    expect(screen.getByTestId('mlflow-run-tabs-error')).toBeInTheDocument();

    mockLoadRemote.mockResolvedValue({ default: RemoteComponent });
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await flushMicrotasks();

    expect(mockLoadRemote).toHaveBeenCalledTimes(4);
    expect(screen.getByTestId('remote-run-tabs')).toBeInTheDocument();
    expect(screen.queryByTestId('mlflow-run-tabs-error')).not.toBeInTheDocument();
  });

  it('should offer retry and page reload actions in the error state', async () => {
    // window.location.reload cannot be mocked in jsdom (non-configurable), so the
    // reload handler itself is not directly asserted here.
    jest.useFakeTimers();
    mockLoadRemote.mockRejectedValue(new Error('stale remote entry'));

    render(<MlflowRunTabs {...defaultProps} />);

    await advancePastAutoRetries();

    expect(screen.getByTestId('mlflow-run-tabs-error')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Reload page' })).toBeEnabled();
  });
});
