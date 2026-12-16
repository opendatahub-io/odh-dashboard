import * as constants from '../constants';
import { getServiceUpstream } from '../proxy';
import { getPodLocalServiceAddress } from '../podLocalService';

const coreBffTarget = {
  service: { name: 'odh-dashboard', namespace: 'opendatahub', port: 8943 },
  local: { host: 'localhost', port: 9112 },
};

describe('getPodLocalServiceAddress', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('should use loopback on the Service port and check the certificate against the Service name', () => {
    expect(getPodLocalServiceAddress({ ...coreBffTarget, tls: true })).toEqual({
      upstream: 'https://127.0.0.1:8943',
      connect: { servername: 'odh-dashboard.opendatahub.svc.cluster.local' },
    });
  });

  it('should use TLS when the target does not say otherwise', () => {
    expect(getPodLocalServiceAddress(coreBffTarget)).toEqual({
      upstream: 'https://127.0.0.1:8943',
      connect: { servername: 'odh-dashboard.opendatahub.svc.cluster.local' },
    });
  });

  it('should only ever set the certificate name, never options that turn checks off', () => {
    const { connect } = getPodLocalServiceAddress({ ...coreBffTarget, tls: true });

    expect(Object.keys(connect ?? {})).toEqual(['servername']);
  });

  it('should use plain http on loopback without a certificate name when TLS is off', () => {
    expect(getPodLocalServiceAddress({ ...coreBffTarget, tls: false })).toEqual({
      upstream: 'http://127.0.0.1:8943',
    });
  });

  it('should use the local service target in local development', () => {
    jest.replaceProperty(constants, 'DEV_MODE', true);
    const target = { ...coreBffTarget, tls: false };

    expect(getPodLocalServiceAddress(target)).toEqual({ upstream: 'http://localhost:9112' });
    expect(getPodLocalServiceAddress(target).upstream).toBe(getServiceUpstream(target));
  });

  it('should fall back to localhost and the Service port in local development', () => {
    jest.replaceProperty(constants, 'DEV_MODE', true);

    expect(getPodLocalServiceAddress({ service: coreBffTarget.service, tls: true })).toEqual({
      upstream: 'https://localhost:8943',
    });
  });
});
