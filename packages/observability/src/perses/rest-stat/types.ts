export type RestStatQueryMethod = 'GET' | 'POST';

export type RestStatQueryUnit = 'bu' | 'percent' | 'count';

export type RestStatQuerySpec = {
  /** Same-origin Perses proxy path, for example /proxy/projects/default/datasources/metering/api/v1/usage. */
  path: string;
  method?: RestStatQueryMethod;
  /** Query parameters. range=custom gets from/to from the Perses time range. */
  query?: Record<string, string>;
  /** JSON template for POST requests; variables are interpolated into string values and keys. */
  body?: string;
  /** JSONata expression returning a number or an array of numbers. */
  value?: string;
  /** Alias used by the original RestStatQuery POC. */
  jsonataExpression?: string;
  /** JSONata expression returning a label map or an array of label maps. */
  labels?: string;
  /** Series name used when no labels expression is supplied. */
  name?: string;
  /** Alias used by the original RestStatQuery POC. */
  seriesName?: string;
  unit?: RestStatQueryUnit;
  emptyText?: string;
};
