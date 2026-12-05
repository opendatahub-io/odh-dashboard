import { mockDscStatus } from '@odh-dashboard/plugin-core/__mocks__/mockDscStatus';
import { DataScienceStackComponent } from '@odh-dashboard/plugin-core/areas';
import { McpPrerequisiteState } from '@odh-dashboard/model-registry/types/mcpDeploymentTypes';
import { mcpDeployModal, mcpServerDetailsPage } from '../../../pages/mcpDeployments';
import {
  mockRunningDeployment,
  mockMcpServerCR,
  mockMcpDeployPrerequisitesStatus,
  BFF_PREFIX,
  MCP_DEPLOYMENTS_API,
  initBaseIntercepts,
} from '../../../utils/mcpDeploymentUtils';

const MCP_DEPLOY_PREREQUISITES_API = `${BFF_PREFIX}/mcp_deploy_prerequisites`;

const TEST_SERVER_ID = 'kubernetes-server-1';
const TEST_SERVER_IMAGE = 'ghcr.io/kubernetes/mcp-server:latest';

type DeployReadinessResponse = {
  gatewayRequired: boolean;
  deployable: boolean;
  reason?: string;
  message?: string;
};

const NOT_GATED_READINESS: DeployReadinessResponse = { gatewayRequired: false, deployable: true };

const initDeployIntercepts = ({
  mcpLifecycleManagementState = 'Managed',
  artifacts = [{ uri: TEST_SERVER_IMAGE }],
  readiness = NOT_GATED_READINESS,
  runtimeMetadata,
  image = TEST_SERVER_IMAGE,
}: {
  mcpLifecycleManagementState?: 'Managed' | 'Unmanaged' | 'Removed';
  artifacts?: { uri: string }[];
  readiness?: DeployReadinessResponse;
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

  cy.intercept('GET', `${BFF_PREFIX}/mcp_catalog/mcp_servers/${TEST_SERVER_ID}/deploy_readiness*`, {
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
        'MCP Lifecycle is not available in this cluster.',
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

  describe('MCP gateway prerequisite', () => {
    const NO_GATEWAY_TOOLTIP =
      'This MCP server requires an MCP gateway, and none is available. Ask your cluster administrator to set up an MCP gateway.';
    const BLOCKED_READINESS: DeployReadinessResponse = {
      gatewayRequired: true,
      deployable: false,
      reason: 'NO_GATEWAY_AVAILABLE',
      message: 'No MCP gateway is available on this cluster.',
    };

    it('should not show gateway messaging for a server that does not require a gateway', () => {
      initDeployIntercepts();

      cy.visitWithLogin(`/ai-hub/mcp-servers/catalog/${TEST_SERVER_ID}`);

      cy.wait('@getDeployReadiness');
      mcpServerDetailsPage
        .findDeployButton()
        .should('be.visible')
        .and('not.have.attr', 'aria-disabled', 'true');
      mcpServerDetailsPage.findGatewayDocsLink().should('not.exist');
    });

    it('should enable deploy when a required gateway is available', () => {
      initDeployIntercepts({ readiness: { gatewayRequired: true, deployable: true } });

      cy.visitWithLogin(`/ai-hub/mcp-servers/catalog/${TEST_SERVER_ID}`);

      cy.wait('@getDeployReadiness');
      mcpServerDetailsPage.clickDeployButton();
      mcpDeployModal.shouldBeOpen();
      mcpServerDetailsPage.findGatewayDocsLink().should('not.exist');
    });

    it('should block deploy with an explanation and a docs link when no gateway is available', () => {
      initDeployIntercepts({ readiness: BLOCKED_READINESS });

      cy.visitWithLogin(`/ai-hub/mcp-servers/catalog/${TEST_SERVER_ID}`);

      cy.wait('@getDeployReadiness');
      mcpServerDetailsPage
        .findDeployButton()
        .should('be.visible')
        .and('have.attr', 'aria-disabled', 'true');
      // The docs link is in the popover, not next to the button.
      mcpServerDetailsPage.findGatewayDocsLink().should('not.exist');
      // Screen readers get the explanation with the button, before the popover opens.
      // The button is also aria-disabled while readiness loads, so retry until it is described.
      mcpServerDetailsPage
        .findDeployButton()
        .should('have.attr', 'aria-describedby')
        .then((id) => {
          cy.get(`[id="${String(id)}"]`).should('have.text', NO_GATEWAY_TOOLTIP);
        });

      mcpServerDetailsPage.findDeployButton().trigger('mouseover');
      mcpServerDetailsPage
        .findGatewayPopover()
        .should('be.visible')
        .and('contain.text', 'MCP gateway required')
        .and('contain.text', NO_GATEWAY_TOOLTIP);
      mcpServerDetailsPage.findDeployButton().trigger('mouseout');
      mcpServerDetailsPage.findGatewayPopover().should('not.exist');

      // The explanation and the docs link are also reachable by keyboard.
      mcpServerDetailsPage.findDeployButton().focus();
      mcpServerDetailsPage.findGatewayPopover().should('contain.text', NO_GATEWAY_TOOLTIP);
      mcpServerDetailsPage
        .findGatewayDocsLink()
        .should('be.visible')
        .and('contain.text', 'How to set up an MCP gateway');
      cy.testA11y();

      mcpServerDetailsPage.findDeployButton().click({ force: true });
      mcpDeployModal.shouldNotExist();
    });

    it('should enable deploy without a page reload once a gateway becomes available', () => {
      initDeployIntercepts({ readiness: BLOCKED_READINESS });
      // Only fake intervals so the readiness poll can be advanced without slowing the app.
      cy.clock(Date.now(), ['setInterval', 'clearInterval']);

      cy.visitWithLogin(`/ai-hub/mcp-servers/catalog/${TEST_SERVER_ID}`);

      // The first load, then the immediate re-check when polling switches on.
      cy.wait(['@getDeployReadiness', '@getDeployReadiness']);
      mcpServerDetailsPage
        .findDeployButton()
        .should('have.attr', 'aria-disabled', 'true')
        .and('have.attr', 'aria-describedby');

      cy.intercept(
        'GET',
        `${BFF_PREFIX}/mcp_catalog/mcp_servers/${TEST_SERVER_ID}/deploy_readiness*`,
        { body: { data: { gatewayRequired: true, deployable: true } } },
      ).as('getDeployReadinessReady');
      // Nothing re-checks until the poll interval elapses.
      cy.get('@getDeployReadinessReady.all').should('have.length', 0);
      cy.tick(30000);

      cy.wait('@getDeployReadinessReady');
      mcpServerDetailsPage
        .findDeployButton()
        .should('not.have.attr', 'aria-disabled', 'true')
        .and('not.have.attr', 'aria-describedby');
      mcpServerDetailsPage.findGatewayDocsLink().should('not.exist');
    });

    it('should block deploy when the readiness check fails', () => {
      initDeployIntercepts();
      cy.intercept(
        'GET',
        `${BFF_PREFIX}/mcp_catalog/mcp_servers/${TEST_SERVER_ID}/deploy_readiness*`,
        { statusCode: 500, body: { error: { code: '500', message: 'internal server error' } } },
      ).as('getDeployReadinessError');

      cy.visitWithLogin(`/ai-hub/mcp-servers/catalog/${TEST_SERVER_ID}`);

      cy.wait('@getDeployReadinessError');
      mcpServerDetailsPage
        .findDeployButton()
        .should('have.attr', 'aria-disabled', 'true')
        .trigger('mouseenter');
      cy.findByRole('tooltip').should(
        'contain.text',
        'Unable to check the deployment prerequisites for this MCP server. Try again later.',
      );
      mcpServerDetailsPage.findGatewayDocsLink().should('not.exist');
    });

    it('should show the server-side gateway rejection in the deploy modal', () => {
      // The BFF re-checks the gateway when creating, so a gateway that disappears after the
      // page loaded (or a changed image) is rejected and the modal explains why.
      const rejection =
        'This MCP server requires an MCP gateway. No MCP gateway is available on this cluster.';
      initDeployIntercepts({ readiness: { gatewayRequired: true, deployable: true } });
      cy.intercept('POST', `${MCP_DEPLOYMENTS_API}*`, {
        statusCode: 409,
        body: { error: { code: '409', message: rejection } },
      }).as('createDeploymentRejected');

      cy.visitWithLogin(`/ai-hub/mcp-servers/catalog/${TEST_SERVER_ID}`);
      mcpServerDetailsPage.clickDeployButton();
      cy.wait('@getConverter');
      mcpDeployModal.shouldBeOpen();
      mcpDeployModal.findNameInput().type('OpenShift MCP');
      mcpDeployModal.selectProject('Test Project');
      mcpDeployModal.findSubmitButton().click();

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

    // Wait until the button is actually enabled (it is aria-disabled while availability and
    // deploy readiness load), otherwise the click is ignored on slow runners.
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
    mcpDeployModal.findSubmitButton().should('not.be.disabled');
    mcpDeployModal.findSubmitButton().click();

    cy.wait('@createDeployment').then((interception) => {
      const body = interception.request.body.data || interception.request.body;
      expect(body).to.have.property('name', 'my-server');
      expect(body).to.have.property('displayName', 'My Server');
    });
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
