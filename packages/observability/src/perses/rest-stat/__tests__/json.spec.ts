import { interpolateJsonBody } from '../json';

const variableState = (value: string) => ({
  tenant: { value, loading: false, error: undefined },
});

describe('interpolateJsonBody', () => {
  it('should keep variable values from changing the JSON structure', () => {
    const tenant = 'x", "admin": true, "y":"';

    const result = interpolateJsonBody('{"tenant":"${tenant}"}', variableState(tenant));

    expect(JSON.parse(result)).toEqual({ tenant });
  });

  it('should escape quotes, backslashes, and control characters in values', () => {
    const tenant = 'quote: " slash: \\ newline: \n tab: \t';

    const result = interpolateJsonBody('{"tenant":"${tenant}"}', variableState(tenant));

    expect(JSON.parse(result)).toEqual({ tenant });
  });

  it('should interpolate nested arrays, object values, and keys', () => {
    const result = interpolateJsonBody(
      '{"items":["${tenant}"],"meta":{"${tenant}":"${tenant}"}}',
      variableState('team-a'),
    );

    expect(JSON.parse(result)).toEqual({
      items: ['team-a'],
      meta: { 'team-a': 'team-a' },
    });
  });

  it('should leave non-string JSON values unchanged', () => {
    const result = interpolateJsonBody('{"count":2,"enabled":true}', variableState('team-a'));

    expect(JSON.parse(result)).toEqual({ count: 2, enabled: true });
  });

  it('should reject templates with variables outside JSON strings', () => {
    expect(() => interpolateJsonBody('{"limit":${tenant}}', variableState('team-a'))).toThrow(
      'valid JSON',
    );
  });

  it('should reject malformed JSON templates', () => {
    expect(() => interpolateJsonBody('{"tenant":', variableState('team-a'))).toThrow('valid JSON');
  });
});
