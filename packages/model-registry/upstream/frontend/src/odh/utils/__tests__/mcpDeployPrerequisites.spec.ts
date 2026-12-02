import { McpPrerequisiteState } from '~/odh/types/mcpDeploymentTypes';
import {
  getDefaultConfigMaps,
  getDeployPrerequisites,
  getPrerequisiteDescription,
  getPrerequisiteNames,
  getPrerequisiteRows,
  getPrerequisiteState,
  groupPrerequisiteRowsByKind,
  McpPrerequisiteGroup,
  McpPrerequisiteResourceType,
} from '~/odh/utils/mcpDeployPrerequisites';

const { PROJECT, ENVIRONMENT } = McpPrerequisiteGroup;

describe('getDeployPrerequisites', () => {
  const merged = [{ name: 'FEAST_URL', description: 'Address', required: true }];

  it('should use the variables the BFF merged in place of the catalog list', () => {
    const prerequisites = {
      serviceAccount: { required: true, suggestedName: 'mcp-viewer' },
      environmentVariables: [{ name: 'OLD', description: 'From the entry' }],
    };
    expect(getDeployPrerequisites(prerequisites, merged)).toEqual({
      serviceAccount: prerequisites.serviceAccount,
      environmentVariables: merged,
    });
  });

  it('should list the variables of a server that has no prerequisites', () => {
    expect(getDeployPrerequisites(undefined, merged)).toEqual({ environmentVariables: merged });
  });

  it('should list no variables when a Secret or ConfigMap supplies them all', () => {
    const prerequisites = {
      secrets: [{ name: 'db-credentials', description: 'Credentials' }],
      environmentVariables: [{ name: 'DB_USER', description: 'From the entry', required: true }],
    };
    const result = getDeployPrerequisites(prerequisites, []);
    expect(result).toEqual({ secrets: prerequisites.secrets, environmentVariables: [] });
    expect(getPrerequisiteRows(result).map((row) => row.key)).toEqual(['secret-db-credentials']);
  });

  it('should leave the prerequisites as they are when the BFF sent no variables', () => {
    const prerequisites = { environmentVariables: [{ name: 'OLD', description: 'Kept' }] };
    expect(getDeployPrerequisites(prerequisites)).toBe(prerequisites);
    expect(getDeployPrerequisites()).toBeUndefined();
  });
});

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
        group: PROJECT,
        kind: 'Service account',
        name: 'mcp-viewer',
        description:
          "Needs 'view' ClusterRole for read-only cluster access. The MCP server runs as this service account.",
        required: true,
        resourceType: McpPrerequisiteResourceType.SERVICE_ACCOUNT,
      },
      {
        key: 'configmap-openshift-mcp-server-config',
        group: PROJECT,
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
        group: PROJECT,
        kind: 'Service account',
        name: undefined,
        description: undefined,
        required: false,
      },
    ]);
  });

  it('should say the server runs as a required service account, which the YAML names', () => {
    const [withHint] = getPrerequisiteRows({
      serviceAccount: { required: true, suggestedName: 'mcp-viewer', hint: 'Needs view.' },
    });
    expect(withHint.description).toBe('Needs view. The MCP server runs as this service account.');
    const [unfinishedHint] = getPrerequisiteRows({
      serviceAccount: { required: true, suggestedName: 'mcp-viewer', hint: 'Needs view' },
    });
    expect(unfinishedHint.description).toBe(
      'Needs view. The MCP server runs as this service account.',
    );
    const [withoutHint] = getPrerequisiteRows({
      serviceAccount: { required: true, suggestedName: 'mcp-viewer' },
    });
    expect(withoutHint.description).toBe('The MCP server runs as this service account.');
  });

  it('should not say so for an optional service account, which the YAML leaves out', () => {
    const [withHint] = getPrerequisiteRows({
      serviceAccount: { required: false, suggestedName: 'mcp-viewer', hint: 'Needs view.' },
    });
    expect(withHint.description).toBe('Needs view.');
    const [withoutHint] = getPrerequisiteRows({ serviceAccount: { suggestedName: 'mcp-viewer' } });
    expect(withoutHint.description).toBeUndefined();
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

  it('should list custom resources with the project and environment variables after them', () => {
    expect(
      getPrerequisiteRows({
        environmentVariables: [
          { name: 'LOG_LEVEL', description: 'Log level' },
          { name: 'API_TOKEN', description: 'Token for the API', required: true },
          { name: 'TIMEOUT', description: 'Timeout' },
          { name: 'API_URL', description: 'URL of the API', required: true },
        ],
        customResources: ['A running Kafka cluster'],
      }),
    ).toEqual([
      {
        key: 'resource-0',
        group: PROJECT,
        kind: 'Resource',
        name: 'A running Kafka cluster',
        required: true,
      },
      // Required variables first; the catalog's order is kept within each half.
      {
        key: 'env-API_TOKEN',
        group: ENVIRONMENT,
        kind: 'Environment variable',
        name: 'API_TOKEN',
        description: 'Token for the API',
        required: true,
      },
      {
        key: 'env-API_URL',
        group: ENVIRONMENT,
        kind: 'Environment variable',
        name: 'API_URL',
        description: 'URL of the API',
        required: true,
      },
      {
        key: 'env-LOG_LEVEL',
        group: ENVIRONMENT,
        kind: 'Environment variable',
        name: 'LOG_LEVEL',
        description: 'Log level',
        required: false,
      },
      {
        key: 'env-TIMEOUT',
        group: ENVIRONMENT,
        kind: 'Environment variable',
        name: 'TIMEOUT',
        description: 'Timeout',
        required: false,
      },
    ]);
  });

  it("should make a secret checkable and offer the catalog's command ready to copy", () => {
    expect(
      getPrerequisiteRows({
        secrets: [
          {
            name: 'mariadb-credentials',
            description:
              'kubectl create secret generic mariadb-credentials --from-literal=db-user=x',
            keys: [{ key: 'db-user', description: 'User', required: true }],
          },
        ],
      }),
    ).toEqual([
      {
        key: 'secret-mariadb-credentials',
        group: PROJECT,
        kind: 'Secret',
        name: 'mariadb-credentials',
        createCommand: 'kubectl create secret generic mariadb-credentials --from-literal=db-user=x',
        required: true,
        resourceType: McpPrerequisiteResourceType.SECRET,
      },
    ]);
  });

  it('should offer no command for a secret the catalog does not describe', () => {
    const [row] = getPrerequisiteRows({ secrets: [{ name: 'api-credentials', description: '' }] });
    expect(row.createCommand).toBeUndefined();
    expect(row.description).toBeUndefined();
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
        group: PROJECT,
        kind: 'ConfigMap',
        name: 'openshift-mcp-server-config',
        description:
          "Created with the catalog's default settings if the project doesn't have it yet.",
        defaultContent: 'config.toml: |\n  port = "8080"\n  read_only = true\n',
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

describe('groupPrerequisiteRowsByKind', () => {
  it('should put rows of the same kind under one group, in the order they came', () => {
    const rows = getPrerequisiteRows({
      serviceAccount: { required: true, suggestedName: 'mcp-viewer' },
      secrets: [
        { name: 'first', description: 'First' },
        { name: 'second', description: 'Second' },
      ],
      configMaps: [{ name: 'settings', description: 'Settings' }],
    });
    expect(
      groupPrerequisiteRowsByKind(rows).map((group) => [
        group.kind,
        group.rows.map((row) => row.name),
      ]),
    ).toEqual([
      ['Service account', ['mcp-viewer']],
      ['Secret', ['first', 'second']],
      ['ConfigMap', ['settings']],
    ]);
  });

  it('should return no groups for no rows', () => {
    expect(groupPrerequisiteRowsByKind([])).toEqual([]);
  });
});

describe('getPrerequisiteNames', () => {
  it('should name the service account, every ConfigMap and every secret', () => {
    expect(
      getPrerequisiteNames({
        serviceAccount: { required: true, suggestedName: 'mcp-viewer' },
        configMaps: [openShiftConfigMap, { name: 'other-config', description: 'Other settings' }],
        secrets: [{ name: 'api-credentials', description: 'API credentials' }],
      }),
    ).toEqual({
      serviceAccounts: ['mcp-viewer'],
      configMaps: ['openshift-mcp-server-config', 'other-config'],
      secrets: ['api-credentials'],
    });
  });

  it('should name nothing without prerequisites or a suggested service account name', () => {
    expect(getPrerequisiteNames(undefined)).toEqual({
      serviceAccounts: [],
      configMaps: [],
      secrets: [],
    });
    expect(getPrerequisiteNames({ serviceAccount: { required: true } })).toEqual({
      serviceAccounts: [],
      configMaps: [],
      secrets: [],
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
    secrets: [],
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
        secrets: [],
      }),
    ).toBeUndefined();
  });

  it('should report nothing when the state is unknown or not loaded', () => {
    expect(getPrerequisiteState(serviceAccountRow, undefined)).toBeUndefined();
    expect(
      getPrerequisiteState(serviceAccountRow, {
        serviceAccounts: [{ name: 'mcp-viewer', state: McpPrerequisiteState.UNKNOWN }],
        configMaps: [],
        secrets: [],
      }),
    ).toBeUndefined();
  });

  it('should look up a secret among the secrets only', () => {
    const [secretRow] = getPrerequisiteRows({
      secrets: [{ name: 'mcp-viewer', description: 'Same name as the service account' }],
    });
    expect(getPrerequisiteState(secretRow, status)).toBeUndefined();
    expect(
      getPrerequisiteState(secretRow, {
        ...status,
        secrets: [{ name: 'mcp-viewer', state: McpPrerequisiteState.FOUND }],
      }),
    ).toBe(McpPrerequisiteState.FOUND);
  });

  it('should report nothing for rows that cannot be checked', () => {
    const [envRow] = getPrerequisiteRows({
      environmentVariables: [{ name: 'mcp-viewer', description: 'Same name' }],
    });
    expect(getPrerequisiteState(envRow, status)).toBeUndefined();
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
