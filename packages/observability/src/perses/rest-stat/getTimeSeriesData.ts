import type { TimeSeries, TimeSeriesData } from '@perses-dev/core';
import type { TimeSeriesQueryContext, TimeSeriesQueryPlugin } from '@perses-dev/plugin-system';
import { replaceVariables } from '@perses-dev/plugin-system';
import jsonata from 'jsonata';
import { DEFAULT_EMPTY_TEXT } from './constants';
import { interpolateJsonBody } from './json';
import type { RestStatQuerySpec } from './types';
import { addTimeRangeQuery, buildRestStatRequestUrl } from './url';

class EmptyDataError extends Error {}

type LabelValue = string | number | boolean;
type LabelMap = Record<string, string>;
type LabelMapValue = Record<string, LabelValue | null>;

const isLabelMap = (value: unknown): value is LabelMapValue => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  return Object.values(value).every(
    (entry) =>
      entry === null ||
      typeof entry === 'string' ||
      typeof entry === 'number' ||
      typeof entry === 'boolean',
  );
};

const normalizeLabels = (value: unknown): LabelMap | undefined => {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (!isLabelMap(value)) {
    throw new Error('RestStatQuery labels expression must return a label map.');
  }
  const labels: LabelMap = {};
  for (const [key, entry] of Object.entries(value)) {
    if (entry !== null) {
      labels[key] = String(entry);
    }
  }
  return labels;
};

const evaluate = async (expression: string, data: unknown): Promise<unknown> => {
  const compiled = jsonata(expression);
  return compiled.evaluate(data);
};

const getEmptyText = (spec: RestStatQuerySpec): string => spec.emptyText ?? DEFAULT_EMPTY_TEXT;

const getStaticSeriesName = (
  spec: RestStatQuerySpec,
  context: TimeSeriesQueryContext,
): string | undefined => {
  const name = spec.name ?? spec.seriesName;
  return name ? replaceVariables(name, context.variableState) : undefined;
};

const buildSeries = async (
  spec: RestStatQuerySpec,
  response: unknown,
  context: TimeSeriesQueryContext,
): Promise<TimeSeriesData['series']> => {
  const valueExpression = spec.value || spec.jsonataExpression;
  if (!valueExpression) {
    throw new Error('RestStatQuery requires a JSONata value expression.');
  }

  const rawValue = await evaluate(valueExpression, response);
  const rawValues = Array.isArray(rawValue) ? rawValue : [rawValue];
  if (rawValues.length === 0) {
    throw new EmptyDataError();
  }

  const rawLabels = spec.labels ? await evaluate(spec.labels, response) : undefined;
  const labelSets = Array.isArray(rawLabels) ? rawLabels : undefined;
  if (labelSets && labelSets.length !== rawValues.length) {
    throw new Error('RestStatQuery labels and values must have the same length.');
  }

  const staticName = getStaticSeriesName(spec, context);
  const timestamp = context.timeRange.end.getTime();

  return rawValues.map((value, index) => {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new EmptyDataError();
    }

    const labels = normalizeLabels(labelSets ? labelSets[index] : rawLabels);
    const labelName = labels ? Object.values(labels).join(', ') : undefined;
    const series: TimeSeries = {
      name: staticName ?? labelName ?? `series-${index + 1}`,
      values: [[timestamp, value]],
    };
    if (labels) {
      series.labels = labels;
    }
    return series;
  });
};

export const getTimeSeriesData: TimeSeriesQueryPlugin<RestStatQuerySpec>['getTimeSeriesData'] =
  async (spec, context, abortSignal) => {
    const emptyText = getEmptyText(spec);

    try {
      const path = replaceVariables(spec.path, context.variableState);
      const query = Object.fromEntries(
        Object.entries(spec.query ?? {}).map(([key, value]) => [
          key,
          replaceVariables(value, context.variableState),
        ]),
      );
      const queryWithTimeRange = addTimeRangeQuery(query, context.timeRange);
      const url = buildRestStatRequestUrl({ path, query: queryWithTimeRange });
      const method = spec.method ?? 'GET';
      const body =
        method === 'POST' && spec.body
          ? interpolateJsonBody(spec.body, context.variableState)
          : undefined;

      const response = await fetch(url, {
        method,
        headers: body ? { 'Content-Type': 'application/json' } : undefined,
        body,
        signal: abortSignal,
      });

      if (!response.ok) {
        throw new EmptyDataError();
      }

      const data: unknown = await response.json();
      return {
        timeRange: context.timeRange,
        series: await buildSeries(spec, data, context),
      };
    } catch (error) {
      if (abortSignal?.aborted || (error instanceof Error && error.name === 'AbortError')) {
        throw error;
      }
      if (error instanceof EmptyDataError) {
        throw new Error(emptyText);
      }
      throw error;
    }
  };
