import type { SecretKind } from '@odh-dashboard/k8s-core';
import { getTokenAuthenticationFromDeployment } from '../utils';
import type { Deployment } from '../../../../extension-points';

const buildDeployment = ({
  annotations,
  resourceVersion,
  authTokenSecrets,
}: {
  annotations?: Record<string, string>;
  resourceVersion?: string;
  authTokenSecrets?: SecretKind[];
} = {}) =>
  ({
    modelServingPlatformId: 'llmd-serving',
    model: {
      apiVersion: 'llmd.ai/v1alpha1',
      kind: 'LLMInferenceService',
      metadata: {
        name: 'test-model',
        namespace: 'test-ns',
        ...(annotations ? { annotations } : {}),
        ...(resourceVersion ? { resourceVersion } : {}),
      },
    },
    authTokenSecrets,
  } as unknown as Deployment & { authTokenSecrets: SecretKind[] | undefined });

/** With a uid the secret is a saved one: it has the resource version the API server sets */
const mockSecret = (name: string, displayName?: string, uid?: string) =>
  ({
    apiVersion: 'v1',
    kind: 'Secret',
    metadata: {
      name,
      namespace: 'test-ns',
      ...(uid ? { uid, resourceVersion: '1' } : {}),
      ...(displayName !== undefined
        ? { annotations: { 'openshift.io/display-name': displayName } }
        : {}),
    },
  } as SecretKind);

const AUTH_DISABLED = { 'security.opendatahub.io/enable-auth': 'false' };

describe('getTokenAuthenticationFromDeployment', () => {
  it('should return an empty list when auth is explicitly disabled, even if not persisted', () => {
    const deployment = buildDeployment({ annotations: AUTH_DISABLED });
    expect(getTokenAuthenticationFromDeployment(deployment)).toStrictEqual([]);
  });

  it('should return an empty list when auth is explicitly disabled, even with token secrets', () => {
    const deployment = buildDeployment({
      annotations: AUTH_DISABLED,
      authTokenSecrets: [mockSecret('token-test-model-sa', 'token')],
    });
    expect(getTokenAuthenticationFromDeployment(deployment)).toStrictEqual([]);
  });

  it('should use the platform auth check over the annotation', () => {
    const deployment = buildDeployment({
      authTokenSecrets: [mockSecret('token-secret', 'My Token', 'uid-1')],
    });
    expect(getTokenAuthenticationFromDeployment(deployment, () => false)).toStrictEqual([]);
  });

  it.each([
    ['an unpersisted', 'unset', undefined, undefined],
    ['an unpersisted', 'no', undefined, []],
    ['a persisted', 'unset', '123', undefined],
    ['a persisted', 'no', '123', []],
  ])(
    'should return undefined for %s deployment with auth on and %s token secrets so the field default applies',
    (_deployment, _secrets, resourceVersion, authTokenSecrets) => {
      const deployment = buildDeployment({ resourceVersion, authTokenSecrets });
      expect(getTokenAuthenticationFromDeployment(deployment)).toBeUndefined();
    },
  );

  it('should map a saved secret to a token that keeps its resource name', () => {
    const deployment = buildDeployment({
      resourceVersion: '123',
      authTokenSecrets: [mockSecret('token-secret', 'My Token', 'uid-1')],
    });
    expect(getTokenAuthenticationFromDeployment(deployment)).toStrictEqual([
      { uuid: '0', k8sName: 'token-secret', displayName: 'My Token', error: '' },
    ]);
  });

  it('should name a saved secret without a display name after its resource name', () => {
    const deployment = buildDeployment({
      resourceVersion: '123',
      authTokenSecrets: [mockSecret('token-secret', undefined, 'uid-1')],
    });
    expect(getTokenAuthenticationFromDeployment(deployment)).toStrictEqual([
      { uuid: '0', k8sName: 'token-secret', displayName: 'token-secret', error: '' },
    ]);
  });

  it('should map a secret that is not saved to a token without a resource name to keep', () => {
    const deployment = buildDeployment({
      authTokenSecrets: [
        mockSecret('renamed-test-model-sa', 'renamed'),
        mockSecret('added-test-model-sa', 'added'),
      ],
    });
    expect(getTokenAuthenticationFromDeployment(deployment)).toStrictEqual([
      {
        uuid: '0',
        displayName: 'renamed',
        error: '',
      },
      {
        uuid: '1',
        displayName: 'added',
        error: '',
      },
    ]);
  });

  it('should keep a secret with an empty display name empty and mark it required', () => {
    const deployment = buildDeployment({
      authTokenSecrets: [mockSecret('-test-model-sa', '')],
    });
    expect(getTokenAuthenticationFromDeployment(deployment)).toStrictEqual([
      { uuid: '0', displayName: '', error: 'Required' },
    ]);
  });

  it('should give tokens whose secrets have the same resource name different uuids', () => {
    const deployment = buildDeployment({
      authTokenSecrets: [
        mockSecret('my-token-test-model-sa', 'my-token'),
        mockSecret('my-token-test-model-sa', 'my token'),
        mockSecret('my-token-test-model-sa', 'my_token'),
      ],
    });
    expect(getTokenAuthenticationFromDeployment(deployment)).toStrictEqual([
      { uuid: '0', displayName: 'my-token', error: '' },
      { uuid: '1', displayName: 'my token', error: '' },
      { uuid: '2', displayName: 'my_token', error: '' },
    ]);
  });

  it('should give tokens that share a saved secret different uuids', () => {
    const deployment = buildDeployment({
      resourceVersion: '123',
      authTokenSecrets: [
        mockSecret('kept-secret', 'Kept', 'uid-1'),
        mockSecret('kept-secret', 'kept secret', 'uid-1'),
      ],
    });
    expect(getTokenAuthenticationFromDeployment(deployment)).toStrictEqual([
      { uuid: '0', k8sName: 'kept-secret', displayName: 'Kept', error: '' },
      { uuid: '1', k8sName: 'kept-secret', displayName: 'kept secret', error: '' },
    ]);
  });

  it('should map saved and not saved secrets of a persisted deployment in order', () => {
    const deployment = buildDeployment({
      resourceVersion: '123',
      authTokenSecrets: [
        mockSecret('kept-secret', 'Kept', 'uid-1'),
        mockSecret('added-test-model-sa', 'added'),
      ],
    });
    expect(getTokenAuthenticationFromDeployment(deployment)).toStrictEqual([
      { uuid: '0', k8sName: 'kept-secret', displayName: 'Kept', error: '' },
      {
        uuid: '1',
        displayName: 'added',
        error: '',
      },
    ]);
  });
});
