import type { TimeRangeValue } from '@perses-dev/core';
import { durationStringToMs, normalizeTimeRange } from '../timeRangeBounds';

const NOW = new Date('2026-09-24T12:00:00Z');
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

    expect(normalizeTimeRange(range, { now: NOW })).toEqual({ outcome: 'unchanged', value: range });
  });

  it('should shorten an absolute range longer than the bound from the start', () => {
    const range = absolute('2026-06-01T00:00:00Z', '2026-09-24T00:00:00Z');

    const result = normalizeTimeRange(range, { maxAbsoluteRange: '30d', now: NOW });

    expect(result.outcome).toBe('adjusted');
    if (result.outcome !== 'adjusted') {
      throw new Error('expected an adjusted range');
    }
    expect(result.reason).toBe('too-long');
    expect(result.value).toEqual({
      start: new Date('2026-08-25T00:00:00Z'),
      end: new Date('2026-09-24T00:00:00Z'),
    });
  });

  it('should not shorten a range that fits the bound', () => {
    const range = absolute('2026-09-23T00:00:00Z', '2026-09-24T00:00:00Z');

    expect(normalizeTimeRange(range, { maxAbsoluteRange: '30d', now: NOW }).outcome).toBe(
      'unchanged',
    );
  });

  it('should drop an end in the future back to now when asked to', () => {
    const range = absolute('2026-09-24T00:00:00Z', '2027-01-01T00:00:00Z');

    const result = normalizeTimeRange(range, {
      maxAbsoluteRange: '30d',
      clampFutureEnd: true,
      now: NOW,
    });

    expect(result.outcome).toBe('adjusted');
    if (result.outcome !== 'adjusted') {
      throw new Error('expected an adjusted range');
    }
    expect(result.reason).toBe('end-in-future');
    expect(result.value).toEqual({ start: new Date('2026-09-24T00:00:00Z'), end: NOW });
  });

  it('should reject a wholly future range after clamping its end to now', () => {
    const range = absolute('2026-09-25T00:00:00Z', '2026-09-26T00:00:00Z');

    expect(
      normalizeTimeRange(range, {
        maxAbsoluteRange: '30d',
        clampFutureEnd: true,
        now: NOW,
      }),
    ).toEqual({ outcome: 'rejected', reason: 'invalid-range' });
  });

  it('should reject a future range whose start equals now after clamping', () => {
    const range = absolute('2026-09-24T12:00:00Z', '2026-09-26T00:00:00Z');

    expect(
      normalizeTimeRange(range, {
        maxAbsoluteRange: '30d',
        clampFutureEnd: true,
        now: NOW,
      }),
    ).toEqual({ outcome: 'rejected', reason: 'invalid-range' });
  });

  it('should reject an unparsable range restored from the URL', () => {
    expect(
      normalizeTimeRange({ start: new Date('nope'), end: new Date('2026-09-24T00:00:00Z') }),
    ).toEqual({ outcome: 'rejected', reason: 'invalid-range' });
  });

  it('should reject an empty or inverted range', () => {
    const start = new Date('2026-09-24T00:00:00Z');
    const end = new Date('2026-09-23T00:00:00Z');

    expect(normalizeTimeRange({ start, end })).toEqual({
      outcome: 'rejected',
      reason: 'invalid-range',
    });
    expect(normalizeTimeRange({ start, end: start })).toEqual({
      outcome: 'rejected',
      reason: 'invalid-range',
    });
  });
});
