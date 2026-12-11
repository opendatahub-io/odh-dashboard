import { LokiTimeSeriesQuery as upstream } from '@perses-dev/loki-plugin';
import type { LokiClient } from '@perses-dev/loki-plugin';
import type { TimeSeriesQueryContext } from '@perses-dev/plugin-system';

export * from '@perses-dev/loki-plugin';

const intervalSelector = '[$__interval]';
// Skip quoted strings and comments, where a user filter can contain the marker literally.
const selectorOrLiteral = /"(?:\\.|[^"\\])*"|`[^`]*`|#[^\n]*|\[\$__interval\]/g;
const unitMs: Record<string, number> = { s: 1000, m: 60000, h: 3600000 };

type Selector = Parameters<TimeSeriesQueryContext['datasourceStore']['getDatasourceClient']>[0];

export const LokiTimeSeriesQuery: typeof upstream = {
  ...upstream,
  async getTimeSeriesData(spec, context, signal) {
    if (context.mode === 'instant' || !spec.query.includes(intervalSelector)) {
      return upstream.getTimeSeriesData(spec, context, signal);
    }

    let stepMs = 0;
    let executedQueryString = '';
    const datasourceStore = {
      ...context.datasourceStore,
      async getDatasourceClient<Client>(selector: Selector): Promise<Client> {
        const client = await context.datasourceStore.getDatasourceClient<Client & LokiClient>(
          selector,
        );
        const rangeClient: Client & LokiClient = {
          ...client,
          queryRange(params, headers) {
            // Both bundled Loki plugins serialize the final step in whole seconds, minutes or hours.
            const { step } = params;
            if (!step) {
              throw new Error('An interval selector requires a Loki range query step.');
            }
            executedQueryString = params.query.replace(selectorOrLiteral, (match) =>
              match === intervalSelector ? `[${step}]` : match,
            );
            if (executedQueryString !== params.query) {
              stepMs = Number(step.slice(0, -1)) * unitMs[step.slice(-1)];
              if (!Number.isFinite(stepMs) || stepMs <= 0) {
                throw new Error(`Unsupported Loki range query step: ${step}`);
              }
            }
            return client.queryRange({ ...params, query: executedQueryString }, headers);
          },
        };
        return rangeClient;
      },
    };

    const data = await upstream.getTimeSeriesData(spec, { ...context, datasourceStore }, signal);
    if (!stepMs) {
      return data;
    }
    // Perses fills gaps starting at timeRange.start. Anchor that grid to an actual Loki
    // sample so an unaligned selection doesn't move every plotted point.
    const sample = data.series.find((series) => series.values.length)?.values[0];
    const selectedStart = context.timeRange.start.getTime();
    const start = sample
      ? new Date(sample[0] + Math.floor((selectedStart - sample[0]) / stepMs) * stepMs)
      : context.timeRange.start;
    return {
      ...data,
      timeRange: { ...context.timeRange, start },
      stepMs,
      metadata: { ...data.metadata, executedQueryString },
    };
  },
};
