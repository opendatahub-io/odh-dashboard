import { getPluginModule } from '../getPluginModule';
import { RestStatQuery } from '../RestStatQuery';

describe('RestStatQuery', () => {
  it('should create initial options', () => {
    expect(RestStatQuery.createInitialOptions()).toEqual({
      path: '',
      method: 'GET',
      value: '',
    });
  });

  it('should report variables used by the query', () => {
    const result = RestStatQuery.dependsOn?.(
      {
        path: '/proxy/projects/${project}/datasources/metering/api/v1/usage',
        query: { range: '${range}' },
        body: '{"tenant":"${tenant}"}',
        name: '${label} spend',
      },
      {
        timeRange: { start: new Date(0), end: new Date(1) },
        variableState: {},
        datasourceStore: {
          getDatasource: jest.fn(),
          getDatasourceClient: jest.fn(),
          listDatasourceSelectItems: jest.fn(),
          getLocalDatasources: jest.fn(),
          setLocalDatasources: jest.fn(),
          getSavedDatasources: jest.fn(),
          setSavedDatasources: jest.fn(),
        },
      },
    );

    expect(result?.variables).toEqual(
      expect.arrayContaining(['project', 'range', 'tenant', 'label']),
    );
  });
});

describe('getPluginModule', () => {
  it('should expose RestStatQuery as a TimeSeriesQuery plugin', () => {
    expect(getPluginModule()).toEqual({
      kind: 'PluginModule',
      metadata: {
        name: '@odh-dashboard/observability-rest-stat',
        version: '0.0.0',
      },
      spec: {
        plugins: [
          {
            kind: 'TimeSeriesQuery',
            spec: {
              name: 'RestStatQuery',
              display: {
                name: 'REST Stat Query',
                description:
                  'Runs a REST request through the Perses proxy and maps JSON to TimeSeriesData.',
              },
            },
          },
        ],
      },
    });
  });
});
