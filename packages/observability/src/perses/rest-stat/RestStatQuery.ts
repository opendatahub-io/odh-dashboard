import type { TimeSeriesQueryPlugin } from '@perses-dev/plugin-system';
import { parseVariables } from '@perses-dev/plugin-system';
import { getTimeSeriesData } from './getTimeSeriesData';
import type { RestStatQuerySpec } from './types';

const getSpecVariables = (spec: RestStatQuerySpec): string[] => {
  const queryVariables = Object.values(spec.query ?? {}).flatMap((value) => parseVariables(value));
  const bodyVariables = spec.body ? parseVariables(spec.body) : [];
  const name = spec.name ?? spec.seriesName;
  const nameVariables = name ? parseVariables(name) : [];

  return [
    ...new Set([
      ...parseVariables(spec.path),
      ...queryVariables,
      ...bodyVariables,
      ...nameVariables,
    ]),
  ];
};

export const RestStatQuery: TimeSeriesQueryPlugin<RestStatQuerySpec> = {
  getTimeSeriesData,
  createInitialOptions: () => ({
    path: '',
    method: 'GET',
    value: '',
  }),
  dependsOn: (spec) => ({ variables: getSpecVariables(spec) }),
};
