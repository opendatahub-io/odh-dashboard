export type MaaSCompletionRequestBody = {
  model: string;
  messages: Array<{ role: string; content: string }>;
};

// Covers Authorino's 60-second metadata cache TTL and leaves time for polling.
const REVOCATION_TIMEOUT_MS = 75_000;

export const requestMaaSCompletion = (
  endpoint: string,
  apiKey: string,
  requestBody: MaaSCompletionRequestBody,
  timeout?: number,
): Cypress.Chainable<Cypress.Response<unknown>> =>
  cy.request({
    method: 'POST',
    url: endpoint,
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: requestBody,
    failOnStatusCode: false,
    retryOnNetworkFailure: false,
    ...(timeout === undefined ? {} : { timeout }),
    log: false,
  });

type ParsedMaaSUsageExample = {
  endpoint: string;
  apiKey: string;
  requestBody: MaaSCompletionRequestBody;
};

const decodeDoubleQuotedShellValue = (value: string): string => {
  let decoded = '';
  for (let index = 0; index < value.length; index++) {
    const character = value[index];
    if (character !== '\\') {
      decoded += character;
      continue;
    }

    const escapedCharacter = value[index + 1];
    if (!escapedCharacter || !['\\', '"', '$', '`'].includes(escapedCharacter)) {
      throw new Error('The copied MaaS usage example contains an invalid API key escape');
    }
    decoded += escapedCharacter;
    index++;
  }
  return decoded;
};

/** Decodes single-quote shell escaping emitted by the usage-example builder. */
const decodeSingleQuotedShellValue = (value: string): string =>
  value.replaceAll(`'\\''`, `'`).replaceAll(`'"'"'`, `'`);

/** Strictly parses the Portal-generated curl example without evaluating shell content. */
export const parseMaaSUsageExample = (usageExample: string): ParsedMaaSUsageExample => {
  const lines = usageExample
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  if (lines.length !== 5) {
    throw new Error('The copied MaaS usage example has an unexpected command structure');
  }

  const [exportLine, curlLine, contentTypeLine, authorizationLine, dataLine] = lines;
  const apiKeyMatch = /^export API_KEY="((?:\\.|[^"\\])*)"$/.exec(exportLine);
  // The builder emits `curl -X POST --globoff '...'`; keep accepting older examples
  // (quoted or unquoted URL, with or without --globoff).
  const quotedEndpointMatch = /^curl -X POST (?:(?:--globoff) )?'(.*)' \\$/.exec(curlLine);
  const unquotedEndpointMatch = /^curl -X POST (?:(?:--globoff) )?([^'\s]+) \\$/.exec(curlLine);

  if (!apiKeyMatch || (!unquotedEndpointMatch && !quotedEndpointMatch)) {
    throw new Error('Could not parse the API key or endpoint from the MaaS usage example');
  }
  if (contentTypeLine !== '-H "Content-Type: application/json" \\') {
    throw new Error('The copied MaaS usage example has an unexpected content type header');
  }
  if (authorizationLine !== '-H "Authorization: Bearer $API_KEY" \\') {
    throw new Error('The copied MaaS usage example has an unexpected authorization header');
  }

  const requestBodyMatch = /^-d '(.*)'$/.exec(dataLine);
  if (!requestBodyMatch) {
    throw new Error('Could not parse the request body from the MaaS usage example');
  }

  let endpoint: URL;
  try {
    const endpointValue = unquotedEndpointMatch?.[1] ?? quotedEndpointMatch?.[1];
    if (!endpointValue) {
      throw new Error('Missing endpoint URL');
    }
    endpoint = new URL(decodeSingleQuotedShellValue(endpointValue));
  } catch {
    throw new Error('The copied MaaS usage example contains an invalid endpoint URL');
  }
  if (!['http:', 'https:'].includes(endpoint.protocol) || endpoint.username || endpoint.password) {
    throw new Error('The copied MaaS usage example contains an unsupported endpoint URL');
  }

  let requestBody: MaaSCompletionRequestBody;
  try {
    const shellDecodedBody = decodeSingleQuotedShellValue(requestBodyMatch[1]);
    requestBody = JSON.parse(shellDecodedBody) as MaaSCompletionRequestBody;
  } catch {
    throw new Error('The copied MaaS usage example contains an invalid JSON request body');
  }
  if (
    typeof requestBody.model !== 'string' ||
    !requestBody.model ||
    !Array.isArray(requestBody.messages) ||
    !requestBody.messages.length ||
    requestBody.messages.some(
      (message) => typeof message.role !== 'string' || typeof message.content !== 'string',
    )
  ) {
    throw new Error('The copied MaaS usage example contains an unsupported request body');
  }

  return {
    endpoint: endpoint.toString(),
    apiKey: decodeDoubleQuotedShellValue(apiKeyMatch[1]),
    requestBody,
  };
};

/** Sends the Portal-provided usage example without executing its shell command. */
export const executeMaaSUsageExample = (
  usageExample: string,
  endpointOverride?: string,
  requestBodyOverride?: MaaSCompletionRequestBody,
): Cypress.Chainable<{ status: number; body: string }> => {
  const { endpoint, apiKey, requestBody } = parseMaaSUsageExample(usageExample);
  return cy
    .request({
      method: 'POST',
      url: endpointOverride ?? endpoint,
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: requestBodyOverride ?? requestBody,
      failOnStatusCode: false,
      retryOnNetworkFailure: false,
      log: false,
    })
    .then((response) =>
      cy.wrap(
        {
          status: response.status,
          body: typeof response.body === 'string' ? response.body : JSON.stringify(response.body),
        },
        { log: false },
      ),
    );
};

/** Waits beyond Authorino's default 60-second metadata cache TTL for key revocation. */
export const verifyMaaSApiKeyRevoked = (
  endpoint: string,
  apiKey: string,
  requestBody: MaaSCompletionRequestBody,
  timeoutMs = REVOCATION_TIMEOUT_MS,
): Cypress.Chainable<void> => {
  const retryIntervalMs = 5000;

  const poll = (deadline: number): Cypress.Chainable<void> => {
    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) {
      throw new Error(`Revoked MaaS API key did not return HTTP 403 within ${timeoutMs} ms`);
    }

    return requestMaaSCompletion(endpoint, apiKey, requestBody, remainingMs).then((response) => {
      const waitMs = Math.min(retryIntervalMs, deadline - Date.now());
      if (response.status === 200 && waitMs > 0) {
        // eslint-disable-next-line cypress/no-unnecessary-waiting -- bounded polling for Authorino cache expiry
        return cy.wait(waitMs, { log: false }).then(() => poll(deadline));
      }

      expect(response.status, 'revoked MaaS API key response status').to.equal(403);
      return cy.wrap(undefined as void, { log: false });
    });
  };

  // Start the deadline when Cypress executes this step, after earlier commands finish.
  return cy.then(() => poll(Date.now() + timeoutMs));
};

/** Allows a completion admitted just before cache expiry to finish before checking revocation. */
export const verifyCreatedMaaSApiKeyRevoked = (completionTimeoutMs = 0): Cypress.Chainable<void> =>
  cy
    .get<string>('@storedApiKey', { log: false })
    .then((apiKey) =>
      cy
        .get<string>('@createdEndpoint')
        .then((endpoint) =>
          cy
            .get<MaaSCompletionRequestBody>('@createdRequestBody')
            .then((requestBody) =>
              verifyMaaSApiKeyRevoked(
                endpoint,
                apiKey,
                requestBody,
                REVOCATION_TIMEOUT_MS + completionTimeoutMs,
              ),
            ),
        ),
    );
