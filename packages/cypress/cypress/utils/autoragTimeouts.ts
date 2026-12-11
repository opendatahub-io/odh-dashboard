const readPositiveTimeout = (name: string, defaultValue: number): number => {
  const configuredValue = Cypress.env(name);
  if (
    configuredValue === undefined ||
    configuredValue === null ||
    (typeof configuredValue === 'string' && !configuredValue.trim())
  ) {
    return defaultValue;
  }

  if (typeof configuredValue !== 'string' && typeof configuredValue !== 'number') {
    throw new Error(`${name} must be a string or number of milliseconds.`);
  }

  const timeout = Number(configuredValue);
  if (!Number.isFinite(timeout) || timeout <= 0) {
    throw new Error(`${name} must be a finite, positive number of milliseconds.`);
  }

  return timeout;
};

export const AUTORAG_COMPLETION_TIMEOUT_MS = readPositiveTimeout(
  'AUTORAG_COMPLETION_TIMEOUT_MS',
  60 * 60 * 1000,
);

export const AUTORAG_CANCELLATION_TIMEOUT_MS = readPositiveTimeout(
  'AUTORAG_CANCELLATION_TIMEOUT_MS',
  2 * 60 * 1000,
);
