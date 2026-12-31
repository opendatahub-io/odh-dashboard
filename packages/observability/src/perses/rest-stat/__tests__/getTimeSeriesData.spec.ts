import type { TimeSeriesQueryContext } from '@perses-dev/plugin-system';
import { getTimeSeriesData } from '../getTimeSeriesData';
import type { RestStatQuerySpec } from '../types';

const start = new Date('2026-01-01T00:00:00.000Z');
const end = new Date('2026-01-31T00:00:00.000Z');

const createContext = (): TimeSeriesQueryContext =>
  ({
    timeRange: { start, end },
    variableState: {},
    datasourceStore: {},
  } as TimeSeriesQueryContext);

const jsonResponse = (body: unknown): Response =>
  ({
    ok: true,
    status: 200,
    json: jest.fn().mockResolvedValue(body),
  } as unknown as Response);

const errorResponse = (status: number): Response =>
  ({
    ok: false,
    status,
    json: jest.fn(),
  } as unknown as Response);

const runQuery = (spec: RestStatQuerySpec, context = createContext()) =>
  getTimeSeriesData(spec, context);

describe('getTimeSeriesData', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    globalThis.fetch = jest.fn();
  });

  afterAll(() => {
    globalThis.fetch = originalFetch;
  });

  it('should call a proxy path and add custom range dates', async () => {
    jest.mocked(globalThis.fetch).mockResolvedValue(jsonResponse({ data: [{ bu_cost: 42 }] }));

    const result = await runQuery({
      path: '/proxy/projects/default/datasources/metering/api/v1/usage',
      query: { range: 'custom' },
      value: 'data[0].bu_cost',
      name: 'Tenant spend',
    });

    const [requestUrl, requestInit] = jest.mocked(globalThis.fetch).mock.calls[0];
    const url = new URL(String(requestUrl), window.location.origin);
    expect(url.pathname).toBe(
      '/perses/api/proxy/projects/default/datasources/metering/api/v1/usage',
    );
    expect(Object.fromEntries(url.searchParams)).toEqual({
      range: 'custom',
      from: '2026-01-01',
      to: '2026-01-30',
    });
    expect(requestInit).toMatchObject({ method: 'GET' });
    expect(result.series).toStrictEqual([
      {
        name: 'Tenant spend',
        values: [[end.getTime(), 42]],
      },
    ]);
  });

  it('should call a path without adding query parameters', async () => {
    jest
      .mocked(globalThis.fetch)
      .mockResolvedValue(jsonResponse({ items: [{ utilization: 0.75 }] }));

    const result = await runQuery({
      path: '/proxy/projects/default/datasources/metering/api/v1/my/utilization',
      jsonataExpression: 'items[0].utilization',
      seriesName: 'Budget utilization',
    });

    const url = new URL(
      String(jest.mocked(globalThis.fetch).mock.calls[0][0]),
      window.location.origin,
    );
    expect(url.search).toBe('');
    expect(result.series[0]).toMatchObject({
      name: 'Budget utilization',
      values: [[end.getTime(), 0.75]],
    });
  });

  it('should fall back to jsonataExpression when value is empty', async () => {
    jest
      .mocked(globalThis.fetch)
      .mockResolvedValue(jsonResponse({ items: [{ utilization: 0.5 }] }));

    const result = await runQuery({
      path: '/proxy/metering/api/v1/my/utilization',
      value: '',
      jsonataExpression: 'items[0].utilization',
    });

    expect(result.series[0].values).toEqual([[end.getTime(), 0.5]]);
  });

  it('should map JSONata labels to the series', async () => {
    jest
      .mocked(globalThis.fetch)
      .mockResolvedValue(jsonResponse({ items: [{ budget_name: 'team-a', utilization: 0.5 }] }));

    const result = await runQuery({
      path: '/proxy/metering/api/v1/my/utilization',
      value: 'items[0].utilization',
      labels: '{"budget": items[0].budget_name}',
      name: 'Budget utilization',
    });

    expect(result.series[0].labels).toEqual({ budget: 'team-a' });
  });

  it('should create one series per value when labels return an array', async () => {
    jest.mocked(globalThis.fetch).mockResolvedValue(
      jsonResponse({
        items: [
          { budget_name: 'team-a', utilization: 0.5 },
          { budget_name: 'team-b', utilization: 0.75 },
        ],
      }),
    );

    const result = await runQuery({
      path: '/proxy/metering/api/v1/my/utilization',
      value: 'items.utilization',
      labels: 'items.{"budget": budget_name}',
    });

    expect(result.series).toStrictEqual([
      {
        name: 'team-a',
        labels: { budget: 'team-a' },
        values: [[end.getTime(), 0.5]],
      },
      {
        name: 'team-b',
        labels: { budget: 'team-b' },
        values: [[end.getTime(), 0.75]],
      },
    ]);
  });

  it('should replace variables in the path and query', async () => {
    jest.mocked(globalThis.fetch).mockResolvedValue(jsonResponse({ data: [{ bu_cost: 1 }] }));

    await runQuery(
      {
        path: '/proxy/projects/${project}/datasources/metering/api/v1/usage',
        query: { range: '${range}' },
        value: 'data[0].bu_cost',
      },
      {
        ...createContext(),
        variableState: {
          project: { value: 'team-a', loading: false, error: undefined },
          range: { value: '30d', loading: false, error: undefined },
        },
      },
    );

    const url = new URL(
      String(jest.mocked(globalThis.fetch).mock.calls[0][0]),
      window.location.origin,
    );
    expect(url.pathname).toBe(
      '/perses/api/proxy/projects/team-a/datasources/metering/api/v1/usage',
    );
    expect(url.searchParams.get('range')).toBe('30d');
  });

  it('should send a JSON body with substituted variables for POST requests', async () => {
    jest.mocked(globalThis.fetch).mockResolvedValue(jsonResponse({ value: 1 }));

    await runQuery(
      {
        path: '/proxy/metering/api/v1/query',
        method: 'POST',
        body: '{"tenant":"${tenant}"}',
        value: 'value',
      },
      {
        ...createContext(),
        variableState: {
          tenant: { value: 'team-a', loading: false, error: undefined },
        },
      },
    );

    const [, requestInit] = jest.mocked(globalThis.fetch).mock.calls[0];
    expect(requestInit).toMatchObject({
      method: 'POST',
      body: '{"tenant":"team-a"}',
      headers: { 'Content-Type': 'application/json' },
    });
  });

  it('should keep variable values from changing the JSON body structure', async () => {
    jest.mocked(globalThis.fetch).mockResolvedValue(jsonResponse({ value: 1 }));
    const tenant = 'x", "admin": true, "y":"';

    await runQuery(
      {
        path: '/proxy/metering/api/v1/query',
        method: 'POST',
        body: '{"tenant":"${tenant}"}',
        value: 'value',
      },
      {
        ...createContext(),
        variableState: {
          tenant: { value: tenant, loading: false, error: undefined },
        },
      },
    );

    const [, requestInit] = jest.mocked(globalThis.fetch).mock.calls[0];
    expect(JSON.parse(String(requestInit?.body))).toEqual({ tenant });
  });

  it('should reject a POST body with variables outside JSON strings', async () => {
    await expect(
      runQuery({
        path: '/proxy/metering/api/v1/query',
        method: 'POST',
        body: '{"limit":${limit}}',
        value: 'value',
      }),
    ).rejects.toThrow('valid JSON');
  });

  it('should surface path validation errors instead of emptyText', async () => {
    await expect(runQuery({ path: '/api/v1/usage', value: 'value' })).rejects.toThrow(
      'must stay under the Perses datasource proxy path',
    );
  });

  it('should reject labels and values with different lengths', async () => {
    jest.mocked(globalThis.fetch).mockResolvedValue(
      jsonResponse({
        values: [1, 2],
        labels: [{ budget: 'team-a' }],
      }),
    );

    await expect(
      runQuery({ path: '/proxy/metering', value: 'values', labels: 'labels' }),
    ).rejects.toThrow('labels and values must have the same length');
  });

  it('should reject labels that are not label maps', async () => {
    jest.mocked(globalThis.fetch).mockResolvedValue(
      jsonResponse({
        value: 1,
        labels: ['not-a-map'],
      }),
    );

    await expect(
      runQuery({ path: '/proxy/metering', value: 'value', labels: 'labels' }),
    ).rejects.toThrow('labels expression must return a label map');
  });

  it('should throw emptyText for non-2xx responses', async () => {
    jest.mocked(globalThis.fetch).mockResolvedValue(errorResponse(500));

    await expect(
      runQuery({ path: '/proxy/metering', value: 'value', emptyText: 'no usage data' }),
    ).rejects.toThrow('no usage data');
  });

  it('should throw emptyText for null values', async () => {
    jest.mocked(globalThis.fetch).mockResolvedValue(jsonResponse({ value: null }));

    await expect(runQuery({ path: '/proxy/metering', value: 'value' })).rejects.toThrow('no data');
  });

  it('should throw emptyText for non-numeric values', async () => {
    jest.mocked(globalThis.fetch).mockResolvedValue(jsonResponse({ value: '12' }));

    await expect(runQuery({ path: '/proxy/metering', value: 'value' })).rejects.toThrow('no data');
  });

  it('should throw emptyText for an empty value array', async () => {
    jest.mocked(globalThis.fetch).mockResolvedValue(jsonResponse({ values: [] }));

    await expect(runQuery({ path: '/proxy/metering', value: 'values' })).rejects.toThrow('no data');
  });

  it('should rethrow abort errors', async () => {
    const abortError = new Error('aborted');
    abortError.name = 'AbortError';
    jest.mocked(globalThis.fetch).mockRejectedValue(abortError);
    const abortController = new AbortController();

    await expect(
      getTimeSeriesData(
        { path: '/proxy/metering', value: 'value' },
        createContext(),
        abortController.signal,
      ),
    ).rejects.toBe(abortError);
  });
});
