import '@testing-library/jest-dom';
import * as React from 'react';
import { act, render, screen } from '@testing-library/react';
import {
  McpAcceptedReason,
  McpConditionStatus,
  McpConditionType,
  McpDeploymentCondition,
  McpReadyReason,
} from '~/odh/types/mcpDeploymentTypes';
import McpDeploymentStatusLabel from '~/odh/pages/mcpDeployments/McpDeploymentStatusLabel';
import { MCP_UNAVAILABLE_GRACE } from '~/odh/pages/mcpDeployments/utils';
import { createReadyConditions } from './mcpDeploymentTestUtils';

const NOW = Date.parse('2026-11-30T10:00:00Z');

const unavailableSince = (since: number): McpDeploymentCondition[] => [
  {
    type: McpConditionType.ACCEPTED,
    status: McpConditionStatus.TRUE,
    reason: McpAcceptedReason.VALID,
  },
  {
    type: McpConditionType.AVAILABLE,
    status: McpConditionStatus.FALSE,
    reason: McpReadyReason.WORKLOAD_UNAVAILABLE,
    message: 'No healthy instances',
    lastTransitionTime: new Date(since).toISOString(),
  },
];

const label = () => screen.getByTestId('mcp-deployment-status-label');

describe('McpDeploymentStatusLabel', () => {
  let setTimeoutSpy: jest.SpyInstance;
  let clearTimeoutSpy: jest.SpyInstance;

  // PatternFly and React set timers of their own, so the label's is told apart by its delay.
  const timersFor = (delay: number) =>
    setTimeoutSpy.mock.results.filter(
      (_result, index) => setTimeoutSpy.mock.calls[index][1] === delay,
    );
  const cleared = (timer: jest.MockResult<unknown>) =>
    clearTimeoutSpy.mock.calls.some(([id]) => id === timer.value);

  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(NOW);
    setTimeoutSpy = jest.spyOn(global, 'setTimeout');
    clearTimeoutSpy = jest.spyOn(global, 'clearTimeout');
  });

  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it('should show Initializing for a server that became unavailable a moment ago', () => {
    render(<McpDeploymentStatusLabel conditions={unavailableSince(NOW - 5000)} />);
    expect(label()).toHaveTextContent('Initializing');
  });

  it('should change to Unavailable when the grace period ends, without new data', () => {
    render(<McpDeploymentStatusLabel conditions={unavailableSince(NOW - 5000)} />);

    act(() => {
      jest.advanceTimersByTime(MCP_UNAVAILABLE_GRACE - 5000 - 1);
    });
    expect(label()).toHaveTextContent('Initializing');

    act(() => {
      jest.advanceTimersByTime(1);
    });
    expect(label()).toHaveTextContent('Unavailable');
    expect(timersFor(MCP_UNAVAILABLE_GRACE - 5000)).toHaveLength(1);
  });

  it('should show Unavailable at once when the grace period is already over', () => {
    render(<McpDeploymentStatusLabel conditions={unavailableSince(NOW - MCP_UNAVAILABLE_GRACE)} />);
    expect(label()).toHaveTextContent('Unavailable');
  });

  it('should measure from the creation time when the condition has no transition time', () => {
    const conditions = unavailableSince(NOW).map((condition) => ({
      ...condition,
      lastTransitionTime: undefined,
    }));
    render(
      <McpDeploymentStatusLabel
        conditions={conditions}
        creationTimestamp={new Date(NOW - 5000).toISOString()}
      />,
    );
    expect(label()).toHaveTextContent('Initializing');

    act(() => {
      jest.advanceTimersByTime(MCP_UNAVAILABLE_GRACE - 5000);
    });
    expect(label()).toHaveTextContent('Unavailable');
  });

  it('should start a new grace period when a running server becomes unavailable again', () => {
    const { rerender } = render(<McpDeploymentStatusLabel conditions={createReadyConditions()} />);
    expect(label()).toHaveTextContent('Available');

    // The next poll, long after the label was first rendered.
    act(() => {
      jest.advanceTimersByTime(60000);
    });
    rerender(<McpDeploymentStatusLabel conditions={unavailableSince(NOW + 58000)} />);
    expect(label()).toHaveTextContent('Initializing');

    act(() => {
      jest.advanceTimersByTime(MCP_UNAVAILABLE_GRACE - 2000);
    });
    expect(label()).toHaveTextContent('Unavailable');
  });

  it('should show Unavailable for conditions that arrive after their grace period', () => {
    const { rerender } = render(
      <McpDeploymentStatusLabel conditions={unavailableSince(NOW - 5000)} />,
    );
    act(() => {
      jest.advanceTimersByTime(MCP_UNAVAILABLE_GRACE);
    });
    expect(label()).toHaveTextContent('Unavailable');

    act(() => {
      jest.advanceTimersByTime(60000);
    });
    rerender(<McpDeploymentStatusLabel conditions={unavailableSince(NOW + 50000)} />);
    expect(label()).toHaveTextContent('Unavailable');
  });

  it('should drop the timer when the server becomes available first', () => {
    const { rerender } = render(
      <McpDeploymentStatusLabel conditions={unavailableSince(NOW - 5000)} />,
    );
    const [timer] = timersFor(MCP_UNAVAILABLE_GRACE - 5000);
    expect(cleared(timer)).toBe(false);

    rerender(<McpDeploymentStatusLabel conditions={createReadyConditions()} />);
    expect(label()).toHaveTextContent('Available');
    expect(cleared(timer)).toBe(true);
  });

  it('should clear the timer when it is removed', () => {
    const { unmount } = render(
      <McpDeploymentStatusLabel conditions={unavailableSince(NOW - 5000)} />,
    );
    const [timer] = timersFor(MCP_UNAVAILABLE_GRACE - 5000);
    expect(cleared(timer)).toBe(false);

    unmount();
    expect(cleared(timer)).toBe(true);
  });
});
