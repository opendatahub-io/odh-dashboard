import { afterEach, beforeEach, describe, expect as assert, it, jest } from '@jest/globals';
import { buildApiKeyUsageExample } from '@odh-dashboard/maas/utils/api-keys';
import { parseMaaSUsageExample, verifyCreatedMaaSApiKeyRevoked } from '../maasApiKeyRevocation';

const validUsageExample = [
  'export API_KEY="secret-key"',
  'curl -X POST https://maas.example.com/model/v1/chat/completions \\',
  '  -H "Content-Type: application/json" \\',
  '  -H "Authorization: Bearer $API_KEY" \\',
  `  -d '{"model":"chat-model","messages":[{"role":"user","content":"Hello"}]}'`,
].join('\n');

describe('parseMaaSUsageExample', () => {
  it('parses the controlled request values from a portal usage example', () => {
    assert(parseMaaSUsageExample(validUsageExample)).toEqual({
      endpoint: 'https://maas.example.com/model/v1/chat/completions',
      apiKey: 'secret-key',
      requestBody: {
        model: 'chat-model',
        messages: [{ role: 'user', content: 'Hello' }],
      },
    });
  });

  it('parses the quoted endpoint and API-key placeholder from a model endpoint example', () => {
    const modelEndpointExample = validUsageExample
      .replace('secret-key', '<your-api-key>')
      .replace(
        'https://maas.example.com/model/v1/chat/completions',
        "'https://maas.example.com/model/v1/chat/completions'",
      );

    assert(parseMaaSUsageExample(modelEndpointExample)).toMatchObject({
      endpoint: 'https://maas.example.com/model/v1/chat/completions',
      apiKey: '<your-api-key>',
    });
  });

  it('rejects additional shell commands', () => {
    assert(() => parseMaaSUsageExample(`${validUsageExample}\nrm -rf /tmp/example`)).toThrow(
      'unexpected command structure',
    );
  });

  it('rejects unsupported endpoint schemes', () => {
    assert(() => parseMaaSUsageExample(validUsageExample.replace('https://', 'file://'))).toThrow(
      'unsupported endpoint URL',
    );
  });

  it('rejects an unexpected authorization header', () => {
    assert(() =>
      parseMaaSUsageExample(validUsageExample.replace('$API_KEY', 'different-value')),
    ).toThrow('unexpected authorization header');
  });

  it('rejects unsupported request bodies', () => {
    assert(() =>
      parseMaaSUsageExample(
        validUsageExample.replace(
          '{"model":"chat-model","messages":[{"role":"user","content":"Hello"}]}',
          '{"model":"chat-model"}',
        ),
      ),
    ).toThrow('unsupported request body');
  });

  it('accepts --globoff in the curl command line', () => {
    const globoffExample = validUsageExample.replace(
      'curl -X POST https://maas.example.com/model/v1/chat/completions',
      "curl -X POST --globoff 'https://maas.example.com/model/v1/chat/completions'",
    );

    assert(parseMaaSUsageExample(globoffExample)).toMatchObject({
      endpoint: 'https://maas.example.com/model/v1/chat/completions',
      apiKey: 'secret-key',
    });
  });

  it('parses builder output end-to-end (producer-to-parser compatibility)', () => {
    const example = buildApiKeyUsageExample(
      'https://maas.example.com/model',
      'chat-model',
      'secret-key',
    );

    assert(parseMaaSUsageExample(example)).toEqual({
      endpoint: 'https://maas.example.com/model/v1/chat/completions',
      apiKey: 'secret-key',
      requestBody: {
        model: 'chat-model',
        messages: [{ role: 'user', content: 'Hello' }],
      },
    });
  });

  it("decodes the builder's POSIX single-quote escaping in the endpoint", () => {
    const example = buildApiKeyUsageExample(
      "https://gateway.example.com/it's",
      'chat-model',
      'secret-key',
    );

    assert(parseMaaSUsageExample(example)).toMatchObject({
      endpoint: "https://gateway.example.com/it's/v1/chat/completions",
    });
  });
});

describe('verifyCreatedMaaSApiKeyRevoked', () => {
  const originalCy = globalThis.cy;
  const originalExpect = globalThis.expect;
  const request =
    jest.fn<(options: Partial<Cypress.RequestOptions>) => Promise<{ status: number }>>();
  let now = 0;

  beforeEach(() => {
    now = 0;
    request.mockReset();
    jest.spyOn(Date, 'now').mockImplementation(() => now);
    const aliases: Record<string, unknown> = {
      '@storedApiKey': 'test-key',
      '@createdEndpoint': 'https://maas.example.com/model/v1/chat/completions',
      '@createdRequestBody': {
        model: 'chat-model',
        messages: [{ role: 'user', content: 'Hello' }],
      },
    };
    Object.assign(globalThis, {
      cy: {
        get: (alias: string) => Promise.resolve(aliases[alias]),
        request,
        then: <T>(callback: () => T) => Promise.resolve().then(callback),
        wait: (delayMs: number) => {
          now += delayMs;
          return Promise.resolve();
        },
        wrap: (value: unknown) => Promise.resolve(value),
      },
      expect: (status: number) => ({
        to: { equal: (expected: number) => assert(status).toBe(expected) },
      }),
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
    Object.assign(globalThis, { cy: originalCy, expect: originalExpect });
  });

  // eslint-disable-next-line cypress/no-async-tests -- Jest awaits stubbed Cypress commands.
  it('should poll past a slow completion admitted just before the authorization cache expires', async () => {
    request
      .mockImplementationOnce(() => {
        now += 54_000;
        return Promise.resolve({ status: 200 });
      })
      .mockImplementationOnce(({ timeout }) => {
        const completionTimeMs = 90_000;
        now += completionTimeMs;
        return timeout && timeout >= completionTimeMs
          ? Promise.resolve({ status: 200 })
          : Promise.reject(new Error('The slow completion timed out'));
      })
      .mockResolvedValueOnce({ status: 403 });

    await assert(verifyCreatedMaaSApiKeyRevoked(90_000)).resolves.toBeUndefined();

    assert(request.mock.calls.map(([options]) => options.timeout)).toEqual([
      165_000, 106_000, 11_000,
    ]);
  });

  // eslint-disable-next-line cypress/no-async-tests -- Jest awaits stubbed Cypress commands.
  it('should retain the regular revocation deadline for the simulator', async () => {
    request.mockResolvedValueOnce({ status: 403 });

    await assert(verifyCreatedMaaSApiKeyRevoked()).resolves.toBeUndefined();

    assert(request).toHaveBeenCalledWith(assert.objectContaining({ timeout: 75_000 }));
  });
});
