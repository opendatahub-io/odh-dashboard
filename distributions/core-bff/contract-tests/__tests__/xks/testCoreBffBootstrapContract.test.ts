/**
 * @jest-environment node
 *
 * xKS bootstrap: an authorized non-admin must get in with the agreed minimal
 * permissions, and configuration bootstrap must not write.
 * See distributions/core-bff/docs/bootstrap-contract.md.
 */
import {
  apiClient,
  apiSchema,
  restrictedClient,
  unauthenticatedClient,
  expectSuccess,
  expectError,
} from '../helpers';

describe('Core BFF bootstrap - XKS Platform', () => {
  it('admits an authorized non-admin without Auth-resource permissions', async () => {
    const { response } = expectSuccess(await restrictedClient.get('/api/status'));
    const { kube } = response.data as { kube: Record<string, unknown> };

    expect(kube.isAllowed).toBe(true);
    expect(kube.isAdmin).toBe(false);
    expect(kube.userName).toEqual(expect.any(String));
    expect(kube.userName).not.toBe('');
  });

  it('serves the configuration bootstrap to a non-admin', async () => {
    // The privileged read exists so a non-admin sees the real configuration
    // without being granted read access to the CR.
    const { response } = expectSuccess(await restrictedClient.get('/api/config'));
    expect(response.data).toHaveProperty('spec.dashboardConfig');
  });

  it('serves the component bootstrap to a non-admin even with no OdhApplications', async () => {
    const { response } = expectSuccess(await restrictedClient.get('/api/components'));
    expect(response.data).toEqual([]);
  });

  it('serves the disabled Segment key to a non-admin without caching it', async () => {
    const result = await restrictedClient.get('/api/segment-key');
    expect(result).toMatchContract(apiSchema, {
      ref: '#/components/responses/SegmentKeyResponse/content/application~1json/schema',
      status: 200,
    });
    const { response } = expectSuccess(result);
    expect(response.headers['cache-control'].split(/,\s*/)).toContain('no-store');
    expect(response.data).toEqual({ enabled: false });
  });

  it('serves the Segment key without caching it and honors a telemetry-only opt-out', async () => {
    const status = expectSuccess(await restrictedClient.get('/api/status'));
    const { kube } = status.response.data as { kube: { namespace: string } };
    const configMapsPath = `/api/k8s/api/v1/namespaces/${kube.namespace}/configmaps`;
    const configMapName = 'odh-segment-key-config';
    expectSuccess(
      await apiClient.post(configMapsPath, {
        apiVersion: 'v1',
        kind: 'ConfigMap',
        metadata: { name: configMapName },
        data: { segmentKeyEnabled: 'true' },
      }),
    );

    try {
      const result = expectSuccess(await restrictedClient.get('/api/segment-key'));
      expect(result).toMatchContract(apiSchema, {
        ref: '#/components/responses/SegmentKeyResponse/content/application~1json/schema',
        status: 200,
      });
      expect(result.response.headers['cache-control'].split(/,\s*/)).toContain('no-store');
      expect(result.response.data).toEqual({
        enabled: true,
        segmentKey: 'example-browser-write-key',
      });

      const update = expectSuccess(
        await apiClient.put('/api/cluster-settings', { userTrackingEnabled: false }),
      );
      expect(update).toMatchContract(apiSchema, {
        ref: '#/components/schemas/MutationResponse',
        status: 200,
      });
      expect(update.response.data).toMatchObject({ success: true });
      const disabled = expectSuccess(await restrictedClient.get('/api/segment-key'));
      expect(disabled.response.data).toEqual({ enabled: false });
    } finally {
      expectSuccess(await apiClient.delete(`${configMapsPath}/${configMapName}`));
    }
  });

  it('requires authentication to read the Segment key', async () => {
    const error = expectError(await unauthenticatedClient.get('/api/segment-key'), 401);
    expect(error).toMatchContract(apiSchema, {
      ref: '#/components/responses/Unauthorized/content/application~1json/schema',
      status: 401,
    });
  });

  it('does not expose OpenShift-only bootstrap surfaces', async () => {
    // allowedUsers is gated by requirePlatform, so it is absent rather than
    // failing an xKS bootstrap that happens to poll it.
    expectError(await apiClient.get('/api/status/default/allowedUsers'), 404);
    expectError(await apiClient.get('/api/operator-subscription-status'), 404);
  });
});
