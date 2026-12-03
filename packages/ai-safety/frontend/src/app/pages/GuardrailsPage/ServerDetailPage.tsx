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
  Tooltip,
} from '@patternfly/react-core';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import type { MenuToggleElement } from '@patternfly/react-core';
import { Table, Tbody, Td, Th, Thead, Tr } from '@patternfly/react-table';
import { useNamespaceSelector } from 'mod-arch-core';
import ApplicationsPage from '~/app/components/ApplicationsPage';
import {
  useGuardrailConfigurations,
  useGuardrailServer,
  useGuardrailServers,
} from '~/app/hooks/useGuardrails';
import { useCanGetGuardrailServer } from '~/app/hooks/useGuardrailsAccess';
import { formatDate, getTemplateDisplayName } from '~/app/utilities/guardrailsUtils';
import { guardrailsTabRoute } from '~/app/utilities/routes';
import { GuardrailServer, GuardrailServerConfig } from '~/app/types';
import AttachConfigurationModal, { AttachConfigurationTarget } from './AttachConfigurationModal';
import DeleteServerModal from './DeleteServerModal';
import TestGuardrailModal from './TestGuardrailModal';

const DETAILS_TAB = 0;
const CONFIGURATION_TAB = 1;
const EVALUATIONS_TAB = 2;

// How long after a mutation the CR status is trusted when it claims
// ready: the status lags the write while the operator starts the
// roll-out.
const ROLLOUT_LAG_MS = 8000;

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

  // A named-get access review gates the page before the resource request:
  // a user who cannot get NemoGuardrails sees a clear denial instead of a
  // request that fails after loading. In federated mode the review runs
  // through the host's checkAccess with the requester's token. The server
  // request is held until the review allows it, so a denied user never
  // triggers the backend read.
  const { isAllowed: canViewServer, loaded: serverAccessLoaded } = useCanGetGuardrailServer(
    namespace,
    name ?? null,
  );
  // The masthead actions are deliberately not permission-gated: the
  // modals they open run the name-aware review for this server and tell
  // the user there when the action is not permitted.
  const [isActionsOpen, setIsActionsOpen] = React.useState(false);
  const [detail, detailLoaded, detailError, refreshServer] = useGuardrailServer(
    namespace,
    serverAccessLoaded && canViewServer ? (name ?? null) : null,
  );
  const [servers, serversLoaded, serversError, refreshServers] = useGuardrailServers(namespace);
  const [configurations, , , refreshConfigurations] = useGuardrailConfigurations(namespace);

  const [attachTarget, setAttachTarget] = React.useState<AttachConfigurationTarget | null>(null);

  const tabParam = searchParams.get('tab');
  const activeTabKey =
    tabParam === 'configuration'
      ? CONFIGURATION_TAB
      : tabParam === 'evaluations'
        ? EVALUATIONS_TAB
        : DETAILS_TAB;

  // Set after any configuration mutation: the operator must roll the
  // deployment before the server is ready again, and the CR status lags
  // the mutation — poll until it reports ready. The timestamp keeps the
  // polling alive through the lag window where the stale status still
  // claims ready. Mutations made on the list pages carry the flag
  // through router state, so navigating here after an attach polls too
  // instead of trusting the lagged first response.
  const location = useLocation();
  const routerState: unknown = location.state;
  const [updatingSince, setUpdatingSince] = React.useState<number | null>(() =>
    typeof routerState === 'object' &&
    routerState !== null &&
    'justMutated' in routerState &&
    routerState.justMutated === true
      ? Date.now()
      : null,
  );
  const isUpdating = updatingSince !== null;
  const beginUpdating = React.useCallback(() => {
    setUpdatingSince(Date.now());
  }, []);
  const [testConfig, setTestConfig] = React.useState<GuardrailServerConfig | null>(null);
  const [deleteServer, setDeleteServer] = React.useState<GuardrailServer | null>(null);

  // Poll while the server is rolling out a change — either one this
  // page started (the updating flag) or one already in flight when the
  // page loaded (the CR reports not ready).
  // A Failed phase is terminal — the operator reports the deployment
  // could not roll out, and polling cannot change that.
  const rolloutFailed = !!detail && !detail.ready && detail.phase === 'Failed';
  const shouldPoll =
    isUpdating || (detailLoaded && !detailError && !!detail && !detail.ready && !rolloutFailed);
  React.useEffect(() => {
    if (!shouldPoll) {
      return undefined;
    }
    const timer = window.setInterval(() => {
      refreshServer();
    }, 2000);
    return () => window.clearInterval(timer);
  }, [shouldPoll, refreshServer]);

  // Stop polling once the server reports ready again — but only after
  // the lag window: the CR status briefly still claims ready right after
  // the mutation, before the operator starts the roll-out. A timer
  // covers the rest of the window: without it, a server that stays ready
  // (a no-op save) or returns to ready within the window never re-renders
  // past the deadline, and the updating flag — and the polling — stick
  // until the page is reloaded.
  React.useEffect(() => {
    if (updatingSince === null || !detailLoaded || !detail) {
      return undefined;
    }
    if (!detail.ready) {
      // A failed rollout is terminal — but only past the lag window (the
      // status may still describe the previous deployment right after
      // the mutation). Within the window a timer covers the remainder:
      // the effect's deps do not change while the status stays Failed,
      // so without it the deadline would pass unobserved.
      if (detail.phase === 'Failed') {
        const remaining = Math.max(0, updatingSince + ROLLOUT_LAG_MS - Date.now());
        const timer = window.setTimeout(() => setUpdatingSince(null), remaining);
        return () => window.clearTimeout(timer);
      }
      return undefined;
    }
    const remaining = Math.max(0, updatingSince + ROLLOUT_LAG_MS - Date.now());
    const timer = window.setTimeout(() => setUpdatingSince(null), remaining);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [updatingSince, detailLoaded, detail?.ready, detail?.phase]);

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

  const breadcrumb = (
    <Breadcrumb data-testid="guardrails-server-detail-breadcrumb">
      <BreadcrumbItem>
        <Link to={guardrailsTabRoute('servers')}>Servers</Link>
      </BreadcrumbItem>
      <BreadcrumbItem isActive>{name}</BreadcrumbItem>
    </Breadcrumb>
  );

  if (detailError) {
    // ApplicationsPage renders its own error state from loadError; with
    // loaded={false} the children (and this alert) never render.
    return (
      <ApplicationsPage
        title={name ?? ''}
        breadcrumb={breadcrumb}
        loaded={false}
        empty={false}
        loadError={detailError}
        errorMessage="Failed to load server"
      />
    );
  }

  if (serverAccessLoaded && !canViewServer) {
    return (
      <ApplicationsPage
        title={name ?? ''}
        breadcrumb={breadcrumb}
        loaded={false}
        empty={false}
        loadError={
          new Error(
            `You do not have permission to view guardrails servers in namespace ${namespace}.`,
          )
        }
        errorMessage="Access denied"
      />
    );
  }

  if (!serverAccessLoaded || !detailLoaded || !detail) {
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
      {config.configMaps.length > 0 && config.configMaps.join(', ') !== config.configId && (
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
            variant="primary"
            aria-label="Actions"
            className="pf-v6-u-flex-shrink-0"
            onClick={() => setIsActionsOpen(!isActionsOpen)}
            isExpanded={isActionsOpen}
            data-testid="guardrails-server-detail-actions-toggle"
          >
            Actions
          </MenuToggle>
        )}
      >
        <DropdownList>
          {!detail.aiGatewayMode && (
            <DropdownItem
              key="edit"
              onClick={() => {
                setIsActionsOpen(false);
                setAttachTarget({ serverName: detail.name });
              }}
            >
              <span data-testid="guardrails-server-detail-edit-action">Edit configurations</span>
            </DropdownItem>
          )}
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
                    <DescriptionListTerm>Status</DescriptionListTerm>
                    <DescriptionListDescription data-testid="guardrails-server-detail-status">
                      {rolloutFailed
                        ? detail.phase || 'Failed'
                        : isUpdating
                          ? 'Updating — rolling out configuration changes'
                          : detail.ready
                            ? detail.phase || 'Ready'
                            : detail.phase || 'Pending'}
                    </DescriptionListDescription>
                  </DescriptionListGroup>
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
                        : detail.configSourcesUnavailable
                          ? `${detail.configs.length} hosted (details unknown)`
                          : `${detail.configs.filter((config) => config.found).length} hosted${
                              detail.configs.some((config) => !config.found)
                                ? `, ${detail.configs.filter((config) => !config.found).length} missing`
                                : ''
                            }`}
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
            {detail.configs.some((config) => !config.found) && !detail.configSourcesUnavailable && (
              <Alert
                variant="warning"
                isInline
                className="pf-v6-u-mb-md"
                title="Missing configuration references"
                data-testid="guardrails-server-missing-configs"
              >
                This server references{' '}
                {detail.configs
                  .filter((config) => !config.found)
                  .map((config) => config.configId)
                  .join(', ')}
                . Their ConfigMaps no longer exist in the project, so those guardrails cannot load.
                Remove the stale references or re-create the configurations.
              </Alert>
            )}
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
            <Table
              aria-label="Server guardrail configurations"
              data-testid="guardrails-server-configs-table"
            >
              <Thead>
                <Tr>
                  <Th width={30}>Configuration</Th>
                  <Th width={20}>Template</Th>
                  <Th width={20}>Model</Th>
                  <Th width={15}>Status</Th>
                  <Th width={15}>Actions</Th>
                </Tr>
              </Thead>
              <Tbody>
                {detail.configs.map((config) => {
                  // A configuration whose rails call the main LLM with no
                  // model anywhere (neither its own nor the server's) can
                  // only fail the test with ModelNotWiredError — say so
                  // up front instead of offering a predictably failing
                  // action. Unavailable details cannot make this
                  // determination; leave the test available.
                  const modelMissing =
                    config.found &&
                    !config.checksOnly &&
                    !config.mainModel &&
                    !config.modelWired &&
                    !detail.modelEnvWired;
                  return (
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
                        {detail.configSourcesUnavailable
                          ? 'Unknown'
                          : (config.mainModel ??
                            (config.checksOnly
                              ? 'Checks only'
                              : config.modelWired
                                ? 'Server-wide model'
                                : 'None'))}
                      </Td>
                      <Td dataLabel="Status">
                        {detail.configSourcesUnavailable
                          ? 'Details unknown'
                          : !config.found
                            ? 'Missing configuration'
                            : rolloutFailed
                              ? detail.phase || 'Failed'
                              : isUpdating || !detail.ready
                                ? 'Rolling out'
                                : 'Ready'}
                      </Td>
                      <Td isActionCell>
                        {/* Unavailable source details are not a confirmed
                          missing configuration: a user who can get the
                          ConfigMap by name can still test it — the
                          backend enforces the read. */}
                        {(config.found || detail.configSourcesUnavailable) && (
                          <Tooltip
                            content={
                              modelMissing
                                ? 'This configuration needs a model and none is wired — attach a model before testing.'
                                : isUpdating || !detail.ready
                                  ? 'The server is rolling out configuration changes; testing is available once it is ready.'
                                  : 'Send a test message through this configuration.'
                            }
                          >
                            {/* Disabled buttons receive no pointer events, so
                              the tooltip needs a wrapper that does. */}
                            <span>
                              <Button
                                variant="link"
                                isInline
                                isDisabled={isUpdating || !detail.ready || modelMissing}
                                onClick={() => setTestConfig(config)}
                                data-testid={`guardrails-config-test-${config.configId}`}
                              >
                                Test
                              </Button>
                            </span>
                          </Tooltip>
                        )}
                      </Td>
                    </Tr>
                  );
                })}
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
        serversLoaded={serversLoaded}
        serversError={serversError}
        fixedServer={attachTarget?.serverName ? detail : undefined}
        onClose={() => setAttachTarget(null)}
        onAttached={() => {
          setAttachTarget(null);
          beginUpdating();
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
