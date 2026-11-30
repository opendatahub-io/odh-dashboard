import { McpPrerequisiteState } from '~/odh/types/mcpDeploymentTypes';
import {
  getDefaultConfigMaps,
  getPrerequisiteDescription,
  getPrerequisiteNames,
  getPrerequisiteRows,
  getPrerequisiteState,
  isOpenShiftMcpServerImage,
  McpPrerequisiteResourceType,
} from '~/odh/utils/mcpDeployPrerequisites';

describe('getPrerequisiteRows', () => {
  it('should return no rows when there are no prerequisites', () => {
    expect(getPrerequisiteRows(undefined)).toEqual([]);
    expect(getPrerequisiteRows({})).toEqual([]);
  });

  it('should list the OpenShift MCP server prerequisites', () => {
    expect(
      getPrerequisiteRows({
        serviceAccount: {
          required: true,
          suggestedName: 'mcp-viewer',
          hint: "Needs 'view' ClusterRole for read-only cluster access",
        },
        configMaps: [
          {
            name: 'openshift-mcp-server-config',
            description: 'Optional configuration for MCP server settings',
            keys: [{ key: 'config.toml', description: 'Server config', required: false }],
            mountAsFile: true,
            mountPath: '/etc/mcp-config',
          },
        ],
      }),
    ).toEqual([
      {
        key: 'service-account',
        kind: 'Service account',
        name: 'mcp-viewer',
        description: "Needs 'view' ClusterRole for read-only cluster access",
        required: true,
        resourceType: McpPrerequisiteResourceType.SERVICE_ACCOUNT,
      },
      {
        key: 'configmap-openshift-mcp-server-config',
        kind: 'ConfigMap',
        name: 'openshift-mcp-server-config',
        description: 'Optional configuration for MCP server settings',
        required: false,
        resourceType: McpPrerequisiteResourceType.CONFIG_MAP,
      },
    ]);
  });

  it('should mark a service account optional unless it is required', () => {
    expect(getPrerequisiteRows({ serviceAccount: {} })).toEqual([
      {
        key: 'service-account',
        kind: 'Service account',
        name: undefined,
        description: undefined,
        required: false,
      },
    ]);
  });

  it('should mark secrets and ConfigMaps required unless every listed key is optional', () => {
    const rows = getPrerequisiteRows({
      secrets: [
        { name: 'no-keys', description: 'No keys listed' },
        {
          name: 'one-required',
          description: 'One key required',
          keys: [
            { key: 'a', description: 'A', required: false },
            { key: 'b', description: 'B', required: true },
          ],
        },
        {
          name: 'all-optional',
          description: 'All keys optional',
          keys: [{ key: 'a', description: 'A' }],
        },
      ],
      configMaps: [{ name: 'cm-no-keys', description: 'No keys listed', keys: [] }],
    });

    expect(rows.map(({ key, required }) => ({ key, required }))).toEqual([
      { key: 'secret-no-keys', required: true },
      { key: 'secret-one-required', required: true },
      { key: 'secret-all-optional', required: false },
      { key: 'configmap-cm-no-keys', required: true },
    ]);
  });

  it('should list environment variables and custom resources', () => {
    expect(
      getPrerequisiteRows({
        environmentVariables: [
          { name: 'API_TOKEN', description: 'Token for the API', required: true },
          { name: 'LOG_LEVEL', description: 'Log level' },
        ],
        customResources: ['A running Kafka cluster'],
      }),
    ).toEqual([
      {
        key: 'env-API_TOKEN',
        kind: 'Environment variable',
        name: 'API_TOKEN',
        description: 'Token for the API',
        required: true,
      },
      {
        key: 'env-LOG_LEVEL',
        kind: 'Environment variable',
        name: 'LOG_LEVEL',
        description: 'Log level',
        required: false,
      },
      {
        key: 'resource-0',
        kind: 'Resource',
        name: 'A running Kafka cluster',
        required: true,
      },
    ]);
  });
});

describe('isOpenShiftMcpServerImage', () => {
  it.each([
    'registry.redhat.io/openshift-mcp-tech-preview/openshift-mcp-server-rhel9:0.4',
    'oci://registry.redhat.io/openshift-mcp/openshift-mcp-server-rhel9:1.0',
    'mirror.example.com:5000/redhat/openshift-mcp-server@sha256:abc123',
    'quay.io/openshift/openshift-mcp-server',
    '  DOCKER://Quay.io/OpenShift/OpenShift-MCP-Server-RHEL10:latest  ',
  ])('should match %s', (ref) => {
    expect(isOpenShiftMcpServerImage(ref)).toBe(true);
  });

  it.each([
    '',
    'ghcr.io/kubernetes/mcp-server:latest',
    'quay.io/mcp/mariadb:1.0',
    'quay.io/example/openshift-mcp-server-extras:1.0',
    'quay.io/openshift-mcp-server/other-server:1.0',
  ])('should not match %s', (ref) => {
    expect(isOpenShiftMcpServerImage(ref)).toBe(false);
  });
});

const openShiftConfigMap = {
  name: 'openshift-mcp-server-config',
  description: 'Optional configuration for MCP server settings',
  keys: [
    {
      key: 'config.toml',
      description: 'Server configuration file',
      defaultContent: 'port = "8080"\nread_only = true\n',
      required: false,
    },
  ],
  mountAsFile: true,
  mountPath: '/etc/mcp-config',
};

describe('getPrerequisiteRows with default ConfigMap content', () => {
  it('should mark a ConfigMap with default content as created if missing', () => {
    expect(getPrerequisiteRows({ configMaps: [openShiftConfigMap] })).toEqual([
      {
        key: 'configmap-openshift-mcp-server-config',
        kind: 'ConfigMap',
        name: 'openshift-mcp-server-config',
        description:
          "Created with the catalog's default settings if the project doesn't have it yet.",
        required: true,
        createdIfMissing: true,
        resourceType: McpPrerequisiteResourceType.CONFIG_MAP,
      },
    ]);
  });
});

describe('getDefaultConfigMaps', () => {
  it('should return the ConfigMaps whose keys all have default content', () => {
    expect(getDefaultConfigMaps({ configMaps: [openShiftConfigMap] })).toEqual([
      {
        name: 'openshift-mcp-server-config',
        data: { 'config.toml': 'port = "8080"\nread_only = true\n' },
      },
    ]);
  });

  it('should skip ConfigMaps without default content for every key', () => {
    expect(
      getDefaultConfigMaps({
        configMaps: [
          { name: 'no-keys', description: 'No keys' },
          {
            name: 'partial',
            description: 'One key has no default',
            keys: [
              { key: 'a', description: 'A', defaultContent: 'x' },
              { key: 'b', description: 'B' },
            ],
          },
        ],
      }),
    ).toEqual([]);
  });

  it('should return nothing without prerequisites', () => {
    expect(getDefaultConfigMaps(undefined)).toEqual([]);
    expect(getDefaultConfigMaps({})).toEqual([]);
  });
});

describe('getPrerequisiteNames', () => {
  it('should name the service account and every ConfigMap', () => {
    expect(
      getPrerequisiteNames({
        serviceAccount: { required: true, suggestedName: 'mcp-viewer' },
        configMaps: [openShiftConfigMap, { name: 'other-config', description: 'Other settings' }],
        secrets: [{ name: 'not-checked', description: 'Not checked' }],
      }),
    ).toEqual({
      serviceAccounts: ['mcp-viewer'],
      configMaps: ['openshift-mcp-server-config', 'other-config'],
    });
  });

  it('should name nothing without prerequisites or a suggested service account name', () => {
    expect(getPrerequisiteNames(undefined)).toEqual({ serviceAccounts: [], configMaps: [] });
    expect(getPrerequisiteNames({ serviceAccount: { required: true } })).toEqual({
      serviceAccounts: [],
      configMaps: [],
    });
  });
});

describe('getPrerequisiteState', () => {
  const [serviceAccountRow, configMapRow] = getPrerequisiteRows({
    serviceAccount: { required: true, suggestedName: 'mcp-viewer' },
    configMaps: [openShiftConfigMap],
  });
  const status = {
    serviceAccounts: [{ name: 'mcp-viewer', state: McpPrerequisiteState.MISSING }],
    configMaps: [{ name: 'openshift-mcp-server-config', state: McpPrerequisiteState.FOUND }],
  };

  it('should look up each row by kind and name', () => {
    expect(getPrerequisiteState(serviceAccountRow, status)).toBe(McpPrerequisiteState.MISSING);
    expect(getPrerequisiteState(configMapRow, status)).toBe(McpPrerequisiteState.FOUND);
  });

  it('should not report a ConfigMap state for a service account of the same name', () => {
    expect(
      getPrerequisiteState(serviceAccountRow, {
        serviceAccounts: [],
        configMaps: [{ name: 'mcp-viewer', state: McpPrerequisiteState.FOUND }],
      }),
    ).toBeUndefined();
  });

  it('should report nothing when the state is unknown or not loaded', () => {
    expect(getPrerequisiteState(serviceAccountRow, undefined)).toBeUndefined();
    expect(
      getPrerequisiteState(serviceAccountRow, {
        serviceAccounts: [{ name: 'mcp-viewer', state: McpPrerequisiteState.UNKNOWN }],
        configMaps: [],
      }),
    ).toBeUndefined();
  });

  it('should report nothing for rows that cannot be checked', () => {
    const [secretRow] = getPrerequisiteRows({
      secrets: [{ name: 'mcp-viewer', description: 'Same name' }],
    });
    expect(getPrerequisiteState(secretRow, status)).toBeUndefined();
  });
});

describe('getPrerequisiteDescription', () => {
  const [createdRow] = getPrerequisiteRows({ configMaps: [openShiftConfigMap] });
  const [plainRow] = getPrerequisiteRows({
    configMaps: [{ name: 'other-config', description: 'Other settings' }],
  });

  it('should say what deploying does with a ConfigMap it can create', () => {
    expect(getPrerequisiteDescription(createdRow, McpPrerequisiteState.FOUND)).toBe(
      'The project already has it, so deploying uses it as is.',
    );
    expect(getPrerequisiteDescription(createdRow, McpPrerequisiteState.MISSING)).toBe(
      "Created with the catalog's default settings when you deploy.",
    );
    expect(getPrerequisiteDescription(createdRow)).toBe(createdRow.description);
  });

  it('should keep the catalog description of other rows', () => {
    expect(getPrerequisiteDescription(plainRow, McpPrerequisiteState.MISSING)).toBe(
      'Other settings',
    );
  });
});
