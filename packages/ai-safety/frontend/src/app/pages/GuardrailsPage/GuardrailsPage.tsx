import React from 'react';
import { Tab, Tabs, TabTitleText } from '@patternfly/react-core';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { DeploymentMode, useModularArchContext } from 'mod-arch-core';
import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import { useGuardrailsNamespace } from '~/app/hooks/useGuardrailsNamespace';
import ApplicationsPage from '~/app/components/ApplicationsPage';
import {
  useGuardrailConfigurations,
  useGuardrailServers,
  useGuardrailTemplates,
} from '~/app/hooks/useGuardrails';
import { GuardrailConfiguration, GuardrailServer } from '~/app/types';
import { GuardrailsAccessProvider } from '~/app/context/GuardrailsAccessContext';
import {
  guardrailsCatalogDetailRoute,
  guardrailsConfigurationDetailRoute,
  guardrailsServerDetailRoute,
} from '~/app/utilities/routes';
import TemplatesTab from './TemplatesTab';
import ConfigurationsTab from './ConfigurationsTab';
import ServersTab from './ServersTab';
import AttachConfigurationModal, { AttachConfigurationTarget } from './AttachConfigurationModal';
import DeleteServerModal from './DeleteServerModal';
import ManageTemplateModal, { ManageTemplateTarget } from './ManageTemplateModal';
import DeleteConfigurationModal from './DeleteConfigurationModal';
import NamespaceSelector from './NamespaceSelector';

const CATALOG_TAB = 0;
const CONFIGURATIONS_TAB = 1;
const SERVERS_TAB = 2;

const TAB_PARAM_NAMES: Record<string | number, string> = {
  [CATALOG_TAB]: 'catalog',
  [CONFIGURATIONS_TAB]: 'configurations',
  [SERVERS_TAB]: 'servers',
};

const GuardrailsPage: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  // The active tab is URL-driven (?tab=) so detail-page breadcrumbs can
  // restore the tab the user came from.
  const tabParam = searchParams.get('tab');
  const activeTabKey =
    tabParam === 'configurations'
      ? CONFIGURATIONS_TAB
      : tabParam === 'servers'
        ? SERVERS_TAB
        : CATALOG_TAB;

  const [deleteServer, setDeleteServer] = React.useState<GuardrailServer | null>(null);

  // Optimistically hide servers deleted in this session until the
  // refreshed list confirms they're gone.
  const [manageTemplate, setManageTemplate] = React.useState<ManageTemplateTarget | null>(null);
  const [attachTarget, setAttachTarget] = React.useState<AttachConfigurationTarget | null>(null);
  const [deleteConfiguration, setDeleteConfiguration] =
    React.useState<GuardrailConfiguration | null>(null);

  const { config } = useModularArchContext();
  const enabled = useIsAreaAvailable(SupportedArea.UNIFIED_PROJECT_SELECTOR).status;
  const isUnifiedProjectSelectorEnabled =
    config.deploymentMode === DeploymentMode.Federated && enabled;
  const {
    namespaces,
    namespacesLoaded,
    namespacesLoadError,
    preferredNamespace,
    updatePreferredNamespace,
  } = useGuardrailsNamespace();
  // A ?namespace= query param deep-links the project (the detail pages'
  // return flow carries it); the selector's choice replaces it.
  const urlNamespace = searchParams.get('namespace') ?? '';
  const namespace = urlNamespace || preferredNamespace?.name || '';

  const [servers, serversLoaded, serversError, refreshServers] = useGuardrailServers(namespace);

  // Poll while any server is rolling out a change: the operator flips the
  // CR status away from Ready during reconciliation, and the list should
  // settle back on its own.
  const anyServerNotReady =
    serversLoaded && !serversError && servers.length > 0 && servers.some((server) => !server.ready);
  React.useEffect(() => {
    if (!anyServerNotReady) {
      return undefined;
    }
    const timer = window.setInterval(() => {
      refreshServers();
    }, 5000);
    return () => window.clearInterval(timer);
  }, [anyServerNotReady, refreshServers]);
  const [configurations, configurationsLoaded, configurationsError, refreshConfigurations] =
    useGuardrailConfigurations(namespace);
  const [templates, templatesLoaded, templatesError] = useGuardrailTemplates();

  const onTabSelect = React.useCallback(
    (_event: React.MouseEvent, tabKey: string | number) => {
      setSearchParams(
        (previous) => {
          const next = new URLSearchParams(previous);
          next.set('tab', TAB_PARAM_NAMES[tabKey] ?? 'catalog');
          return next;
        },
        { replace: true },
      );
    },
    [setSearchParams],
  );

  const onNamespaceChange = React.useCallback(
    (nextNamespace: string) => {
      const match = namespaces.find((ns) => ns.name === nextNamespace);
      updatePreferredNamespace(match ?? { name: nextNamespace });
      // The URL namespace was a deep link; the selector's choice
      // replaces it.
      if (searchParams.get('namespace')) {
        setSearchParams(
          (previous) => {
            const next = new URLSearchParams(previous);
            next.delete('namespace');
            return next;
          },
          { replace: true },
        );
      }
    },
    [namespaces, updatePreferredNamespace, searchParams, setSearchParams],
  );

  const onServerDeleted = React.useCallback(() => {
    setDeleteServer(null);
    refreshServers();
    // The deleted server's configurations become detached — their
    // attachment status must refresh too.
    refreshConfigurations();
  }, [refreshServers, refreshConfigurations]);

  const onConfigurationAttached = React.useCallback(
    (serverName: string) => {
      setAttachTarget(null);
      refreshServers();
      refreshConfigurations();
      // Land on the server's detail page. Carry the fact that a mutation
      // just happened: the CR status lags the write, so the detail page
      // must poll even if its first response still claims ready.
      navigate(guardrailsServerDetailRoute(serverName, namespace), {
        state: { justMutated: true },
      });
    },
    [refreshServers, refreshConfigurations, navigate, namespace],
  );

  const onConfigurationSaved = React.useCallback(() => {
    setManageTemplate(null);
    refreshConfigurations();
  }, [refreshConfigurations]);

  return (
    <>
      <ApplicationsPage
        title="Guardrails"
        description="Browse guardrail configuration templates and monitor NeMo Guardrails servers."
        headerAction={
          isUnifiedProjectSelectorEnabled || namespacesLoadError ? null : (
            <NamespaceSelector
              namespaces={namespaces}
              namespace={namespace}
              onChange={onNamespaceChange}
              loaded={namespacesLoaded}
            />
          )
        }
        loaded
        empty={false}
        provideChildrenPadding
        removeChildrenTopPadding
      >
        {/* The provider fires the namespace-scoped access reviews once per
            project (re-firing on project change) for the tabs and create
            controls below; name-aware checks run in the modals and detail
            pages when the corresponding functionality is exposed. */}
        <GuardrailsAccessProvider namespace={namespace}>
          <Tabs activeKey={activeTabKey} onSelect={onTabSelect} data-testid="guardrails-tabs">
            <Tab
              eventKey={CATALOG_TAB}
              title={<TabTitleText>Catalog</TabTitleText>}
              data-testid="guardrails-templates-tab"
            >
              <TemplatesTab
                templates={templates}
                templatesLoaded={templatesLoaded}
                templatesError={templatesError}
                onSelect={(template) => {
                  if (!template) {
                    return;
                  }
                  // A deep-linked project (URL) the user is viewing must
                  // remain the creation target on the catalog detail page:
                  // the detail page resolves the target from the preferred
                  // namespace, so persist the resolved project before
                  // navigating.
                  if (
                    !isUnifiedProjectSelectorEnabled &&
                    urlNamespace &&
                    urlNamespace !== preferredNamespace?.name
                  ) {
                    const match = namespaces.find((ns) => ns.name === urlNamespace);
                    updatePreferredNamespace(match ?? { name: urlNamespace });
                  }
                  navigate(guardrailsCatalogDetailRoute(template.name, template.namespace));
                }}
              />
            </Tab>
            <Tab
              eventKey={CONFIGURATIONS_TAB}
              title={<TabTitleText>Configurations</TabTitleText>}
              data-testid="guardrails-configurations-tab"
            >
              <ConfigurationsTab
                namespace={namespace}
                configurations={configurations}
                configurationsLoaded={configurationsLoaded}
                configurationsError={configurationsError}
                onUpload={() => setManageTemplate({ mode: 'create' })}
                onSelect={(configuration) =>
                  configuration &&
                  navigate(guardrailsConfigurationDetailRoute(configuration.name, namespace))
                }
                onEdit={(configuration) =>
                  setManageTemplate({ mode: 'edit', template: configuration })
                }
                onAttach={(configuration) =>
                  setAttachTarget({ configurationName: configuration.name })
                }
                onDelete={setDeleteConfiguration}
              />
            </Tab>
            <Tab
              eventKey={SERVERS_TAB}
              title={<TabTitleText>Servers</TabTitleText>}
              data-testid="guardrails-servers-tab"
            >
              <ServersTab
                onSelect={(serverName) =>
                  serverName && navigate(guardrailsServerDetailRoute(serverName, namespace))
                }
                onDelete={setDeleteServer}
                onCreateServer={() => setAttachTarget({})}
                onAddConfiguration={(serverName) => setAttachTarget({ serverName })}
                servers={servers}
                serversLoaded={serversLoaded}
                serversError={serversError}
              />
            </Tab>
          </Tabs>
        </GuardrailsAccessProvider>
      </ApplicationsPage>
      <DeleteServerModal
        server={deleteServer}
        onClose={() => setDeleteServer(null)}
        onDeleted={onServerDeleted}
      />
      <AttachConfigurationModal
        target={attachTarget}
        namespace={namespace}
        configurations={configurations}
        servers={servers}
        serversLoaded={serversLoaded}
        serversError={serversError}
        onClose={() => setAttachTarget(null)}
        onAttached={onConfigurationAttached}
      />
      <DeleteConfigurationModal
        configuration={deleteConfiguration}
        onClose={() => setDeleteConfiguration(null)}
        onDeleted={() => {
          setDeleteConfiguration(null);
          refreshConfigurations();
        }}
      />
      <ManageTemplateModal
        target={manageTemplate}
        defaultNamespace={namespace}
        onClose={() => setManageTemplate(null)}
        onSaved={onConfigurationSaved}
      />
    </>
  );
};

export default GuardrailsPage;
