import { mockDscStatus } from '@odh-dashboard/plugin-core/__mocks__/mockDscStatus';
import { DataScienceStackComponent } from '@odh-dashboard/plugin-core/areas';
import {
  type McpServerDeployReadiness,
  McpDeployReadinessReason,
  McpPrerequisiteState,
} from '@odh-dashboard/model-registry/types/mcpDeploymentTypes';
import {
  mockMcpAvailableGateway,
  mockMcpDeployReadiness,
  mockMcpGatedDeployReadiness,
  mockMcpGatewayListener,
} from '@odh-dashboard/model-registry/mocks/mockMcpDeployment';
import { mcpDeployModal, mcpServerDetailsPage } from '../../../pages/mcpDeployments';
import {
  mockRunningDeployment,
  mockInitializingDeployment,
  mockMcpDeploymentProgress,
  mockMcpServerCR,
  mockMcpDeployPrerequisitesStatus,
  BFF_PREFIX,
  MCP_DEPLOYMENTS_API,
  initBaseIntercepts,
} from '../../../utils/mcpDeploymentUtils';

const MCP_DEPLOY_READINESS_API = `${BFF_PREFIX}/mcp_deploy_readiness`;
const MCP_DEPLOY_PREREQUISITES_API = `${BFF_PREFIX}/mcp_deploy_prerequisites`;
// POLL_INTERVAL of mod-arch-core, which the readiness poll uses and this package cannot import.
const READINESS_POLL_INTERVAL = 30000;

const TEST_SERVER_ID = 'kubernetes-server-1';
const TEST_SERVER_IMAGE = 'ghcr.io/kubernetes/mcp-server:latest';

const initDeployIntercepts = ({
  mcpLifecycleManagementState = 'Managed',
  artifacts = [{ uri: TEST_SERVER_IMAGE }],
  readiness = mockMcpDeployReadiness(),
  runtimeMetadata,
  image = TEST_SERVER_IMAGE,
}: {
  mcpLifecycleManagementState?: 'Managed' | 'Unmanaged' | 'Removed';
  artifacts?: { uri: string }[];
  readiness?: McpServerDeployReadiness;
  runtimeMetadata?: Record<string, unknown>;
  image?: string;
} = {}) => {
  const defaultDscStatus = mockDscStatus({});
  initBaseIntercepts(
    mockDscStatus({
      components: {
        ...defaultDscStatus.components,
        [DataScienceStackComponent.MCP_LIFECYCLE_OPERATOR]: {
          managementState: mcpLifecycleManagementState,
        },
      },
    }),
  );

  cy.intercept('GET', `${BFF_PREFIX}/model_catalog/sources*`, {
    body: {
      data: {
        items: [
          {
            id: 'source-1',
            name: 'Community',
            labels: ['community'],
            status: 'available',
            enabled: true,
          },
        ],
        size: 1,
        pageSize: 10,
        nextPageToken: '',
      },
    },
  });

  cy.intercept('GET', `${BFF_PREFIX}/model_catalog/labels*`, {
    body: {
      data: {
        items: [{ name: 'community', displayName: 'Community', description: 'Community servers' }],
        size: 1,
        pageSize: 10,
        nextPageToken: '',
      },
    },
  });

  cy.intercept('GET', `${BFF_PREFIX}/mcp_catalog/mcp_servers_filter_options*`, {
    body: {
      data: {
        deploymentModes: ['local'],
        providers: ['Kubernetes'],
        transports: ['http'],
        tags: ['kubernetes'],
      },
    },
  });

  cy.intercept('GET', `${BFF_PREFIX}/mcp_catalog/mcp_servers/${TEST_SERVER_ID}*`, {
    body: {
      data: {
        id: TEST_SERVER_ID,
        name: 'Kubernetes MCP',
        description: 'Control and inspect Kubernetes clusters.',
        deploymentMode: 'local',
        securityIndicators: { verifiedSource: true },
        source_id: 'source-1', // eslint-disable-line camelcase
        toolCount: 0,
        provider: 'Kubernetes',
        artifacts,
        transports: ['http'],
        version: '1.0.0',
        runtimeMetadata,
      },
    },
  });

  cy.intercept('GET', `${BFF_PREFIX}/mcp_catalog/mcp_servers?*`, {
    body: {
      data: {
        items: [
          {
            id: TEST_SERVER_ID,
            name: 'Kubernetes MCP',
            description: 'Control and inspect Kubernetes clusters.',
            toolCount: 0,
            source_id: 'source-1', // eslint-disable-line camelcase
          },
        ],
        size: 1,
        pageSize: 10,
        nextPageToken: '',
      },
    },
  });

  cy.intercept('GET', `${BFF_PREFIX}/mcp_catalog/mcp_servers/${TEST_SERVER_ID}/tools*`, {
    body: { data: { items: [], size: 0, pageSize: 10, nextPageToken: '' } },
  });

  cy.intercept('GET', `${BFF_PREFIX}/mcp_catalog/mcp_servers/${TEST_SERVER_ID}/mcpserver*`, {
    body: {
      data: mockMcpServerCR({
        spec: {
          source: { type: 'containerImage', containerImage: { ref: image } },
          config: { port: 8080, path: '/sse' },
        },
      }),
    },
  }).as('getConverter');

  cy.intercept('GET', `${MCP_DEPLOY_READINESS_API}*`, {
    body: { data: readiness },
  }).as('getDeployReadiness');
};

const openDeployModal = () => {
  cy.visitWithLogin(`/ai-hub/mcp-servers/catalog/${TEST_SERVER_ID}`);
  mcpServerDetailsPage.clickDeployButton();
  cy.wait('@getConverter');
  mcpDeployModal.shouldBeOpen();
};

describe('MCP Deploy from Catalog', () => {
  describe('Deploy button visibility', () => {
    it('should enable deploy button when MCP lifecycle operator is Managed', () => {
      initDeployIntercepts({ mcpLifecycleManagementState: 'Managed' });

      cy.visitWithLogin(`/ai-hub/mcp-servers/catalog/${TEST_SERVER_ID}`);

      mcpServerDetailsPage
        .findDeployButton()
        .should('be.visible')
        .and('not.have.attr', 'aria-disabled', 'true');
    });

    it('should enable deploy button when MCP lifecycle operator is Unmanaged', () => {
      initDeployIntercepts({ mcpLifecycleManagementState: 'Unmanaged' });

      cy.visitWithLogin(`/ai-hub/mcp-servers/catalog/${TEST_SERVER_ID}`);

      mcpServerDetailsPage
        .findDeployButton()
        .should('be.visible')
        .and('not.have.attr', 'aria-disabled', 'true');
    });

    it('should show disabled deploy button with tooltip when MCP lifecycle operator is Removed', () => {
      initDeployIntercepts({ mcpLifecycleManagementState: 'Removed' });

      cy.visitWithLogin(`/ai-hub/mcp-servers/catalog/${TEST_SERVER_ID}`);

      mcpServerDetailsPage
        .findDeployButton()
        .should('be.visible')
        .and('have.attr', 'aria-disabled', 'true')
        .trigger('mouseenter');

      cy.findByRole('tooltip').should(
        'contain.text',
        'The MCP lifecycle operator is not available on this cluster.',
      );
    });

    it('should not show deploy button when server has no artifacts', () => {
      initDeployIntercepts({ artifacts: [] });

      cy.visitWithLogin(`/ai-hub/mcp-servers/catalog/${TEST_SERVER_ID}`);

      mcpServerDetailsPage.findBreadcrumbServerName().should('contain.text', 'Kubernetes MCP');
      mcpServerDetailsPage.findDeployButton().should('not.exist');
    });

    it('should not show deploy button when server is not found', () => {
      initDeployIntercepts();
      cy.intercept('GET', `${BFF_PREFIX}/mcp_catalog/mcp_servers/invalid-server*`, {
        statusCode: 404,
        body: {
          error: { code: '404', message: 'the requested resource could not be found' },
        },
      });

      cy.visitWithLogin('/ai-hub/mcp-servers/catalog/invalid-server');

      cy.contains('MCP server not found').should('be.visible');
      mcpServerDetailsPage.findDeployButton().should('not.exist');
    });

    it('should not show deploy button when artifacts contain only empty URIs', () => {
      initDeployIntercepts({ artifacts: [{ uri: '' }] });

      cy.visitWithLogin(`/ai-hub/mcp-servers/catalog/${TEST_SERVER_ID}`);

      mcpServerDetailsPage.findBreadcrumbServerName().should('contain.text', 'Kubernetes MCP');
      mcpServerDetailsPage.findDeployButton().should('not.exist');
    });
  });

  describe('MCP gateway in the deploy modal', () => {
    const singleGatewayReadiness = mockMcpGatedDeployReadiness();
    const noGatewayReadiness = mockMcpDeployReadiness({
      gatewayRequired: true,
      deployable: false,
      reason: McpDeployReadinessReason.NO_GATEWAY_AVAILABLE,
    });

    it('should check gateways for the selected project and block deploy when none can be used', () => {
      initDeployIntercepts({ readiness: noGatewayReadiness });

      cy.visitWithLogin(`/ai-hub/mcp-servers/catalog/${TEST_SERVER_ID}`);
      mcpServerDetailsPage
        .findDeployButton()
        .should('be.visible')
        .and('not.have.attr', 'aria-disabled', 'true');
      mcpServerDetailsPage.clickDeployButton();
      cy.wait('@getConverter');
      mcpDeployModal.shouldBeOpen();

      // Gateways are checked with the user's permissions in the project they deploy to.
      cy.get('@getDeployReadiness.all').should('have.length', 0);
      mcpDeployModal.findNameInput().type('OpenShift MCP');
      mcpDeployModal.selectProject('Test Project');
      cy.wait('@getDeployReadiness')
        .its('request.query')
        .should('deep.include', { namespace: 'test-project', image: TEST_SERVER_IMAGE });

      mcpDeployModal.findGatewayBlockedSelect('unavailable').should('be.disabled');
      mcpDeployModal.findGatewayHelperText().should('be.visible');
      mcpDeployModal.findGatewayDocsLink().should('be.visible');
      mcpDeployModal.findListenerGroup().should('not.exist');
      mcpDeployModal.findSubmitButton().should('be.disabled');
      cy.testA11y();
    });

    it('should block deploy when the user may not deploy to the project', () => {
      initDeployIntercepts();
      cy.intercept('GET', `${MCP_DEPLOY_READINESS_API}*`, {
        statusCode: 403,
        body: {
          error: {
            code: '403',
            message: 'Access forbidden',
            missingPermission: { verb: 'create', resource: 'configmaps' },
          },
        },
      }).as('getDeployReadinessForbidden');

      openDeployModal();
      mcpDeployModal.findNameInput().type('OpenShift MCP');
      mcpDeployModal.selectProject('Test Project');

      cy.wait('@getDeployReadinessForbidden');
      mcpDeployModal.findGatewayBlockedSelect('forbidden').should('be.disabled');
      mcpDeployModal.findGatewayHelperText().should('be.visible');
      mcpDeployModal.findGatewayDocsLink().should('not.exist');
      mcpDeployModal.findSubmitButton().should('be.disabled');
    });

    it('should block deploy when the gateway check fails', () => {
      initDeployIntercepts();
      cy.intercept('GET', `${MCP_DEPLOY_READINESS_API}*`, {
        statusCode: 500,
        body: { error: { code: '500', message: 'internal error' } },
      }).as('getDeployReadinessFailed');

      openDeployModal();
      mcpDeployModal.findNameInput().type('OpenShift MCP');
      mcpDeployModal.selectProject('Test Project');

      cy.wait('@getDeployReadinessFailed');
      mcpDeployModal.findGatewayBlockedSelect('check-failed').should('be.disabled');
      mcpDeployModal.findGatewayHelperText().should('be.visible');
      mcpDeployModal.findSubmitButton().should('be.disabled');
    });

    it('should deploy with the only available gateway', () => {
      initDeployIntercepts({ readiness: singleGatewayReadiness });
      cy.intercept('POST', `${MCP_DEPLOYMENTS_API}*`, {
        body: { data: mockRunningDeployment() },
      }).as('createDeployment');

      openDeployModal();
      mcpDeployModal.findNameInput().type('OpenShift MCP');
      mcpDeployModal.selectProject('Test Project');

      cy.wait('@getDeployReadiness');
      mcpDeployModal.findGatewaySelect().should('be.disabled').and('contain.text', 'mcp-gateway');
      mcpDeployModal.findListenerSelect().should('be.disabled').and('contain.text', 'mcps');
      mcpDeployModal.findSubmitButton().should('not.be.disabled').click();

      cy.wait('@createDeployment').then((interception) => {
        const { data } = interception.request.body;
        expect(data.gatewayRef).to.deep.equal({
          extensionName: 'mcp-gateway-extension',
          extensionNamespace: 'gateway-system',
          listener: 'mcps',
        });
        expect(data.yaml).to.not.contain('gateway');
      });
    });

    it('should let the user pick a gateway, and a listener only when there is a real choice', () => {
      initDeployIntercepts({
        readiness: mockMcpGatedDeployReadiness([
          mockMcpAvailableGateway(),
          mockMcpAvailableGateway({
            extensionName: 'team-gateway-extension',
            extensionNamespace: 'team-gateways',
            gatewayName: 'team-gateway',
            gatewayNamespace: 'team-gateways',
            listeners: [
              mockMcpGatewayListener({ name: 'team-a', hostname: '*.a.team.local' }),
              mockMcpGatewayListener({ name: 'team-b', hostname: '*.b.team.local' }),
            ],
          }),
        ]),
      });
      cy.intercept('POST', `${MCP_DEPLOYMENTS_API}*`, {
        body: { data: mockRunningDeployment() },
      }).as('createDeployment');

      openDeployModal();
      mcpDeployModal.findNameInput().type('OpenShift MCP');
      mcpDeployModal.selectProject('Test Project');

      cy.wait('@getDeployReadiness');
      mcpDeployModal.findGatewaySelect().should('not.be.disabled');
      mcpDeployModal.findListenerSelect().should('be.disabled');
      mcpDeployModal.findSubmitButton().should('be.disabled');

      // One listener: it is selected with the gateway.
      mcpDeployModal.selectGateway('gateway-system', 'mcp-gateway-extension');
      mcpDeployModal.findListenerSelect().should('be.disabled').and('contain.text', 'mcps');
      mcpDeployModal.findSubmitButton().should('not.be.disabled');

      // Two listeners: the user picks one.
      mcpDeployModal.selectGateway('team-gateways', 'team-gateway-extension');
      mcpDeployModal.findListenerSelect().should('not.be.disabled');
      mcpDeployModal.findSubmitButton().should('be.disabled');
      mcpDeployModal.selectListener('team-b');

      mcpDeployModal.findSubmitButton().click();
      cy.wait('@createDeployment').then((interception) => {
        expect(interception.request.body.data.gatewayRef).to.deep.equal({
          extensionName: 'team-gateway-extension',
          extensionNamespace: 'team-gateways',
          listener: 'team-b',
        });
      });
    });

    it('should show a gateway added while the modal is open without a reload', () => {
      initDeployIntercepts({ readiness: noGatewayReadiness });
      // Only fake intervals so the readiness poll can be advanced without slowing the app.
      cy.clock(Date.now(), ['setInterval', 'clearInterval']);

      openDeployModal();
      mcpDeployModal.findNameInput().type('OpenShift MCP');
      mcpDeployModal.selectProject('Test Project');
      mcpDeployModal.findGatewayBlockedSelect('unavailable').should('be.visible');
      mcpDeployModal.findSubmitButton().should('be.disabled');

      cy.intercept('GET', `${MCP_DEPLOY_READINESS_API}*`, {
        body: { data: singleGatewayReadiness },
      });
      cy.tick(READINESS_POLL_INTERVAL);

      mcpDeployModal.findGatewaySelect().should('be.disabled').and('contain.text', 'mcp-gateway');
      mcpDeployModal.findSubmitButton().should('not.be.disabled');
    });

    it('should show the server-side gateway rejection in the deploy modal', () => {
      // The BFF re-checks the selected gateway when creating, so a gateway removed after the
      // modal loaded is rejected and the modal explains why.
      const rejection = 'The selected MCP gateway or listener is no longer available.';
      initDeployIntercepts({ readiness: singleGatewayReadiness });
      cy.intercept('POST', `${MCP_DEPLOYMENTS_API}*`, {
        statusCode: 409,
        body: { error: { code: '409', message: rejection } },
      }).as('createDeploymentRejected');

      openDeployModal();
      mcpDeployModal.findNameInput().type('OpenShift MCP');
      mcpDeployModal.selectProject('Test Project');
      cy.wait('@getDeployReadiness');
      mcpDeployModal.findSubmitButton().should('not.be.disabled').click();

      cy.wait('@createDeploymentRejected');
      mcpDeployModal.findSubmitError().should('contain.text', rejection);
      mcpDeployModal.shouldBeOpen();
      cy.testA11y();
    });
  });

  describe('Prerequisites in the deploy modal', () => {
    const openShiftPrerequisites = {
      prerequisites: {
        serviceAccount: {
          required: true,
          suggestedName: 'mcp-viewer',
          hint: "Needs 'view' ClusterRole for read-only cluster access",
        },
        configMaps: [
          {
            name: 'openshift-mcp-server-config',
            description: 'Optional configuration for MCP server settings',
            keys: [
              {
                key: 'config.toml',
                description: 'Server config',
                defaultContent: 'port = "8080"\nread_only = true\n',
                required: false,
              },
            ],
          },
        ],
      },
    };

    it('should list the prerequisites above the fields for the OpenShift MCP server', () => {
      initDeployIntercepts({
        image: 'registry.redhat.io/openshift-mcp-tech-preview/openshift-mcp-server-rhel9:0.4',
        runtimeMetadata: openShiftPrerequisites,
      });

      cy.visitWithLogin(`/ai-hub/mcp-servers/catalog/${TEST_SERVER_ID}`);
      mcpServerDetailsPage.clickDeployButton();
      cy.wait('@getConverter');
      mcpDeployModal.shouldBeOpen();

      // The panel comes from the catalog entry, so it is there before a project is chosen.
      mcpDeployModal.findPrerequisites().should('be.visible');

      cy.intercept('GET', `${MCP_DEPLOY_PREREQUISITES_API}*`, {
        body: {
          data: mockMcpDeployPrerequisitesStatus({
            configMaps: [
              { name: 'openshift-mcp-server-config', state: McpPrerequisiteState.FOUND },
            ],
          }),
        },
      }).as('getPrerequisitesStatus');
      cy.intercept('POST', `${MCP_DEPLOYMENTS_API}*`, {
        body: { data: mockRunningDeployment() },
      }).as('createDeployment');
      mcpDeployModal.findNameInput().type('OpenShift MCP');
      mcpDeployModal.selectProject('Test Project');
      cy.wait('@getPrerequisitesStatus').then((interception) => {
        expect(interception.request.query).to.deep.equal({
          namespace: 'test-project',
          serviceAccount: 'mcp-viewer',
          configMap: 'openshift-mcp-server-config',
        });
      });
      // Filling in the fields scrolled the modal past the panel.
      mcpDeployModal
        .findPrerequisites()
        .scrollIntoView()
        .should('be.visible')
        .and('contain.text', 'Prerequisites')
        .and('contain.text', 'Service account')
        .and('contain.text', 'ConfigMap');
      mcpDeployModal
        .findPrerequisite('service-account')
        .should('contain.text', 'mcp-viewer')
        .and('contain.text', 'Required');
      mcpDeployModal
        .findPrerequisite('configmap-openshift-mcp-server-config')
        .should('contain.text', 'openshift-mcp-server-config');
      mcpDeployModal.findPrerequisiteState('service-account').should('have.text', 'Missing');
      mcpDeployModal
        .findPrerequisiteState('configmap-openshift-mcp-server-config')
        .should('have.text', 'Found');
      mcpDeployModal
        .findPrerequisite('configmap-openshift-mcp-server-config')
        .should('contain.text', 'The project already has it, so deploying uses it as is.');
      cy.testA11y();
      mcpDeployModal.findSubmitButton().click();
      cy.wait('@createDeployment').then((interception) => {
        expect(interception.request.body.data.configMaps).to.deep.equal([
          {
            name: 'openshift-mcp-server-config',
            data: { 'config.toml': 'port = "8080"\nread_only = true\n' },
          },
        ]);
      });
    });

    it('should list the prerequisites of a server that needs no gateway', () => {
      initDeployIntercepts({ runtimeMetadata: openShiftPrerequisites });

      openDeployModal();
      mcpDeployModal.findNameInput().should('be.visible');
      mcpDeployModal.findPrerequisites().should('be.visible');
      mcpDeployModal.findPrerequisite('service-account').should('contain.text', 'mcp-viewer');
    });

    it('should close only an open popover of the panel on Escape', () => {
      initDeployIntercepts({
        runtimeMetadata: {
          prerequisites: {
            ...openShiftPrerequisites.prerequisites,
            secrets: [
              {
                name: 'mariadb-credentials',
                description:
                  'kubectl create secret generic mariadb-credentials --from-literal=db-user=<DB_USER>',
                keys: [{ key: 'db-user', description: 'MariaDB username', required: true }],
              },
            ],
          },
        },
      });

      openDeployModal();
      mcpDeployModal.findNameInput().should('be.visible');

      const configMap = 'configmap-openshift-mcp-server-config';
      mcpDeployModal.findPrerequisiteContentLink(configMap).click();
      mcpDeployModal.findPrerequisiteContentPopover(configMap).should('be.visible');
      mcpDeployModal.pressEscape();
      mcpDeployModal.findPrerequisiteContentPopover(configMap).should('not.exist');
      mcpDeployModal.shouldBeOpen();
      mcpDeployModal.findPrerequisiteContentLink(configMap).should('have.focus');

      const secret = 'secret-mariadb-credentials';
      mcpDeployModal.findPrerequisiteCommandLink(secret).click();
      mcpDeployModal.findPrerequisiteCommandPopover(secret).should('be.visible');
      mcpDeployModal.pressEscape();
      mcpDeployModal.findPrerequisiteCommandPopover(secret).should('not.exist');
      mcpDeployModal.shouldBeOpen();
      mcpDeployModal.findPrerequisiteCommandLink(secret).should('have.focus');

      mcpDeployModal.pressEscape();
      mcpDeployModal.shouldNotExist();
    });

    it('should not list prerequisites for a server whose catalog entry has none', () => {
      initDeployIntercepts();

      openDeployModal();
      mcpDeployModal.findNameInput().should('be.visible');
      mcpDeployModal.findPrerequisites().should('not.exist');
    });
  });

  it('should open deploy modal with pre-filled data from server details', () => {
    initDeployIntercepts();

    cy.visitWithLogin(`/ai-hub/mcp-servers/catalog/${TEST_SERVER_ID}`);

    // Wait until the button is actually enabled (it is aria-disabled while MCP Lifecycle
    // availability loads), otherwise the click is ignored on slow runners.
    mcpServerDetailsPage.clickDeployButton();

    cy.wait('@getConverter');
    mcpDeployModal.shouldBeOpen();
    mcpDeployModal.findTitle().should('contain.text', 'Deploy MCP server');
    mcpDeployModal.findOciImageInput().should('have.value', TEST_SERVER_IMAGE);
    mcpDeployModal.findSubmitButton().should('contain.text', 'Deploy');
    mcpDeployModal.findSubmitButton().should('be.disabled');
  });

  it('should close deploy modal without creating a deployment', () => {
    initDeployIntercepts();

    cy.intercept('POST', `${MCP_DEPLOYMENTS_API}*`).as('createDeployment');

    cy.visitWithLogin(`/ai-hub/mcp-servers/catalog/${TEST_SERVER_ID}`);

    mcpServerDetailsPage.clickDeployButton();
    cy.wait('@getConverter');
    mcpDeployModal.shouldBeOpen();
    mcpDeployModal.findCloseButton().click();
    mcpDeployModal.shouldNotExist();

    cy.get('@createDeployment.all').should('have.length', 0);
  });

  it('should show loading spinner in deploy modal while converter loads', () => {
    initDeployIntercepts();
    cy.intercept(
      'GET',
      `${BFF_PREFIX}/mcp_catalog/mcp_servers/${TEST_SERVER_ID}/mcpserver*`,
      (req) => {
        req.reply({ delay: 60000, body: { data: {} } });
      },
    ).as('getConverterSlow');

    cy.visitWithLogin(`/ai-hub/mcp-servers/catalog/${TEST_SERVER_ID}`);
    mcpServerDetailsPage.clickDeployButton();

    mcpDeployModal.shouldBeOpen();
    mcpDeployModal.findLoadingSpinner().should('exist');
  });

  it('should show error alert in deploy modal when converter fails', () => {
    initDeployIntercepts();
    cy.intercept('GET', `${BFF_PREFIX}/mcp_catalog/mcp_servers/${TEST_SERVER_ID}/mcpserver*`, {
      statusCode: 500,
      body: { error: 'Server configuration unavailable' },
    }).as('getConverterError');

    cy.visitWithLogin(`/ai-hub/mcp-servers/catalog/${TEST_SERVER_ID}`);
    mcpServerDetailsPage.clickDeployButton();

    cy.wait('@getConverterError');
    mcpDeployModal.shouldBeOpen();
    mcpDeployModal
      .findLoadError()
      .should('be.visible')
      .and('contain.text', 'Failed to load MCP server configuration');
  });

  it('should enable deploy button when a valid name is entered', () => {
    initDeployIntercepts();

    cy.intercept('POST', `${MCP_DEPLOYMENTS_API}*`, {
      body: { data: mockRunningDeployment() },
    }).as('createDeployment');

    cy.visitWithLogin(`/ai-hub/mcp-servers/catalog/${TEST_SERVER_ID}`);
    mcpServerDetailsPage.clickDeployButton();
    cy.wait('@getConverter');
    mcpDeployModal.shouldBeOpen();
    mcpDeployModal.findSubmitButton().should('be.disabled');

    mcpDeployModal.findNameInput().type('My Server');
    mcpDeployModal.selectProject('Test Project');
    cy.wait('@getDeployReadiness');
    mcpDeployModal.shouldNotHaveGatewayField();
    mcpDeployModal.findSubmitButton().should('not.be.disabled');
    mcpDeployModal.findSubmitButton().click();

    cy.wait('@createDeployment').then((interception) => {
      const body = interception.request.body.data || interception.request.body;
      expect(body).to.have.property('name', 'my-server');
      expect(body).to.have.property('displayName', 'My Server');
      expect(body).to.not.have.property('gatewayRef');
    });
  });

  it('should follow the server until it runs, then open the deployments page', () => {
    initDeployIntercepts();

    const created = { name: 'my-server', namespace: 'test-project' };
    cy.intercept('POST', `${MCP_DEPLOYMENTS_API}*`, {
      delay: 1500,
      body: { data: mockInitializingDeployment(created) },
    }).as('createDeployment');
    // Hold the first re-read back so the sub-steps from the pod's events can be seen.
    cy.intercept('GET', `${MCP_DEPLOYMENTS_API}/my-server?*`, {
      delay: 1500,
      body: { data: mockRunningDeployment(created) },
    }).as('getDeployment');
    cy.intercept('GET', `${MCP_DEPLOYMENTS_API}/my-server/progress*`, {
      body: { data: mockMcpDeploymentProgress() },
    }).as('getProgress');

    cy.visitWithLogin(`/ai-hub/mcp-servers/catalog/${TEST_SERVER_ID}`);
    mcpServerDetailsPage.clickDeployButton();
    cy.wait('@getConverter');
    mcpDeployModal.shouldBeOpen();

    mcpDeployModal.findNameInput().type('My Server');
    mcpDeployModal.selectProject('Test Project');
    cy.wait('@getDeployReadiness');
    mcpDeployModal.findSubmitButton().click();

    mcpDeployModal.findTitle().should('have.text', 'Deploying MCP server');
    mcpDeployModal
      .findProgressStep('create')
      .should('contain.text', 'Create the MCP server')
      .and('have.attr', 'data-status', 'inProgress');
    mcpDeployModal.findProgressStep('ready').should('have.attr', 'data-status', 'pending');
    mcpDeployModal.findWorkingButton().should('be.disabled');

    // The deployment exists but the server is still starting: the user can already leave.
    cy.wait('@createDeployment');
    mcpDeployModal.findProgressStep('create').should('have.attr', 'data-status', 'done');
    mcpDeployModal.findProgressStep('accepted').should('have.attr', 'data-status', 'done');
    mcpDeployModal.findProgressStep('ready').should('have.attr', 'data-status', 'inProgress');
    mcpDeployModal.findProgressSubStep('server').should('contain.text', 'MCP server: my-server');
    mcpDeployModal
      .findProgressSubStep('operator')
      .should('contain.text', 'MCP lifecycle operator status: Accepted');
    mcpDeployModal.findProgressNote().should('be.visible');
    mcpDeployModal.findViewDeploymentsButton().should('be.visible');
    cy.testA11y();

    cy.wait('@getProgress').then((interception) => {
      expect(interception.request.query).to.deep.equal({ namespace: 'test-project' });
    });
    cy.wait('@getDeployment').then((interception) => {
      expect(interception.request.query).to.deep.equal({ namespace: 'test-project' });
    });
    mcpDeployModal.findTitle().should('have.text', 'Deployment complete');
    mcpDeployModal.findProgressStep('ready').should('have.attr', 'data-status', 'done');
    mcpDeployModal.findProgressSubStep('pod-assigned').should('have.attr', 'data-status', 'done');
    mcpDeployModal.findProgressSubStep('handshake').should('have.attr', 'data-status', 'done');
    mcpDeployModal
      .findCompleteAlert()
      .should('contain.text', 'MCP server is running')
      .and('contain.text', 'Your MCP server was deployed with the default catalog version.');
    mcpDeployModal.findCompleteVersion().should('contain.text', 'Version: 1.0.0');
    cy.testA11y();

    mcpDeployModal.findViewDeploymentsButton().click();
    mcpDeployModal.shouldNotExist();
    cy.location('pathname').should('eq', '/ai-hub/mcp-servers/deployments/test-project');
  });

  it('should auto-generate a valid K8s name for dash-only display name input', () => {
    initDeployIntercepts();

    cy.intercept('POST', `${MCP_DEPLOYMENTS_API}*`, {
      body: { data: mockRunningDeployment() },
    }).as('createDeployment');

    cy.visitWithLogin(`/ai-hub/mcp-servers/catalog/${TEST_SERVER_ID}`);
    mcpServerDetailsPage.clickDeployButton();
    cy.wait('@getConverter');
    mcpDeployModal.shouldBeOpen();

    mcpDeployModal.findNameInput().type('----');
    mcpDeployModal.selectProject('Test Project');
    mcpDeployModal.findResourceNameHelperText().should('contain.text', 'The resource name will be');
    mcpDeployModal.findSubmitButton().should('not.be.disabled');
    mcpDeployModal.findSubmitButton().click();

    cy.wait('@createDeployment').then((interception) => {
      const body = interception.request.body.data || interception.request.body;
      expect(body.name).to.match(/^gen-[a-z0-9]+$/);
      expect(body.name).to.not.equal('----');
    });
  });
});
