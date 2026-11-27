import React from 'react';
import {
  Alert,
  Breadcrumb,
  BreadcrumbItem,
  Bullseye,
  Button,
  Card,
  CardBody,
  CardTitle,
  DescriptionList,
  DescriptionListDescription,
  DescriptionListGroup,
  DescriptionListTerm,
  Dropdown,
  DropdownItem,
  DropdownList,
  EmptyState,
  EmptyStateBody,
  EmptyStateVariant,
  Label,
  MenuToggle,
  Spinner,
  Tab,
  Tabs,
  TabTitleText,
  Title,
  Toolbar,
  ToolbarContent,
  ToolbarItem,
} from '@patternfly/react-core';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import type { MenuToggleElement } from '@patternfly/react-core';
import { PlusCircleIcon, RhUiEllipsisVerticalFillIcon } from '@patternfly/react-icons';
import { ActionsColumn, Table, Tbody, Td, Th, Thead, Tr } from '@patternfly/react-table';
import { useNamespaceSelector } from 'mod-arch-core';
import ApplicationsPage from '~/app/components/ApplicationsPage';
import {
  useGuardrailConfigurations,
  useGuardrailServer,
  useGuardrailServers,
} from '~/app/hooks/useGuardrails';
import { removeGuardrailServerConfig, setGuardrailServerDefaultConfig } from '~/app/api/guardrails';
import { useNotification } from '~/app/hooks/useNotification';
import { formatDate, getTemplateDisplayName } from '~/app/utilities/guardrailsUtils';
import { guardrailsTabRoute } from '~/app/utilities/routes';
import { GuardrailServer, GuardrailServerConfig } from '~/app/types';
import AttachConfigurationModal, { AttachConfigurationTarget } from './AttachConfigurationModal';
import DeleteServerModal from './DeleteServerModal';
import TestGuardrailModal from './TestGuardrailModal';

const DETAILS_TAB = 0;
const CONFIGURATION_TAB = 1;
const EVALUATIONS_TAB = 2;

const TAB_PARAM_NAMES: Record<string | number, string> = {
  [DETAILS_TAB]: 'details',
  [CONFIGURATION_TAB]: 'configuration',
  [EVALUATIONS_TAB]: 'evaluations',
};

const ServerDetailPage: React.FC = () => {
  const { name } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();

  const urlNamespace = searchParams.get('namespace') ?? '';
  const { preferredNamespace } = useNamespaceSelector({ storeLastNamespace: true });
  const namespace = urlNamespace || preferredNamespace?.name || '';

  const [detail, detailLoaded, detailError, refreshServer] = useGuardrailServer(
    namespace,
    name ?? null,
  );
  const [servers, , , refreshServers] = useGuardrailServers(namespace);
  const [configurations, , , refreshConfigurations] = useGuardrailConfigurations(namespace);

  const [attachTarget, setAttachTarget] = React.useState<AttachConfigurationTarget | null>(null);

  const tabParam = searchParams.get('tab');
  const activeTabKey =
    tabParam === 'configuration'
      ? CONFIGURATION_TAB
      : tabParam === 'evaluations'
        ? EVALUATIONS_TAB
        : DETAILS_TAB;

  const notification = useNotification();
  const [testConfig, setTestConfig] = React.useState<GuardrailServerConfig | null>(null);
  const [deleteServer, setDeleteServer] = React.useState<GuardrailServer | null>(null);
  const [isActionsOpen, setIsActionsOpen] = React.useState(false);

  const onTabSelect = React.useCallback(
    (_event: React.MouseEvent, tabKey: string | number) => {
      setSearchParams(
        (previous) => {
          const next = new URLSearchParams(previous);
          next.set('tab', TAB_PARAM_NAMES[tabKey] ?? 'details');
          return next;
        },
        { replace: true },
      );
    },
    [setSearchParams],
  );

  const onSetDefault = React.useCallback(
    async (config: GuardrailServerConfig) => {
      try {
        await setGuardrailServerDefaultConfig('', namespace, name ?? '', config.configId);
        notification.success(
          'Default configuration updated',
          `${config.configId} now handles requests that do not name a configuration.`,
        );
        refreshServer();
      } catch (e) {
        notification.error(
          'Failed to update default configuration',
          e instanceof Error ? e.message : String(e),
        );
      }
    },
    [namespace, name, notification, refreshServer],
  );

  const onConfigRemoved = React.useCallback(
    async (config: GuardrailServerConfig) => {
      try {
        const { serverDeleted } = await removeGuardrailServerConfig(
          '',
          namespace,
          name ?? '',
          config.configId,
        );
        if (serverDeleted) {
          // The last configuration took the server with it; there is
          // nothing left to show on this page.
          notification.success(
            'Server deleted',
            `The last configuration was removed and server ${name} was deleted.`,
          );
          navigate(guardrailsTabRoute('servers'));
          return;
        }
        notification.success(
          'Configuration removed',
          `${config.configId} was detached from server ${name}; the configuration remains on the Configurations tab.`,
        );
        refreshServer();
        refreshConfigurations();
      } catch (e) {
        notification.error(
          'Failed to remove configuration',
          e instanceof Error ? e.message : String(e),
        );
      }
    },
    [namespace, name, notification, navigate, refreshServer, refreshConfigurations],
  );

  const breadcrumb = (
    <Breadcrumb data-testid="guardrails-server-detail-breadcrumb">
      <BreadcrumbItem>
        <Link to={guardrailsTabRoute('servers')}>Servers</Link>
      </BreadcrumbItem>
      <BreadcrumbItem isActive>{name}</BreadcrumbItem>
    </Breadcrumb>
  );

  if (detailError) {
    return (
      <ApplicationsPage title={name ?? ''} breadcrumb={breadcrumb} loaded={false} empty={false}>
        <Alert variant="danger" title="Failed to load server" isInline>
          {detailError.message}
        </Alert>
      </ApplicationsPage>
    );
  }

  if (!detailLoaded || !detail) {
    return (
      <ApplicationsPage title={name ?? ''} breadcrumb={breadcrumb} loaded={false} empty={false}>
        <Bullseye data-testid="guardrails-server-detail-loading">
          <Spinner />
        </Bullseye>
      </ApplicationsPage>
    );
  }

  const configurationReferences = detail.configs.map((config) => (
    <span key={config.configId} className="pf-v6-u-display-block">
      {config.configId}
      {config.configMaps.length > 0 && (
        <span className="pf-v6-u-color-200"> ({config.configMaps.join(', ')})</span>
      )}
      {config.default && (
        <Label color="teal" className="pf-v6-u-ml-sm" isCompact>
          default
        </Label>
      )}
    </span>
  ));

  const headerAction = (
    <>
      <Dropdown
        isOpen={isActionsOpen}
        onOpenChange={setIsActionsOpen}
        popperProps={{ placement: 'bottom-end' }}
        toggle={(toggleRef: React.Ref<MenuToggleElement>) => (
          <MenuToggle
            ref={toggleRef}
            aria-label={`${detail.name} actions`}
            variant="plain"
            icon={<RhUiEllipsisVerticalFillIcon />}
            onClick={() => setIsActionsOpen(!isActionsOpen)}
            isExpanded={isActionsOpen}
            data-testid="guardrails-server-detail-actions-toggle"
          />
        )}
      >
        <DropdownList>
          <DropdownItem
            key="delete"
            onClick={() => {
              setIsActionsOpen(false);
              setDeleteServer(detail);
            }}
          >
            <span data-testid="guardrails-server-detail-delete-action">Delete server</span>
          </DropdownItem>
        </DropdownList>
      </Dropdown>
    </>
  );

  return (
    <>
      <ApplicationsPage
        title={detail.name}
        breadcrumb={breadcrumb}
        headerAction={headerAction}
        loaded
        empty={false}
        provideChildrenPadding
      >
        <Tabs
          activeKey={activeTabKey}
          onSelect={onTabSelect}
          data-testid="guardrails-server-detail-tabs"
        >
          <Tab
            eventKey={DETAILS_TAB}
            title={<TabTitleText>Details</TabTitleText>}
            data-testid="guardrails-server-detail-details-tab"
          >
            <Card data-testid="guardrails-server-detail-info-card">
              <CardTitle>Deployment information</CardTitle>
              <CardBody>
                <DescriptionList columnModifier={{ default: '2Col' }}>
                  <DescriptionListGroup>
                    <DescriptionListTerm>Project</DescriptionListTerm>
                    <DescriptionListDescription data-testid="guardrails-server-detail-project">
                      {detail.namespace}
                    </DescriptionListDescription>
                  </DescriptionListGroup>
                  <DescriptionListGroup>
                    <DescriptionListTerm>Configurations</DescriptionListTerm>
                    <DescriptionListDescription data-testid="guardrails-server-detail-configurations">
                      {detail.configs.length === 0
                        ? 'No configurations hosted'
                        : `${detail.configs.length} hosted`}
                    </DescriptionListDescription>
                  </DescriptionListGroup>
                  <DescriptionListGroup>
                    <DescriptionListTerm>Usage mode</DescriptionListTerm>
                    <DescriptionListDescription data-testid="guardrails-server-detail-usage">
                      {detail.integrationMode === 'direct'
                        ? 'Direct'
                        : detail.integrationMode === 'gateway'
                          ? 'AI Gateway'
                          : '—'}
                    </DescriptionListDescription>
                  </DescriptionListGroup>
                  <DescriptionListGroup>
                    <DescriptionListTerm>Configuration references</DescriptionListTerm>
                    <DescriptionListDescription data-testid="guardrails-server-detail-references">
                      {configurationReferences.length > 0 ? (
                        configurationReferences
                      ) : (
                        <span className="pf-v6-u-color-200">None</span>
                      )}
                    </DescriptionListDescription>
                  </DescriptionListGroup>
                  <DescriptionListGroup>
                    <DescriptionListTerm>AI asset endpoints</DescriptionListTerm>
                    <DescriptionListDescription data-testid="guardrails-server-detail-endpoint">
                      {detail.endpoint ?? '—'}
                    </DescriptionListDescription>
                  </DescriptionListGroup>
                  <DescriptionListGroup>
                    <DescriptionListTerm>Creation date</DescriptionListTerm>
                    <DescriptionListDescription data-testid="guardrails-server-detail-created">
                      {formatDate(detail.createdAt)}
                    </DescriptionListDescription>
                  </DescriptionListGroup>
                </DescriptionList>
              </CardBody>
            </Card>
          </Tab>
          <Tab
            eventKey={CONFIGURATION_TAB}
            title={<TabTitleText>Configurations</TabTitleText>}
            data-testid="guardrails-server-detail-configuration-tab"
          >
            {detail.aiGatewayMode && (
              <Alert
                variant="info"
                isInline
                className="pf-v6-u-mb-md"
                title="AI Gateway managed deployment"
                data-testid="guardrails-server-gateway-managed"
              >
                This deployment runs in AI Gateway mode: the operator places its workloads in the AI
                Gateway infra namespace and manages the configuration copies there. Adding or
                removing configurations is not available; delete and recreate the deployment to
                change them.
              </Alert>
            )}
            {!detail.aiGatewayMode && (
              <Toolbar data-testid="guardrails-server-configs-toolbar">
                <ToolbarContent>
                  <ToolbarItem>
                    <Button
                      variant="secondary"
                      icon={<PlusCircleIcon />}
                      onClick={() => setAttachTarget({ serverName: detail.name })}
                      data-testid="guardrails-server-detail-add-config-button"
                    >
                      Add configuration
                    </Button>
                  </ToolbarItem>
                </ToolbarContent>
              </Toolbar>
            )}
            <Table
              aria-label="Server guardrail configurations"
              data-testid="guardrails-server-configs-table"
            >
              <Thead>
                <Tr>
                  <Th>Configuration</Th>
                  <Th>Template</Th>
                  <Th>Model</Th>
                  <Th>Status</Th>
                  <Th>Actions</Th>
                </Tr>
              </Thead>
              <Tbody>
                {detail.configs.map((config) => (
                  <Tr
                    key={config.configId}
                    data-testid={`guardrails-server-config-row-${config.configId}`}
                  >
                    <Td dataLabel="Configuration">
                      {config.configId}
                      {config.default && (
                        <Label
                          color="teal"
                          className="pf-v6-u-ml-sm"
                          isCompact
                          data-testid={`guardrails-config-default-${config.configId}`}
                        >
                          default
                        </Label>
                      )}
                    </Td>
                    <Td dataLabel="Template">
                      {config.templateName ? getTemplateDisplayName(config.templateName) : '—'}
                    </Td>
                    <Td dataLabel="Model">
                      {config.mainModel ??
                        (config.checksOnly
                          ? 'Checks only'
                          : config.modelWired
                            ? 'Server-wide model'
                            : 'None')}
                    </Td>
                    <Td dataLabel="Status">{config.found ? 'Ready' : 'Missing configuration'}</Td>
                    <Td isActionCell>
                      <ActionsColumn
                        items={[
                          ...(config.found
                            ? [
                                {
                                  title: (
                                    <span data-testid={`guardrails-config-test-${config.configId}`}>
                                      Test
                                    </span>
                                  ),
                                  onClick: () => setTestConfig(config),
                                },
                              ]
                            : []),
                          // AI Gateway deployments are managed by the
                          // gateway; configurations cannot be changed.
                          ...(detail.dashboardManaged && !detail.aiGatewayMode
                            ? [
                                ...(config.default
                                  ? []
                                  : [
                                      {
                                        title: (
                                          <span
                                            data-testid={`guardrails-config-set-default-${config.configId}`}
                                          >
                                            Set as default
                                          </span>
                                        ),
                                        onClick: () => void onSetDefault(config),
                                      },
                                    ]),
                                {
                                  title: (
                                    <span
                                      data-testid={`guardrails-config-remove-${config.configId}`}
                                    >
                                      Remove
                                    </span>
                                  ),
                                  onClick: () => void onConfigRemoved(config),
                                },
                              ]
                            : []),
                        ]}
                        actionsToggle={({ toggleRef, onToggle, isOpen }) => (
                          <MenuToggle
                            ref={toggleRef}
                            aria-label={`${config.configId} actions`}
                            onClick={(event) => onToggle(event)}
                            isExpanded={isOpen}
                            variant="plain"
                            icon={<RhUiEllipsisVerticalFillIcon />}
                            data-testid={`guardrails-config-actions-${config.configId}`}
                          />
                        )}
                      />
                    </Td>
                  </Tr>
                ))}
                {detail.configs.length === 0 && (
                  <Tr>
                    <Td colSpan={5}>No configurations hosted on this server.</Td>
                  </Tr>
                )}
              </Tbody>
            </Table>
          </Tab>
          <Tab
            eventKey={EVALUATIONS_TAB}
            title={<TabTitleText>Evaluations</TabTitleText>}
            data-testid="guardrails-server-detail-evaluations-tab"
          >
            <EmptyState
              variant={EmptyStateVariant.sm}
              data-testid="guardrails-server-evaluations-empty"
            >
              <Title headingLevel="h3" size="lg">
                No evaluations yet
              </Title>
              <EmptyStateBody>
                Evaluation results for guardrails hosted on this server will appear here.
              </EmptyStateBody>
            </EmptyState>
          </Tab>
        </Tabs>
      </ApplicationsPage>
      <TestGuardrailModal
        namespace={namespace}
        serverName={detail.name}
        config={testConfig}
        onClose={() => setTestConfig(null)}
      />
      <AttachConfigurationModal
        target={attachTarget}
        namespace={namespace}
        configurations={configurations}
        servers={servers}
        onClose={() => setAttachTarget(null)}
        onAttached={() => {
          setAttachTarget(null);
          refreshServer();
          refreshServers();
          refreshConfigurations();
        }}
      />
      <DeleteServerModal
        server={deleteServer}
        onClose={() => setDeleteServer(null)}
        onDeleted={() => {
          setDeleteServer(null);
          navigate(guardrailsTabRoute('servers'));
        }}
      />
    </>
  );
};

export default ServerDetailPage;
