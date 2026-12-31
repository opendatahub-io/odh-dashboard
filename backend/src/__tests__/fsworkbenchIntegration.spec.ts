import fsWorkbenchIntegrationRoute from '../routes/api/featurestores/fsworkbenchIntegration';
import { getDirectCallOptions, getAccessToken } from '../utils/directCallUtils';
import {
  listFeastNamespaces,
  listAllFeastFeatureStoreCRDs,
  makeAuthenticatedHttpRequest,
  handleError,
  fetchPermissionLevel,
  type FeatureStoreCRD,
} from '../routes/api/featurestores/featureStoreUtils';

jest.mock('../utils/directCallUtils');
jest.mock('../utils/route-security', () => ({
  secureRoute: jest.fn(() => (handler: any) => handler),
}));
jest.mock('../routes/api/featurestores/featureStoreUtils', () => ({
  ...jest.requireActual('../routes/api/featurestores/featureStoreUtils'),
  listFeastNamespaces: jest.fn(),
  listAllFeastFeatureStoreCRDs: jest.fn(),
  makeAuthenticatedHttpRequest: jest.fn(),
  handleError: jest.fn(),
  fetchPermissionLevel: jest.fn(),
}));

const mockGetDirectCallOptions = jest.mocked(getDirectCallOptions);
const mockGetAccessToken = jest.mocked(getAccessToken);
const mockListFeastNamespaces = jest.mocked(listFeastNamespaces);
const mockListAllFeastFeatureStoreCRDs = jest.mocked(listAllFeastFeatureStoreCRDs);
const mockMakeAuthenticatedHttpRequest = jest.mocked(makeAuthenticatedHttpRequest);
const mockHandleError = jest.mocked(handleError);
const mockFetchPermissionLevel = jest.mocked(fetchPermissionLevel);

const TOKEN = 'test-token';
const NAMESPACE = 'test-namespace';
const CRD_NAME = 'banking';

const createMockFastify = () =>
  ({
    log: { error: jest.fn(), warn: jest.fn(), debug: jest.fn(), info: jest.fn() },
    kube: { customObjectsApi: {} },
    get: jest.fn(),
  } as any);

const createMockReply = () => {
  const reply: any = { send: jest.fn(), code: jest.fn(), type: jest.fn() };
  reply.code.mockReturnValue(reply);
  reply.type.mockReturnValue(reply);
  return reply;
};

const createCondition = (type: string, status = 'True') => ({
  type,
  status,
  lastTransitionTime: '2026-01-01T00:00:00Z',
});

const createMockCRD = (overrides: Partial<FeatureStoreCRD> = {}): FeatureStoreCRD => ({
  apiVersion: 'feast.dev/v1',
  kind: 'FeatureStore',
  status: { conditions: [createCondition('Registry')] },
  ...overrides,
  metadata: {
    name: CRD_NAME,
    namespace: NAMESPACE,
    labels: { 'feature-store-ui': 'enabled' },
    ...overrides.metadata,
  },
});

const createMockConsumer = (
  name: string,
  feastProject: string,
  feastRef: { name: string; namespace?: string },
  namespace = NAMESPACE,
): FeatureStoreCRD => ({
  apiVersion: 'feast.dev/v1',
  kind: 'FeatureStore',
  metadata: { name, namespace },
  spec: { feastProject, services: { registry: { remote: { feastRef } } } },
  status: {
    phase: 'Ready',
    clientConfigMap: `feast-${name}-client`,
    conditions: [createCondition('Client'), createCondition('FeatureStore')],
  },
});

const projectsUrl = (name: string, namespace: string, protocol = 'https', port = '443') =>
  `${protocol}://feast-${name}-registry-rest.${namespace}.svc.cluster.local:${port}/api/v1/projects`;

describe('fsworkbenchIntegration routes', () => {
  let mockFastify: ReturnType<typeof createMockFastify>;
  let mockReply: ReturnType<typeof createMockReply>;
  let workbenchHandler: (req: any, reply: any) => Promise<void>;

  beforeEach(async () => {
    jest.clearAllMocks();
    mockFastify = createMockFastify();
    mockReply = createMockReply();
    mockGetDirectCallOptions.mockResolvedValue({
      headers: { Authorization: `Bearer ${TOKEN}` },
    } as any);
    mockGetAccessToken.mockReturnValue(TOKEN);
    mockHandleError.mockReturnValue('error occurred');

    await fsWorkbenchIntegrationRoute(mockFastify);
    workbenchHandler = (mockFastify.get as jest.Mock).mock.calls[0][1];
  });

  describe('Route registration', () => {
    it('should register GET /workbench-integration', () => {
      expect((mockFastify.get as jest.Mock).mock.calls[0][0]).toBe('/workbench-integration');
    });
  });

  describe('GET /workbench-integration', () => {
    it('should return 401 when no access token is present', async () => {
      mockGetAccessToken.mockReturnValue(null as any);

      await workbenchHandler({ params: {}, headers: {} }, mockReply);

      expect(mockReply.code).toHaveBeenCalledWith(401);
      expect(mockReply.send).toHaveBeenCalledWith({ error: 'User authentication required' });
    });

    it('should return empty namespaces array when no namespaces are found', async () => {
      mockListFeastNamespaces.mockResolvedValue([]);

      await workbenchHandler({ params: {}, headers: {} }, mockReply);

      expect(mockReply.send).toHaveBeenCalledWith({ namespaces: [] });
    });

    it('should filter out namespaces where no CRD registry is ready', async () => {
      mockListFeastNamespaces.mockResolvedValue([NAMESPACE]);
      mockListAllFeastFeatureStoreCRDs.mockResolvedValue([
        createMockCRD({ status: { conditions: [createCondition('Registry', 'False')] } }),
      ]);

      await workbenchHandler({ params: {}, headers: {} }, mockReply);

      expect(mockReply.send).toHaveBeenCalledWith({ namespaces: [] });
    });

    it('should filter out CRDs where access check is denied', async () => {
      mockListFeastNamespaces.mockResolvedValue([NAMESPACE]);
      mockListAllFeastFeatureStoreCRDs.mockResolvedValue([createMockCRD()]);
      mockMakeAuthenticatedHttpRequest.mockRejectedValue(new Error('forbidden'));

      await workbenchHandler({ params: {}, headers: {} }, mockReply);

      expect(mockFetchPermissionLevel).not.toHaveBeenCalled();
      expect(mockReply.send).toHaveBeenCalledWith({ namespaces: [] });
    });

    it('should return namespaces with configs for accessible feature stores', async () => {
      mockListFeastNamespaces.mockResolvedValue([NAMESPACE]);
      mockListAllFeastFeatureStoreCRDs.mockResolvedValue([createMockCRD()]);
      mockMakeAuthenticatedHttpRequest.mockResolvedValue({
        data: { projects: [{ name: CRD_NAME }] },
        statusCode: 200,
      });
      mockFetchPermissionLevel.mockResolvedValue(['Read', 'Write']);

      await workbenchHandler({ params: {}, headers: {} }, mockReply);

      expect(mockFetchPermissionLevel).toHaveBeenCalledWith(
        mockFastify,
        expect.objectContaining({
          metadata: expect.objectContaining({ name: CRD_NAME, namespace: NAMESPACE }),
        }),
        CRD_NAME,
        TOKEN,
      );
      expect(mockReply.send).toHaveBeenCalledWith({
        namespaces: [
          {
            namespace: NAMESPACE,
            clientConfigs: [
              {
                configName: CRD_NAME,
                projectName: CRD_NAME,
                hasAccessToFeatureStore: true,
                permissionLevel: ['Read', 'Write'],
              },
            ],
          },
        ],
      });
    });

    it('should return permissionLevel from fetchPermissionLevel for each accessible project', async () => {
      const crd1 = createMockCRD({ metadata: { name: 'store-a', namespace: NAMESPACE } });
      const crd2 = createMockCRD({ metadata: { name: 'store-b', namespace: NAMESPACE } });

      mockListFeastNamespaces.mockResolvedValue([NAMESPACE]);
      mockListAllFeastFeatureStoreCRDs.mockResolvedValue([crd1, crd2]);
      mockMakeAuthenticatedHttpRequest.mockResolvedValue({
        data: { projects: [{ name: 'store-a' }, { name: 'store-b' }] },
        statusCode: 200,
      });
      mockFetchPermissionLevel
        .mockResolvedValueOnce(['Read', 'Write', 'Describe'])
        .mockResolvedValueOnce(['Read']);

      await workbenchHandler({ params: {}, headers: {} }, mockReply);

      expect(mockFetchPermissionLevel).toHaveBeenCalledTimes(2);
      const response = mockReply.send.mock.calls[0][0];
      expect(response.namespaces[0].clientConfigs).toEqual([
        {
          configName: 'store-a',
          projectName: 'store-a',
          hasAccessToFeatureStore: true,
          permissionLevel: ['Read', 'Write', 'Describe'],
        },
        {
          configName: 'store-b',
          projectName: 'store-b',
          hasAccessToFeatureStore: true,
          permissionLevel: ['Read'],
        },
      ]);
    });

    it('should still succeed when one permission lookup fails', async () => {
      const crd1 = createMockCRD({ metadata: { name: 'store-a', namespace: NAMESPACE } });
      const crd2 = createMockCRD({ metadata: { name: 'store-b', namespace: NAMESPACE } });

      mockListFeastNamespaces.mockResolvedValue([NAMESPACE]);
      mockListAllFeastFeatureStoreCRDs.mockResolvedValue([crd1, crd2]);
      mockMakeAuthenticatedHttpRequest.mockResolvedValue({
        data: { projects: [{ name: 'store-a' }, { name: 'store-b' }] },
        statusCode: 200,
      });
      mockFetchPermissionLevel.mockResolvedValueOnce([]).mockResolvedValueOnce(['Read', 'Write']);

      await workbenchHandler({ params: {}, headers: {} }, mockReply);

      const response = mockReply.send.mock.calls[0][0];
      expect(response.namespaces[0].clientConfigs[0].permissionLevel).toEqual([]);
      expect(response.namespaces[0].clientConfigs[1].permissionLevel).toEqual(['Read', 'Write']);
    });

    describe('shared registry consumers', () => {
      const originalEnv = process.env;
      const RAG = createMockConsumer('life-insurance-rag', 'life_insurance_rag', {
        name: CRD_NAME,
      });

      beforeEach(() => {
        process.env = {
          ...originalEnv,
          NODE_ENV: 'test',
          DEV_MODE: 'false',
          KUBERNETES_SERVICE_HOST: 'kubernetes.default.svc',
        };
        delete process.env.FEAST_REGISTRY_SERVICE_HOST;
        delete process.env.FEAST_REGISTRY_SERVICE_PORT;
        mockListFeastNamespaces.mockResolvedValue([NAMESPACE]);
        mockFetchPermissionLevel.mockResolvedValue(['Read']);
      });

      afterEach(() => {
        process.env = originalEnv;
      });

      const mockRegistryProjects = (projectsByUrl: Record<string, string[]>) =>
        mockMakeAuthenticatedHttpRequest.mockImplementation(async (_fastify, url) => {
          if (!(url in projectsByUrl)) {
            throw new Error('getaddrinfo ENOTFOUND');
          }
          return {
            data: { projects: projectsByUrl[url].map((name) => ({ spec: { name } })) },
            statusCode: 200,
          } as any;
        });

      it('should return an unlabelled consumer next to its primary store', async () => {
        const primary = createMockCRD();
        mockListAllFeastFeatureStoreCRDs.mockResolvedValue([primary, RAG]);
        mockRegistryProjects({
          [projectsUrl(CRD_NAME, NAMESPACE)]: [CRD_NAME, 'life_insurance_rag'],
        });

        await workbenchHandler({ params: {}, headers: {} }, mockReply);

        expect(mockReply.send).toHaveBeenCalledWith({
          namespaces: [
            {
              namespace: NAMESPACE,
              clientConfigs: [
                {
                  configName: CRD_NAME,
                  projectName: CRD_NAME,
                  hasAccessToFeatureStore: true,
                  permissionLevel: ['Read'],
                },
                {
                  configName: 'life-insurance-rag',
                  projectName: 'life_insurance_rag',
                  hasAccessToFeatureStore: true,
                  permissionLevel: ['Read'],
                },
              ],
            },
          ],
        });
        expect(mockFetchPermissionLevel).toHaveBeenCalledWith(
          mockFastify,
          primary,
          'life_insurance_rag',
          TOKEN,
        );
      });

      it('should check access on a primary in another namespace with its own TLS setting', async () => {
        const primary = createMockCRD({
          metadata: { name: CRD_NAME, namespace: 'shared-ns' },
          spec: {
            services: { registry: { local: { server: { tls: { disable: true } } } } },
          },
        });
        const consumer = createMockConsumer('team-store', 'team_project', {
          name: CRD_NAME,
          namespace: 'shared-ns',
        });
        mockListFeastNamespaces.mockResolvedValue([NAMESPACE, 'shared-ns']);
        mockListAllFeastFeatureStoreCRDs.mockImplementation(async (_fastify, ns) =>
          ns === NAMESPACE ? [consumer] : [primary],
        );
        mockRegistryProjects({
          [projectsUrl(CRD_NAME, 'shared-ns', 'http', '80')]: ['team_project'],
        });

        await workbenchHandler({ params: {}, headers: {} }, mockReply);

        expect(mockReply.send).toHaveBeenCalledWith({
          namespaces: [
            {
              namespace: NAMESPACE,
              clientConfigs: [
                {
                  configName: 'team-store',
                  projectName: 'team_project',
                  hasAccessToFeatureStore: true,
                  permissionLevel: ['Read'],
                },
              ],
            },
          ],
        });
      });

      it('should hide a consumer when the shared registry does not list its project', async () => {
        mockListAllFeastFeatureStoreCRDs.mockResolvedValue([createMockCRD(), RAG]);
        mockRegistryProjects({ [projectsUrl(CRD_NAME, NAMESPACE)]: [CRD_NAME] });

        await workbenchHandler({ params: {}, headers: {} }, mockReply);

        const response = mockReply.send.mock.calls[0][0];
        expect(response.namespaces[0].clientConfigs).toEqual([
          expect.objectContaining({ configName: CRD_NAME }),
        ]);
      });

      it('should keep other stores when a primary has no reachable registry REST API', async () => {
        mockListAllFeastFeatureStoreCRDs.mockResolvedValue([
          createMockCRD({ metadata: { name: 'no-rest', namespace: NAMESPACE } }),
          createMockConsumer('orphan', 'orphan', { name: 'no-rest' }),
          createMockCRD(),
          RAG,
        ]);
        mockRegistryProjects({
          [projectsUrl(CRD_NAME, NAMESPACE)]: [CRD_NAME, 'life_insurance_rag'],
        });

        await workbenchHandler({ params: {}, headers: {} }, mockReply);

        const response = mockReply.send.mock.calls[0][0];
        expect(
          response.namespaces[0].clientConfigs.map((c: { configName: string }) => c.configName),
        ).toEqual([CRD_NAME, 'life-insurance-rag']);
      });

      it('should not send any request for a feastRef that matches no listed store', async () => {
        mockListAllFeastFeatureStoreCRDs.mockResolvedValue([
          createMockConsumer('attacker', 'attacker', {
            name: 'x.evil.example.com/#',
            namespace: 'evil',
          }),
        ]);

        await workbenchHandler({ params: {}, headers: {} }, mockReply);

        expect(mockMakeAuthenticatedHttpRequest).not.toHaveBeenCalled();
        expect(mockReply.send).toHaveBeenCalledWith({ namespaces: [] });
        expect(mockFastify.log.debug).toHaveBeenCalledWith(
          expect.stringContaining(`Skipping ${NAMESPACE}/attacker`),
        );
      });
    });

    it('should return 500 and call handleError on unexpected internal error', async () => {
      mockListFeastNamespaces.mockRejectedValue(new Error('cluster unreachable'));

      await workbenchHandler({ params: {}, headers: {} }, mockReply);

      expect(mockHandleError).toHaveBeenCalledWith(
        mockFastify,
        expect.any(Error),
        'workbench-integration',
      );
      expect(mockReply.code).toHaveBeenCalledWith(500);
      expect(mockReply.send).toHaveBeenCalledWith(
        expect.objectContaining({
          error: 'Failed to fetch workbench feature store configs',
          status_code: 500,
        }),
      );
    });
  });
});
