import {
  McpAccessState,
  McpPrerequisiteState,
  type McpDeployPrerequisitesStatus,
} from '~/odh/types/mcpDeploymentTypes';
import {
  getConfigMapCreation,
  getConfigMapsToCreate,
  getDefaultConfigMaps,
  getEnvironmentVariableState,
  getPrerequisiteNames,
  getPrerequisiteNote,
  getPrerequisiteRows,
  getPrerequisitesIntro,
  getPrerequisiteState,
  getPrerequisiteStatusSummary,
  getVisibleEnvironmentRowCount,
  groupPrerequisiteRowsByKind,
} from '~/odh/components/mcpDeployPrerequisites/utils';
import {
  McpConfigMapCreation,
  McpPrerequisiteGroup,
  McpPrerequisiteResourceType,
} from '~/odh/components/mcpDeployPrerequisites/const';
import { mockMcpPrerequisiteConfigMap } from '~/__mocks__/mockMcpDeployment';

const { PROJECT, ENVIRONMENT } = McpPrerequisiteGroup;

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
        description: "Needs 'view' ClusterRole for read-only cluster access",
        note: 'The MCP server runs as this service account.',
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

  it.each([
    [
      { required: true, hint: 'Needs view' },
      'Needs view',
      'The MCP server runs as this service account.',
    ],
    [{ required: true }, undefined, 'The MCP server runs as this service account.'],
    [{ required: false, hint: 'Needs view.' }, 'Needs view.', undefined],
    [{}, undefined, undefined],
  ])(
    'should say the server runs as a required service account only, apart from the catalog hint, for %j',
    (serviceAccount, description, note) => {
      const [row] = getPrerequisiteRows({
        serviceAccount: { ...serviceAccount, suggestedName: 'mcp-viewer' },
      });
      expect(row.description).toBe(description);
      expect(row.note).toBe(note);
    },
  );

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
        description: 'A running Kafka cluster',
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
  it("should mark a ConfigMap with default content as created if missing and keep the catalog's description", () => {
    expect(getPrerequisiteRows({ configMaps: [openShiftConfigMap] })).toEqual([
      {
        key: 'configmap-openshift-mcp-server-config',
        group: PROJECT,
        kind: 'ConfigMap',
        name: 'openshift-mcp-server-config',
        description: openShiftConfigMap.description,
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

  it('should take empty default content as no default, so the ConfigMap is not created', () => {
    const configMaps = [
      {
        name: 'empty-default',
        description: 'Its only key has empty default content',
        keys: [{ key: 'config.toml', description: 'Config', defaultContent: '' }],
      },
      {
        name: 'one-empty-default',
        description: 'One of its keys has empty default content',
        keys: [
          { key: 'a', description: 'A', defaultContent: 'x' },
          { key: 'b', description: 'B', defaultContent: '' },
        ],
      },
    ];

    expect(getDefaultConfigMaps({ configMaps })).toEqual([]);
    expect(getPrerequisiteRows({ configMaps }).map((row) => row.createdIfMissing)).toEqual([
      undefined,
      undefined,
    ]);
  });

  it('should return nothing without prerequisites', () => {
    expect(getDefaultConfigMaps(undefined)).toEqual([]);
    expect(getDefaultConfigMaps({})).toEqual([]);
  });
});

describe('getConfigMapsToCreate', () => {
  const first = { name: 'first-config', data: { key: 'value' } };
  const second = { name: 'second-config', data: { key: 'value' } };
  const statusOf = (
    configMaps: { name: string; state: McpPrerequisiteState }[],
  ): McpDeployPrerequisitesStatus => ({
    serviceAccounts: [],
    configMaps,
    secrets: [],
    configMapCreateAccess: McpAccessState.UNKNOWN,
  });

  it('should leave out the ConfigMaps the project was found to have', () => {
    const status = statusOf([
      { name: 'first-config', state: McpPrerequisiteState.FOUND },
      { name: 'second-config', state: McpPrerequisiteState.MISSING },
    ]);
    expect(getConfigMapsToCreate([first, second], status)).toEqual([second]);
  });

  it('should keep every ConfigMap the check said nothing certain about', () => {
    expect(getConfigMapsToCreate([first, second], undefined)).toEqual([first, second]);
    expect(getConfigMapsToCreate([first, second], statusOf([]))).toEqual([first, second]);
    expect(
      getConfigMapsToCreate(
        [first, second],
        statusOf([
          { name: 'first-config', state: McpPrerequisiteState.UNKNOWN },
          { name: 'other-config', state: McpPrerequisiteState.FOUND },
        ]),
      ),
    ).toEqual([first, second]);
  });

  it('should keep a missing ConfigMap whatever the user may create, so the BFF stays the judge', () => {
    expect(
      getConfigMapsToCreate([first], {
        ...statusOf([{ name: 'first-config', state: McpPrerequisiteState.MISSING }]),
        configMapCreateAccess: McpAccessState.DENIED,
      }),
    ).toEqual([first]);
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

  it('should name once, in the catalog order, an object the catalog lists twice', () => {
    const secret = (name: string) => ({
      name,
      description: `kubectl create secret generic ${name}`,
    });
    const prerequisites = {
      configMaps: [
        openShiftConfigMap,
        { name: 'other-config', description: 'Other' },
        openShiftConfigMap,
      ],
      secrets: [secret('b-credentials'), secret('a-credentials'), secret('b-credentials')],
    };

    expect(getPrerequisiteNames(prerequisites)).toEqual({
      serviceAccounts: [],
      configMaps: ['openshift-mcp-server-config', 'other-config'],
      secrets: ['b-credentials', 'a-credentials'],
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
  const status: McpDeployPrerequisitesStatus = {
    serviceAccounts: [{ name: 'mcp-viewer', state: McpPrerequisiteState.MISSING }],
    configMaps: [{ name: 'openshift-mcp-server-config', state: McpPrerequisiteState.FOUND }],
    secrets: [],
    configMapCreateAccess: McpAccessState.UNKNOWN,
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
        configMapCreateAccess: McpAccessState.UNKNOWN,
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
        configMapCreateAccess: McpAccessState.UNKNOWN,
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

describe('getConfigMapCreation and getPrerequisiteNote', () => {
  const [createdRow] = getPrerequisiteRows({ configMaps: [openShiftConfigMap] });
  const [plainRow] = getPrerequisiteRows({
    configMaps: [{ name: 'other-config', description: 'Other settings' }],
  });
  const [serviceAccountRow] = getPrerequisiteRows({
    serviceAccount: { required: true, suggestedName: 'mcp-viewer' },
  });
  const statusOf = (
    state: McpPrerequisiteState,
    configMapCreateAccess: McpAccessState,
  ): McpDeployPrerequisitesStatus => ({
    serviceAccounts: [],
    configMaps: [{ name: 'openshift-mcp-server-config', state }],
    secrets: [],
    configMapCreateAccess,
  });
  const { FOUND, MISSING, UNKNOWN } = McpPrerequisiteState;
  const { ALLOWED, DENIED } = McpAccessState;
  const NEUTRAL = "Created with the catalog's default content if the project does not have it yet.";
  const NO_PERMISSION = "You don't have permission to create ConfigMaps in this project.";

  it.each([
    [
      'found',
      statusOf(FOUND, DENIED),
      McpConfigMapCreation.FOUND,
      'The project already has it, so deploying uses it as is.',
    ],
    [
      'missing and the user may create ConfigMaps',
      statusOf(MISSING, ALLOWED),
      McpConfigMapCreation.WILL_BE_CREATED,
      "Created with the catalog's default content when you deploy.",
    ],
    [
      'missing and the user may not create ConfigMaps',
      statusOf(MISSING, DENIED),
      McpConfigMapCreation.CANNOT_BE_CREATED,
      NO_PERMISSION,
    ],
    [
      'missing and the permission could not be checked',
      statusOf(MISSING, McpAccessState.UNKNOWN),
      McpConfigMapCreation.UNDETERMINED,
      NEUTRAL,
    ],
    [
      'not known to exist and the user may create ConfigMaps',
      statusOf(UNKNOWN, ALLOWED),
      McpConfigMapCreation.CREATED_IF_MISSING,
      NEUTRAL,
    ],
    [
      'not known to exist and the permission could not be checked',
      statusOf(UNKNOWN, McpAccessState.UNKNOWN),
      McpConfigMapCreation.UNDETERMINED,
      NEUTRAL,
    ],
    [
      'not known to exist and the user may not create ConfigMaps',
      statusOf(UNKNOWN, DENIED),
      McpConfigMapCreation.NOT_ALLOWED,
      NO_PERMISSION,
    ],
  ])('should say what to expect of a ConfigMap that is %s', (_name, status, creation, note) => {
    expect(getConfigMapCreation(createdRow, status)).toBe(creation);
    expect(getPrerequisiteNote(createdRow, creation)).toBe(note);
  });

  it('should say only what deploying does while no project is selected', () => {
    expect(getConfigMapCreation(createdRow)).toBe(McpConfigMapCreation.CREATED_IF_MISSING);
    expect(getConfigMapCreation(createdRow, undefined, false)).toBe(
      McpConfigMapCreation.CREATED_IF_MISSING,
    );
    expect(getPrerequisiteNote(createdRow, McpConfigMapCreation.CREATED_IF_MISSING)).toBe(NEUTRAL);
  });

  it('should say no more than that of a project that gave no answer', () => {
    expect(getConfigMapCreation(createdRow, undefined, true)).toBe(
      McpConfigMapCreation.UNDETERMINED,
    );
  });

  it('should say nothing about a row that deploying does not create', () => {
    expect(getConfigMapCreation(plainRow, statusOf(MISSING, DENIED))).toBeUndefined();
    expect(getPrerequisiteNote(plainRow)).toBeUndefined();
    expect(getPrerequisiteNote(serviceAccountRow)).toBe(
      'The MCP server runs as this service account.',
    );
  });
});

describe('getPrerequisitesIntro', () => {
  const createdConfigMap = mockMcpPrerequisiteConfigMap;
  const optionalVariable = { name: 'LOG_LEVEL', description: 'Level' };
  const requiredVariable = { name: 'DB_HOST', description: 'Host', required: true };
  const requiredSecret = { name: 'db-credentials', description: 'kubectl create secret' };
  const NEEDED_IN_PROJECT =
    'This MCP server needs the following in the selected project. Set them up before deploying.';
  const NEEDED = 'This MCP server needs the following. Set them up before deploying.';
  const CREATED =
    'Deploying creates what this MCP server needs if the project does not have it yet. Nothing has to be set up before deploying.';
  const OPTIONAL = 'This MCP server can use the following. None of them is required to deploy.';

  it.each([
    ['only a ConfigMap that deploying creates', { configMaps: [createdConfigMap] }, CREATED],
    [
      'a ConfigMap that deploying creates and optional rows',
      { configMaps: [createdConfigMap], environmentVariables: [optionalVariable] },
      CREATED,
    ],
    [
      'only optional rows',
      {
        serviceAccount: { suggestedName: 'mcp-viewer' },
        environmentVariables: [optionalVariable],
      },
      OPTIONAL,
    ],
    ['only required variables', { environmentVariables: [requiredVariable] }, NEEDED],
    [
      'a ConfigMap that deploying creates and a required variable',
      { configMaps: [createdConfigMap], environmentVariables: [requiredVariable] },
      NEEDED,
    ],
    [
      'a required secret, a ConfigMap that deploying creates and optional rows',
      {
        secrets: [requiredSecret],
        configMaps: [createdConfigMap],
        environmentVariables: [optionalVariable],
      },
      NEEDED_IN_PROJECT,
    ],
  ])('should be true for %s', (_name, prerequisites, intro) => {
    expect(getPrerequisitesIntro(getPrerequisiteRows(prerequisites))).toBe(intro);
  });
});

describe('getVisibleEnvironmentRowCount', () => {
  const rows = (required: number, optional: number) =>
    getPrerequisiteRows({
      environmentVariables: [
        ...Array.from({ length: optional }, (_, i) => ({ name: `OPT_${i}`, description: '' })),
        ...Array.from({ length: required }, (_, i) => ({
          name: `REQ_${i}`,
          description: '',
          required: true,
        })),
      ],
    });

  it.each([
    [8, 3, 8],
    [4, 2, 4],
    [2, 6, 4],
    [1, 2, 3],
    [0, 0, 0],
  ])(
    'should show %i required and %i optional variables as %i at first',
    (required, optional, visible) => {
      expect(getVisibleEnvironmentRowCount(rows(required, optional))).toBe(visible);
    },
  );
});

describe('getPrerequisiteStatusSummary', () => {
  const createdConfigMap = mockMcpPrerequisiteConfigMap;
  const prerequisites = {
    serviceAccount: { required: true, suggestedName: 'mcp-viewer' },
    secrets: [{ name: 'db-credentials', description: 'kubectl create secret' }],
    customResources: ['A database'],
    environmentVariables: [{ name: 'DB_HOST', description: 'Host', required: true }],
  };
  const rows = getPrerequisiteRows({ ...prerequisites, configMaps: [createdConfigMap] });
  const status = (
    serviceAccount: McpPrerequisiteState,
    secret: McpPrerequisiteState,
    configMap: McpPrerequisiteState,
  ) => ({
    serviceAccounts: [{ name: 'mcp-viewer', state: serviceAccount }],
    secrets: [{ name: 'db-credentials', state: secret }],
    configMaps: [{ name: 'server-config', state: configMap }],
    configMapCreateAccess: McpAccessState.ALLOWED,
  });
  const { FOUND, MISSING, UNKNOWN } = McpPrerequisiteState;
  const summary = (...states: Parameters<typeof status>) =>
    getPrerequisiteStatusSummary(rows, status(...states));
  const summaryWithAccess = (
    configMapCreateAccess: McpAccessState,
    ...states: Parameters<typeof status>
  ) => getPrerequisiteStatusSummary(rows, { ...status(...states), configMapCreateAccess });

  it('should count only the rows the project is asked about', () => {
    expect(summary(FOUND, FOUND, FOUND)).toBe(
      'Prerequisites in the selected project: 3 of 3 found, 0 missing.',
    );
  });

  it('should count what the user has to add as missing', () => {
    expect(summary(FOUND, MISSING, FOUND)).toBe(
      'Prerequisites in the selected project: 2 of 3 found, 1 missing.',
    );
    expect(
      getPrerequisiteStatusSummary(
        getPrerequisiteRows({
          ...prerequisites,
          configMaps: [{ name: 'server-config', description: 'Settings' }],
        }),
        status(FOUND, FOUND, MISSING),
      ),
    ).toBe('Prerequisites in the selected project: 2 of 3 found, 1 missing.');
  });

  it('should say a ConfigMap that deploying creates will be created, not that it is missing', () => {
    expect(summary(FOUND, FOUND, MISSING)).toBe(
      'Prerequisites in the selected project: 2 of 2 found, 0 missing. 1 will be created when you deploy.',
    );
    expect(summary(FOUND, MISSING, MISSING)).toBe(
      'Prerequisites in the selected project: 1 of 2 found, 1 missing. 1 will be created when you deploy.',
    );
    expect(summary(MISSING, MISSING, MISSING)).toBe(
      'Prerequisites in the selected project: 0 of 2 found, 2 missing. 1 will be created when you deploy.',
    );
  });

  it('should say how many it could not learn about', () => {
    expect(summary(FOUND, UNKNOWN, FOUND)).toBe(
      'Prerequisites in the selected project: 2 of 3 found, 0 missing, 1 unknown.',
    );
    expect(summary(FOUND, FOUND, UNKNOWN)).toBe(
      'Prerequisites in the selected project: 2 of 3 found, 0 missing, 1 unknown.',
    );
    expect(summary(FOUND, UNKNOWN, MISSING)).toBe(
      'Prerequisites in the selected project: 1 of 2 found, 0 missing, 1 unknown. 1 will be created when you deploy.',
    );
    expect(summary(UNKNOWN, UNKNOWN, MISSING)).toBe(
      'Prerequisites in the selected project: 0 of 2 found, 0 missing, 2 unknown. 1 will be created when you deploy.',
    );
  });

  it('should count apart a ConfigMap that the user may not create', () => {
    expect(summaryWithAccess(McpAccessState.DENIED, FOUND, FOUND, MISSING)).toBe(
      'Prerequisites in the selected project: 2 of 2 found, 0 missing. 1 cannot be created.',
    );
    expect(summaryWithAccess(McpAccessState.DENIED, FOUND, MISSING, MISSING)).toBe(
      'Prerequisites in the selected project: 1 of 2 found, 1 missing. 1 cannot be created.',
    );
    const twoConfigMaps = getPrerequisiteRows({
      configMaps: [createdConfigMap, { ...createdConfigMap, name: 'other-config' }],
    });
    expect(
      getPrerequisiteStatusSummary(twoConfigMaps, {
        serviceAccounts: [],
        secrets: [],
        configMaps: [
          { name: 'server-config', state: MISSING },
          { name: 'other-config', state: MISSING },
        ],
        configMapCreateAccess: McpAccessState.DENIED,
      }),
    ).toBe('Prerequisites in the selected project: 2 cannot be created.');
    // The project has it, so whether the user may create one does not matter.
    expect(summaryWithAccess(McpAccessState.DENIED, FOUND, FOUND, FOUND)).toBe(
      'Prerequisites in the selected project: 3 of 3 found, 0 missing.',
    );
  });

  it('should count as unknown a ConfigMap whose row has no label', () => {
    expect(summaryWithAccess(McpAccessState.UNKNOWN, FOUND, FOUND, MISSING)).toBe(
      'Prerequisites in the selected project: 2 of 3 found, 0 missing, 1 unknown.',
    );
    expect(summaryWithAccess(McpAccessState.DENIED, FOUND, FOUND, UNKNOWN)).toBe(
      'Prerequisites in the selected project: 2 of 3 found, 0 missing, 1 unknown.',
    );
    expect(summaryWithAccess(McpAccessState.UNKNOWN, UNKNOWN, UNKNOWN, MISSING)).toBe('');
  });

  it('should say only what will be created when nothing else is asked about', () => {
    expect(
      getPrerequisiteStatusSummary(
        getPrerequisiteRows({ configMaps: [createdConfigMap] }),
        status(FOUND, FOUND, MISSING),
      ),
    ).toBe('Prerequisites in the selected project: 1 will be created when you deploy.');
  });

  it('should say nothing when the project said nothing', () => {
    expect(getPrerequisiteStatusSummary(rows, undefined)).toBe('');
    expect(summary(UNKNOWN, UNKNOWN, UNKNOWN)).toBe('');
    expect(
      getPrerequisiteStatusSummary(
        getPrerequisiteRows({ environmentVariables: [{ name: 'DB_HOST', description: 'Host' }] }),
        status(FOUND, FOUND, FOUND),
      ),
    ).toBe('');
  });
});

describe('getEnvironmentVariableState', () => {
  const [row] = getPrerequisiteRows({
    environmentVariables: [{ name: 'DB_HOST', description: 'Host', required: true }],
  });
  const yamlEnvVars = { set: [], placeholders: [], empty: [], hasEnvFrom: false };
  const { FOUND, MISSING } = McpPrerequisiteState;

  it('should follow config.env when the YAML has no envFrom', () => {
    expect(getEnvironmentVariableState(row, { ...yamlEnvVars, set: ['DB_HOST'] })).toBe(FOUND);
    expect(getEnvironmentVariableState(row, { ...yamlEnvVars, placeholders: ['DB_HOST'] })).toBe(
      MISSING,
    );
    expect(getEnvironmentVariableState(row, { ...yamlEnvVars, empty: ['DB_HOST'] })).toBe(MISSING);
    expect(getEnvironmentVariableState(row, yamlEnvVars)).toBe(MISSING);
  });

  it('should not say whether envFrom supplies a variable that config.env does not list', () => {
    const withEnvFrom = { ...yamlEnvVars, hasEnvFrom: true };
    expect(getEnvironmentVariableState(row, withEnvFrom)).toBeUndefined();
    expect(getEnvironmentVariableState(row, { ...withEnvFrom, set: ['DB_HOST'] })).toBe(FOUND);
    expect(getEnvironmentVariableState(row, { ...withEnvFrom, placeholders: ['DB_HOST'] })).toBe(
      MISSING,
    );
    expect(getEnvironmentVariableState(row, { ...withEnvFrom, empty: ['DB_HOST'] })).toBe(MISSING);
  });

  it('should say nothing when the YAML cannot be read', () => {
    expect(getEnvironmentVariableState(row, undefined)).toBeUndefined();
  });
});
