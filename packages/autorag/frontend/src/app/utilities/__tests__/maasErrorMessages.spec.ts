import {
  getMaaSConnectionsErrorMessage,
  getMaaSModelsErrorDetails,
  getMaaSModelsErrorMessage,
  getMaaSSubscriptionsErrorMessage,
} from '~/app/utilities/maasErrorMessages';

describe('getMaaSModelsErrorDetails', () => {
  it.each([
    ['401', 'MaaS authorization failed'],
    ['403', 'MaaS access denied'],
    ['404', 'MaaS access unavailable'],
    ['400', 'MaaS access configuration rejected'],
    ['503', 'MaaS service unavailable'],
  ])('should provide a distinct title for status code %s', (statusCode, title) => {
    expect(getMaaSModelsErrorDetails(new Error(`status code ${statusCode}`)).title).toBe(title);
  });

  it('should distinguish an unexpected response from a generic model failure', () => {
    expect(getMaaSModelsErrorDetails(new Error('Invalid response format'))).toEqual({
      title: 'Unexpected MaaS response',
      message: 'MaaS returned an unexpected response. Try again later.',
    });
    expect(getMaaSModelsErrorDetails(new Error('unexpected failure')).title).toBe(
      'Unable to load MaaS models',
    );
  });
});

describe('getMaaSModelsErrorMessage', () => {
  it('should explain denied access for subscription or connection sources', () => {
    expect(getMaaSModelsErrorMessage(new Error('status code 403'))).toBe(
      'MaaS access was denied. If you’re using a subscription, make sure it’s active and available to you. If you’re using a connection, verify that its API key is valid and not expired, then try again.',
    );
  });

  it('should explain unavailable MaaS service', () => {
    expect(getMaaSModelsErrorMessage(new Error('status code 503'))).toBe(
      'The MaaS service is temporarily unavailable. Try again later or choose another access option.',
    );
  });

  it('should use a safe fallback for unknown errors', () => {
    expect(getMaaSModelsErrorMessage(new Error('unexpected failure'))).toBe(
      'MaaS models could not be loaded. Choose another access option or try again.',
    );
  });
});

describe('getMaaSSubscriptionsErrorMessage', () => {
  it('should explain subscription authorization failures', () => {
    expect(getMaaSSubscriptionsErrorMessage(new Error('status code 403'))).toBe(
      'You’re not authorized to view MaaS subscriptions. Choose a MaaS connection or contact an administrator.',
    );
  });

  it('should recommend a MaaS connection when subscriptions are unavailable', () => {
    expect(getMaaSSubscriptionsErrorMessage(new Error('status code 503'))).toBe(
      'The MaaS service is temporarily unavailable. Try again later or choose a MaaS connection.',
    );
  });
});

describe('getMaaSConnectionsErrorMessage', () => {
  it('should explain project connection-list authorization failures', () => {
    expect(getMaaSConnectionsErrorMessage(new Error('status code 403'))).toBe(
      'You’re not authorized to list MaaS connections in this project. Contact an administrator.',
    );
  });

  it('should use a generic actionable fallback', () => {
    expect(getMaaSConnectionsErrorMessage(new Error('unexpected failure'))).toBe(
      'MaaS connections could not be loaded. Try again.',
    );
  });
});
