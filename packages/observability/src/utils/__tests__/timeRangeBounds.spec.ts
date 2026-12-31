import type { TimeRangeValue } from '@perses-dev/core';
import { durationStringToMs, normalizeTimeRange } from '../timeRangeBounds';

const DAY_MS = 24 * 60 * 60 * 1000;

const absolute = (startIso: string, endIso: string): TimeRangeValue => ({
  start: new Date(startIso),
  end: new Date(endIso),
});

describe('durationStringToMs', () => {
  it('should convert composite Perses duration strings', () => {
    expect(durationStringToMs('30m')).toBe(30 * 60 * 1000);
    expect(durationStringToMs('1h30m')).toBe(90 * 60 * 1000);
    expect(durationStringToMs('30d')).toBe(30 * DAY_MS);
    expect(durationStringToMs('1w')).toBe(7 * DAY_MS);
    expect(durationStringToMs('1y')).toBe(365 * DAY_MS);
  });
});

describe('normalizeTimeRange', () => {
  it('should leave a relative range untouched', () => {
    expect(normalizeTimeRange({ pastDuration: '1h' })).toEqual({
      outcome: 'unchanged',
      value: { pastDuration: '1h' },
    });
  });

  it('should leave an absolute range untouched when no bound applies', () => {
    const range = absolute('2025-01-01T00:00:00Z', '2025-06-01T00:00:00Z');

    expect(normalizeTimeRange(range)).toEqual({ outcome: 'unchanged', value: range });
  });

  it('should not shorten a range that fits the bound', () => {
    const range = absolute('2026-09-23T00:00:00Z', '2026-09-24T00:00:00Z');

    expect(normalizeTimeRange(range, { maxAbsoluteRange: '30d' })).toEqual({
      outcome: 'unchanged',
      value: range,
    });
  });

  it('should shorten an absolute range longer than the bound from the start', () => {
    const range = absolute('2026-06-01T00:00:00Z', '2026-09-24T00:00:00Z');

    expect(normalizeTimeRange(range, { maxAbsoluteRange: '30d' })).toEqual({
      outcome: 'adjusted',
      value: {
        start: new Date('2026-08-25T00:00:00Z'),
        end: new Date('2026-09-24T00:00:00Z'),
      },
    });
  });
});
