# RestStatQuery

A generic Perses `TimeSeriesQuery` plugin that calls a same-origin Perses proxy path and maps a JSON response into `TimeSeriesData` with JSONata.

The plugin does not contain metering-specific endpoint logic and does not set identity or tenant headers. Dashboards configure the endpoint and query parameters in the panel spec.

## Query spec

```yaml
kind: TimeSeriesQuery
spec:
  plugin:
    kind: RestStatQuery
    spec:
      path: /proxy/projects/default/datasources/metering/api/v1/usage
      method: GET
      query:
        range: custom
      value: data[0].bu_cost
      name: Tenant spend
      emptyText: no data
```

- `path` is the Perses proxy path, including the upstream endpoint. It is appended to the dashboard's Perses API base path and must remain under the datasource proxy prefix; paths that escape it are rejected.
- `query` is optional. When `query.range` is `custom`, the plugin adds `from` and `to` as UTC `YYYY-MM-DD` dates from the Perses time range. Other query parameters are passed through unchanged.
- `body` is an optional JSON template for POST requests. Variables are substituted inside JSON string values and keys, then the result is serialized, so a value cannot change the JSON structure.
- `value` (or the POC alias `jsonataExpression`) is required and is a JSONata expression returning a number or an array of numbers. If `value` is empty, the plugin falls back to `jsonataExpression`.
- `labels` is an optional JSONata expression returning a label map or an array of label maps.
- `name` (or the POC alias `seriesName`) names a single series.
- HTTP error responses, empty responses, and null/non-numeric values throw `emptyText` (default `no data`) rather than producing a silent zero. Configuration and request errors are surfaced directly.

## CUE schema

The schema lives in `schemas/queries/rest-stat-query/query.cue` with valid and invalid examples under `tests/`. The frontend build copies it to `perses/rest-stat/schemas` in the dashboard output so it ships in the dashboard image.