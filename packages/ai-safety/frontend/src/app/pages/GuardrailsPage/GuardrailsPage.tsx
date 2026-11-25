import React from 'react';
import {
  Drawer,
  DrawerContent,
  DrawerContentBody,
  Tab,
  Tabs,
  TabTitleText,
} from '@patternfly/react-core';
import { useNamespaceSelector } from 'mod-arch-core';
import ApplicationsPage from '~/app/components/ApplicationsPage';
import {
  useGuardrailConfigurations,
  useGuardrailServers,
  useGuardrailTemplates,
} from '~/app/hooks/useGuardrails';
import {
  GuardrailConfiguration,
  GuardrailServer,
  GuardrailServerConfig,
  GuardrailTemplate,
} from '~/app/types';
import { removeGuardrailServerConfig } from '~/app/api/guardrails';
import TemplatesTab from './TemplatesTab';
import ConfigurationsTab from './ConfigurationsTab';
import ConfigurationDrawerPanel from './ConfigurationDrawerPanel';
import ServersTab from './ServersTab';
import TemplateDrawerPanel from './TemplateDrawerPanel';
import ServerDrawerPanel from './ServerDrawerPanel';
import AddConfigurationModal from './AddConfigurationModal';
import AttachConfigurationModal, { AttachConfigurationTarget } from './AttachConfigurationModal';
import DeleteServerModal from './DeleteServerModal';
import TestGuardrailModal from './TestGuardrailModal';
import ManageTemplateModal, { ManageTemplateTarget } from './ManageTemplateModal';
import DeleteConfigurationModal from './DeleteConfigurationModal';
import NamespaceSelector from './NamespaceSelector';

const CATALOG_TAB = 0;
const CONFIGURATIONS_TAB = 1;
const SERVERS_TAB = 2;

const GuardrailsPage: React.FC = () => {
  const [activeTabKey, setActiveTabKey] = React.useState<string | number>(CATALOG_TAB);
  const [selectedTemplate, setSelectedTemplate] = React.useState<GuardrailTemplate | null>(null);
  const [selectedServer, setSelectedServer] = React.useState<string | null>(null);
  const [addConfigTemplate, setAddConfigTemplate] = React.useState<GuardrailTemplate | null>(null);
  const [deleteServer, setDeleteServer] = React.useState<GuardrailServer | null>(null);
  const [testConfig, setTestConfig] = React.useState<{
    namespace: string;
    serverName: string;
    config: GuardrailServerConfig;
  } | null>(null);
  const [removeConfig, setRemoveConfig] = React.useState<{
    serverName: string;
    config: GuardrailServerConfig;
  } | null>(null);
  const [manageTemplate, setManageTemplate] = React.useState<ManageTemplateTarget | null>(null);
  const [selectedConfiguration, setSelectedConfiguration] =
    React.useState<GuardrailConfiguration | null>(null);
  const [deleteConfiguration, setDeleteConfiguration] =
    React.useState<GuardrailConfiguration | null>(null);
  const [attachTarget, setAttachTarget] = React.useState<AttachConfigurationTarget | null>(null);

  // The selected namespace is persisted (last used) and restored on load,
  // falling back to the first accessible namespace — the same pattern the
  // EvalHub module uses.
  const {
    namespaces,
    namespacesLoaded,
    namespacesLoadError,
    preferredNamespace,
    updatePreferredNamespace,
  } = useNamespaceSelector({ storeLastNamespace: true });
  const namespace = preferredNamespace?.name ?? '';

  const [servers, serversLoaded, serversError, refreshServers] = useGuardrailServers(namespace);
  const [configurations, configurationsLoaded, configurationsError, refreshConfigurations] =
    useGuardrailConfigurations(namespace);
  const [templates, templatesLoaded, templatesError] = useGuardrailTemplates();

  const onTabSelect = React.useCallback((_event: React.MouseEvent, tabKey: string | number) => {
    setActiveTabKey(tabKey);
    // Clear the drawer selection when switching tabs so the panel does not
    // show content from the previous tab.
    setSelectedTemplate(null);
    setSelectedServer(null);
  }, []);

  const onNamespaceChange = React.useCallback(
    (nextNamespace: string) => {
      const match = namespaces.find((ns) => ns.name === nextNamespace);
      updatePreferredNamespace(match ?? { name: nextNamespace });
      setSelectedTemplate(null);
      setSelectedServer(null);
    },
    [namespaces, updatePreferredNamespace],
  );

  const onServerDeleted = React.useCallback(() => {
    setDeleteServer(null);
    setSelectedServer(null);
    refreshServers();
  }, [refreshServers]);

  const onConfigRemoved = React.useCallback(async () => {
    if (!removeConfig) {
      return;
    }
    try {
      await removeGuardrailServerConfig(
        '',
        namespace,
        removeConfig.serverName,
        removeConfig.config.configId,
      );
      setRemoveConfig(null);
      refreshServers();
    } catch {
      // Errors surface through the refresh; the action link is fire-and-forget.
      setRemoveConfig(null);
    }
  }, [removeConfig, namespace, refreshServers]);

  const onConfigurationCreated = React.useCallback(
    (createdNamespace: string) => {
      setAddConfigTemplate(null);
      const match = namespaces.find((ns) => ns.name === createdNamespace);
      updatePreferredNamespace(match ?? { name: createdNamespace });
      setSelectedTemplate(null);
      setSelectedServer(null);
      setActiveTabKey(CONFIGURATIONS_TAB);
      refreshConfigurations();
    },
    [namespaces, updatePreferredNamespace, refreshConfigurations],
  );

  const onConfigurationDeleted = React.useCallback(() => {
    setDeleteConfiguration(null);
    setSelectedConfiguration(null);
    refreshConfigurations();
  }, [refreshConfigurations]);

  const onConfigurationAttached = React.useCallback(
    (serverName: string) => {
      setAttachTarget(null);
      setSelectedConfiguration(null);
      setSelectedServer(serverName);
      setActiveTabKey(SERVERS_TAB);
      refreshServers();
      refreshConfigurations();
    },
    [refreshServers, refreshConfigurations],
  );

  const onConfigurationSaved = React.useCallback(
    (configuration: GuardrailConfiguration) => {
      setManageTemplate(null);
      refreshConfigurations();
      // The saved configuration appears in the configurations list.
      setSelectedConfiguration(configuration);
    },
    [refreshConfigurations],
  );

  const isTemplatesTab = activeTabKey === CATALOG_TAB;
  const isConfigurationsTab = activeTabKey === CONFIGURATIONS_TAB;
  const isDrawerExpanded = isTemplatesTab
    ? !!selectedTemplate
    : isConfigurationsTab
      ? !!selectedConfiguration
      : !!selectedServer;

  const panelContent = isTemplatesTab ? (
    <TemplateDrawerPanel
      template={selectedTemplate}
      onClose={() => setSelectedTemplate(null)}
      onEdit={(template) => setManageTemplate({ mode: 'edit', template })}
    />
  ) : isConfigurationsTab ? (
    <ConfigurationDrawerPanel
      namespace={namespace}
      configuration={selectedConfiguration}
      onClose={() => setSelectedConfiguration(null)}
      onEdit={(configuration) => setManageTemplate({ mode: 'edit', template: configuration })}
      onDelete={setDeleteConfiguration}
      onAttach={(configuration) => setAttachTarget({ configurationName: configuration.name })}
    />
  ) : (
    <ServerDrawerPanel
      namespace={namespace}
      name={selectedServer}
      onClose={() => setSelectedServer(null)}
      onTestConfig={(serverName, config) => setTestConfig({ namespace, serverName, config })}
      onRemoveConfig={() => onConfigRemoved()}
    />
  );

  return (
    <>
      <Drawer isExpanded={isDrawerExpanded}>
        <DrawerContent panelContent={panelContent}>
          <DrawerContentBody>
            <ApplicationsPage
              title="Guardrails"
              description="Browse guardrail configuration templates and monitor NeMo Guardrails deployments."
              headerAction={
                namespacesLoadError ? null : (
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
              <Tabs activeKey={activeTabKey} onSelect={onTabSelect} data-testid="guardrails-tabs">
                <Tab
                  eventKey={CATALOG_TAB}
                  title={<TabTitleText>Templates</TabTitleText>}
                  data-testid="guardrails-templates-tab"
                >
                  <TemplatesTab
                    templates={templates}
                    templatesLoaded={templatesLoaded}
                    templatesError={templatesError}
                    onSelect={setSelectedTemplate}
                    onAddConfiguration={setAddConfigTemplate}
                  />
                </Tab>
                <Tab
                  eventKey={CONFIGURATIONS_TAB}
                  title={<TabTitleText>Configurations</TabTitleText>}
                  data-testid="guardrails-configurations-tab"
                >
                  <ConfigurationsTab
                    configurations={configurations}
                    configurationsLoaded={configurationsLoaded}
                    configurationsError={configurationsError}
                    onUpload={() => setManageTemplate({ mode: 'create' })}
                    onSelect={setSelectedConfiguration}
                  />
                </Tab>
                <Tab
                  eventKey={SERVERS_TAB}
                  title={<TabTitleText>Servers</TabTitleText>}
                  data-testid="guardrails-servers-tab"
                >
                  <ServersTab
                    onSelect={setSelectedServer}
                    onDelete={setDeleteServer}
                    onCreateServer={() => setAttachTarget({})}
                    onAddConfiguration={(serverName) => setAttachTarget({ serverName })}
                    servers={servers}
                    serversLoaded={serversLoaded}
                    serversError={serversError}
                  />
                </Tab>
              </Tabs>
            </ApplicationsPage>
          </DrawerContentBody>
        </DrawerContent>
      </Drawer>
      <AddConfigurationModal
        template={addConfigTemplate}
        defaultNamespace={namespace}
        onClose={() => setAddConfigTemplate(null)}
        onCreated={onConfigurationCreated}
      />
      <DeleteServerModal
        server={deleteServer}
        onClose={() => setDeleteServer(null)}
        onDeleted={onServerDeleted}
      />
      <TestGuardrailModal
        namespace={testConfig?.namespace ?? ''}
        serverName={testConfig?.serverName ?? null}
        config={testConfig?.config ?? null}
        onClose={() => setTestConfig(null)}
      />
      <DeleteConfigurationModal
        configuration={deleteConfiguration}
        onClose={() => setDeleteConfiguration(null)}
        onDeleted={onConfigurationDeleted}
      />
      <AttachConfigurationModal
        target={attachTarget}
        namespace={namespace}
        configurations={configurations}
        servers={servers}
        onClose={() => setAttachTarget(null)}
        onAttached={onConfigurationAttached}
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
