import * as React from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import type { DashboardResource, TimeRangeValue } from '@perses-dev/core';
import { useTimeRange } from '@perses-dev/plugin-system';
import PersesProvider from '../PersesProvider';

jest.mock('../../persesPluginsLoader', () => ({
  createPluginLoader: () => ({ loadPlugin: jest.fn() }),
}));
jest.mock('../../perses-client', () => ({
  OdhDatasourceApi: class {},
  CachedDatasourceAPI: class {},
  PERSES_PROXY_BASE_PATH: '/perses',
}));

const dashboard = {
  kind: 'Dashboard',
  metadata: { name: 'dashboard-usage' },
  spec: { display: { name: 'Usage' }, variables: [] },
} as unknown as DashboardResource;

const FORTY_DAYS_AGO = new Date('2026-08-15T00:00:00Z');
const NOW = new Date('2026-09-24T00:00:00Z');

type ProbeProps = {
  requested: TimeRangeValue;
};

/** Exposes the range panels query and a button that selects `requested`. */
const Probe: React.FC<ProbeProps> = ({ requested }) => {
  const { timeRange, absoluteTimeRange, setTimeRange } = useTimeRange();
  const location = useLocation();
  return (
    <div>
      <div data-testid="time-range">{JSON.stringify(timeRange)}</div>
      <div data-testid="absolute-range">
        {absoluteTimeRange.start.toISOString()} / {absoluteTimeRange.end.toISOString()}
      </div>
      <div data-testid="location">{location.search}</div>
      <button data-testid="select-range" onClick={() => setTimeRange(requested)} />
    </div>
  );
};

const renderProvider = (
  initialEntry: string,
  requested: TimeRangeValue,
  props: Omit<React.ComponentProps<typeof PersesProvider>, 'children' | 'dashboardResource'> = {},
) =>
  render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <PersesProvider dashboardResource={dashboard} syncToUrl {...props}>
        <Probe requested={requested} />
      </PersesProvider>
    </MemoryRouter>,
  );

describe('PersesProvider time range bounds', () => {
  beforeAll(() => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
    jest.setSystemTime(NOW);
  });

  afterAll(() => {
    jest.useRealTimers();
  });

  it('keeps a custom range that fits the bound', async () => {
    const onAdjusted = jest.fn();
    const requested = {
      start: new Date('2026-09-23T00:00:00Z'),
      end: new Date('2026-09-24T00:00:00Z'),
    };

    renderProvider('/', requested, { maxAbsoluteRange: '30d', onTimeRangeAdjusted: onAdjusted });
    await waitFor(() => expect(screen.getByTestId('time-range').textContent).toContain('30m'));
    expect(onAdjusted).not.toHaveBeenCalled();

    act(() => screen.getByTestId('select-range').click());

    await waitFor(() =>
      expect(screen.getByTestId('time-range').textContent).toBe(JSON.stringify(requested)),
    );
    expect(screen.getByTestId('location').textContent).toContain(
      `start=${new Date('2026-09-23T00:00:00Z').getTime()}`,
    );
    expect(onAdjusted).not.toHaveBeenCalled();
  });

  it('shortens a range longer than the bound before it can break the panels', async () => {
    const onAdjusted = jest.fn();
    const requested = { start: FORTY_DAYS_AGO, end: NOW };

    renderProvider('/', requested, { maxAbsoluteRange: '30d', onTimeRangeAdjusted: onAdjusted });
    await waitFor(() => expect(screen.getByTestId('time-range').textContent).toContain('30m'));

    act(() => screen.getByTestId('select-range').click());

    // Both the display range and the range panels query must be the clamped one.
    await waitFor(() =>
      expect(screen.getByTestId('absolute-range').textContent).toBe(
        `${new Date('2026-08-25T00:00:00Z').toISOString()} / ${NOW.toISOString()}`,
      ),
    );
    expect(screen.getByTestId('time-range').textContent).toBe(
      JSON.stringify({ start: new Date('2026-08-25T00:00:00Z'), end: NOW }),
    );
    expect(screen.getByTestId('location').textContent).toContain(
      `start=${new Date('2026-08-25T00:00:00Z').getTime()}`,
    );
    expect(onAdjusted).toHaveBeenCalledWith(
      requested,
      { start: new Date('2026-08-25T00:00:00Z'), end: NOW },
      'too-long',
    );
  });

  it('does not shorten any range when no bound is configured', async () => {
    const requested = { start: FORTY_DAYS_AGO, end: NOW };

    renderProvider('/', requested);
    await waitFor(() => expect(screen.getByTestId('time-range').textContent).toContain('30m'));

    act(() => screen.getByTestId('select-range').click());

    await waitFor(() =>
      expect(screen.getByTestId('absolute-range').textContent).toBe(
        `${FORTY_DAYS_AGO.toISOString()} / ${NOW.toISOString()}`,
      ),
    );
  });

  it('ignores an unqueryable range instead of leaving every panel in an error state', async () => {
    const onRejected = jest.fn();
    const requested = {
      start: new Date('2026-09-24T00:00:00Z'),
      end: new Date('2026-09-23T00:00:00Z'),
    };

    renderProvider('/', requested, { maxAbsoluteRange: '30d', onTimeRangeRejected: onRejected });
    await waitFor(() => expect(screen.getByTestId('time-range').textContent).toContain('30m'));

    act(() => screen.getByTestId('select-range').click());

    await waitFor(() => expect(onRejected).toHaveBeenCalledWith(requested, 'invalid-range'));
    expect(screen.getByTestId('time-range').textContent).toBe(
      JSON.stringify({ pastDuration: '30m' }),
    );
    expect(screen.getByTestId('absolute-range').textContent).toBe(
      `${new Date('2026-09-23T23:30:00Z').toISOString()} / ${NOW.toISOString()}`,
    );
  });

  it('reports an overlong URL range after mounting', async () => {
    const onAdjusted = jest.fn();
    const startMs = new Date('2026-05-01T00:00:00Z').getTime();
    const endMs = NOW.getTime();

    renderProvider(
      `/?start=${startMs}&end=${endMs}`,
      { pastDuration: '1h' },
      {
        maxAbsoluteRange: '30d',
        onTimeRangeAdjusted: onAdjusted,
      },
    );

    const requested = { start: new Date(startMs), end: new Date(endMs) };
    const adjusted = { start: new Date('2026-08-25T00:00:00Z'), end: NOW };
    await waitFor(() => expect(onAdjusted).toHaveBeenCalledWith(requested, adjusted, 'too-long'));
    expect(onAdjusted).toHaveBeenCalledTimes(1);
  });

  it('reports an invalid URL range after mounting', async () => {
    const onRejected = jest.fn();

    renderProvider(
      '/?start=1000&end=0',
      { pastDuration: '1h' },
      {
        maxAbsoluteRange: '30d',
        onTimeRangeRejected: onRejected,
      },
    );

    await waitFor(() =>
      expect(onRejected).toHaveBeenCalledWith(
        { start: new Date(1000), end: new Date(0) },
        'invalid-range',
      ),
    );
    expect(onRejected).toHaveBeenCalledTimes(1);
  });

  it('falls back to the default duration when the URL carries an unparsable range', async () => {
    renderProvider('/?start=not-a-date&end=also-not-a-date', { pastDuration: '1h' });

    await waitFor(() =>
      expect(screen.getByTestId('time-range').textContent).toBe(
        JSON.stringify({ pastDuration: '30m' }),
      ),
    );
    expect(screen.getByTestId('absolute-range').textContent).toBe(
      `${new Date('2026-09-23T23:30:00Z').toISOString()} / ${NOW.toISOString()}`,
    );
  });

  it('falls back to the default duration when the URL range is longer than the bound', async () => {
    const startMs = new Date('2026-05-01T00:00:00Z').getTime();
    const endMs = NOW.getTime();

    renderProvider(
      `/?start=${startMs}&end=${endMs}`,
      { pastDuration: '1h' },
      {
        maxAbsoluteRange: '30d',
      },
    );

    await waitFor(() =>
      expect(screen.getByTestId('absolute-range').textContent).toBe(
        `${new Date('2026-08-25T00:00:00Z').toISOString()} / ${NOW.toISOString()}`,
      ),
    );
  });
});
