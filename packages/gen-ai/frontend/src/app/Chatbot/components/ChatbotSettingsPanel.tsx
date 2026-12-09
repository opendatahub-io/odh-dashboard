import { useTrackEvent } from '@odh-dashboard/analytics/react';
import * as React from 'react';
import {
  Alert,
  AlertActionCloseButton,
  AlertGroup,
  Button,
  DrawerActions,
  DrawerCloseButton,
  DrawerHead,
  DrawerPanelContent,
  DrawerPanelBody,
  Flex,
  FlexItem,
  Icon,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  Popover,
  Tab,
  Tabs,
  Title,
  ToggleGroup,
  ToggleGroupItem,
  Tooltip,
} from '@patternfly/react-core';
import {
  ExclamationTriangleIcon,
  OutlinedQuestionCircleIcon,
  RhUiAiModelIcon,
  RhUiMcpServerIcon,
  RhUiSecurityIcon,
  RhUiStorageDomainIcon,
  RhUiTaskIcon,
} from '@patternfly/react-icons';
import { useFeatureFlag } from '@openshift/dynamic-plugin-sdk';
import useIsProfileDirty from '~/app/agentProfile/useIsProfileDirty';
import RhUiUploadIcon from '~/app/images/icons/RhUiUploadIcon';
import { AGENT_CONFIG_MANAGEMENT } from '~/odh/extensions';
import {
  useChatbotConfigStore,
  selectSystemInstruction,
  selectTemperature,
  selectStreamingEnabled,
  selectSelectedModel,
  selectSelectedSubscription,
  selectConfigIds,
  DEFAULT_CONFIG_ID,
} from '~/app/Chatbot/store';
import { PLAYGROUND_AGENT_EVENTS } from '~/app/tracking/playgroundAgentTrackingConstants';
import { ALERT_TIMEOUT_MS } from '~/app/Chatbot/const';
import { UseSourceManagementReturn } from '~/app/Chatbot/hooks/useSourceManagement';
import { UseFileManagementReturn } from '~/app/Chatbot/hooks/useFileManagement';
import useGuardrailsEnabled from '~/app/Chatbot/hooks/useGuardrailsEnabled';
import { MCPServerFromAPI, TokenInfo } from '~/app/types';
import { ServerStatusInfo } from '~/app/hooks/useMCPServerStatuses';
import {
  ModelTabContent,
  PromptTabContent,
  KnowledgeTabContent,
  MCPTabContent,
  GuardrailsTabContent,
} from './settingsPanelTabs';

interface ChatbotSettingsPanelProps {
  configId?: string;
  alerts: {
    uploadSuccessAlert: React.ReactElement | undefined;
    deleteSuccessAlert: React.ReactElement | undefined;
    errorAlert: React.ReactElement | undefined;
  };
  sourceManagement: UseSourceManagementReturn;
  fileManagement: UseFileManagementReturn;
  initialServerStatuses?: Map<string, ServerStatusInfo>;
  mcpServers: MCPServerFromAPI[];
  mcpServersLoaded: boolean;
  mcpServersLoadError?: Error | null;
  mcpRegistryAvailable?: boolean;
  mcpServerTokens: Map<string, TokenInfo>;
  onMcpServerTokensChange: (tokens: Map<string, TokenInfo>) => void;
  onMcpMissingAuthServersChange?: (serverNames: string[]) => void;
  checkMcpServerStatus: (serverUrl: string, mcpBearerToken?: string) => Promise<ServerStatusInfo>;
  // Guardrails props
  onCloseClick?: () => void;
  onActiveConfigChange?: (configId: string) => void;
  onLoad?: () => void;
  onSave?: () => void;
  onSaveAs?: () => void;
  onResetToLastSaved?: () => void;
  isDefaultConfigDirty?: boolean;
  onRevertToDefaults?: (configId: string) => void;
  /** Whether the drawer is in overlay mode (compare mode) - affects background styling */
  isOverlay?: boolean;
  defaultActiveTabKey?: string | number;
  /** Controlled active tab key — when provided, overrides internal state */
  activeTabKey?: string | number;
  onActiveTabKeyChange?: (key: string | number) => void;
}

const SETTINGS_PANEL_WIDTH = 'chatbot-settings-panel-width';
const DEFAULT_WIDTH = '550px';
const AUTO_CLOSE_WIDTH_THRESHOLD = 150;
const COMPACT_TABS_WIDTH_THRESHOLD = 440;
const MCP_TOOLS_WARNING_TEXT = 'Performance may be degraded with more than 40 active tools';
const MCP_TOOLS_WARNING_ICON = (
  <Icon status="warning" data-testid="mcp-tools-warning-icon">
    <ExclamationTriangleIcon />
  </Icon>
);

const renderTabTitle = (
  areTabsCompact: boolean,
  label: string,
  icon: React.ReactNode,
  status?: React.ReactNode,
) => (
  <Flex
    direction={{ default: areTabsCompact ? 'row' : 'column' }}
    alignItems={{ default: 'alignItemsCenter' }}
    justifyContent={{ default: 'justifyContentCenter' }}
    gap={{ default: areTabsCompact ? 'gapXs' : 'gapNone' }}
  >
    <FlexItem>{icon}</FlexItem>
    {!areTabsCompact && (
      <FlexItem>
        <Flex alignItems={{ default: 'alignItemsCenter' }} gap={{ default: 'gapXs' }}>
          <FlexItem>{label}</FlexItem>
          {status && <FlexItem>{status}</FlexItem>}
        </Flex>
      </FlexItem>
    )}
    {areTabsCompact && status && <FlexItem>{status}</FlexItem>}
  </Flex>
);

const ChatbotSettingsPanel: React.FunctionComponent<ChatbotSettingsPanelProps> = ({
  configId = DEFAULT_CONFIG_ID,
  alerts,
  sourceManagement,
  fileManagement,
  initialServerStatuses,
  mcpServers,
  mcpServersLoaded,
  mcpServersLoadError,
  mcpRegistryAvailable,
  mcpServerTokens,
  onMcpServerTokensChange,
  onMcpMissingAuthServersChange,
  checkMcpServerStatus,
  onCloseClick,
  onActiveConfigChange,
  isOverlay = false,
  defaultActiveTabKey,
  activeTabKey: activeTabKeyProp,
  onActiveTabKeyChange,
  onLoad,
  onSave,
  onSaveAs,
  onResetToLastSaved,
  isDefaultConfigDirty = false,
  onRevertToDefaults,
}) => {
  const trackEvent = useTrackEvent();
  const [showMcpToolsWarning, setShowMcpToolsWarning] = React.useState(false);
  const [, setActiveToolsCount] = React.useState(0);
  const [showResetModal, setShowResetModal] = React.useState(false);
  const [showRevertedAlert, setShowRevertedAlert] = React.useState(false);
  const isProfileDirty = useIsProfileDirty(configId, mcpServers);

  const isGuardrailsFeatureEnabled = useGuardrailsEnabled();
  const [agentConfigManagementEnabled] = useFeatureFlag(AGENT_CONFIG_MANAGEMENT);
  const profileApplied = useChatbotConfigStore((s) => s.profileApplied);
  const loadedProfileId = useChatbotConfigStore((s) => s.loadedProfileId);
  const loadedProfileWarnings = useChatbotConfigStore((s) => s.loadedProfileWarnings);
  const hasWarnings = !!loadedProfileWarnings?.length;

  // Loading an agent profile supersedes the revert — drop the stale toast
  React.useEffect(() => {
    if (profileApplied) {
      setShowRevertedAlert(false);
    }
  }, [profileApplied]);

  const configIds = useChatbotConfigStore(selectConfigIds);
  const isCompareMode = configIds.length > 1;
  // In compare mode the save actions stay hidden, but Revert remains available for the
  // active pane — the footer shows whenever it has any content
  const showFooterActions =
    agentConfigManagementEnabled &&
    (!isCompareMode || (!profileApplied && isDefaultConfigDirty && onRevertToDefaults));

  // Consume store directly using configId (controlled by parent)
  const systemInstruction = useChatbotConfigStore(selectSystemInstruction(configId));
  const temperature = useChatbotConfigStore(selectTemperature(configId));
  const isStreamingEnabled = useChatbotConfigStore(selectStreamingEnabled(configId));
  const selectedModel = useChatbotConfigStore(selectSelectedModel(configId));
  const selectedSubscription = useChatbotConfigStore(selectSelectedSubscription(configId));

  // Get updater functions from store
  const updateSystemInstruction = useChatbotConfigStore((state) => state.updateSystemInstruction);
  const updateTemperature = useChatbotConfigStore((state) => state.updateTemperature);
  const updateStreamingEnabled = useChatbotConfigStore((state) => state.updateStreamingEnabled);
  const updateSelectedModel = useChatbotConfigStore((state) => state.updateSelectedModel);
  const updateSelectedSubscription = useChatbotConfigStore(
    (state) => state.updateSelectedSubscription,
  );

  // Create callback handlers that include configId
  const handleSystemInstructionChange = React.useCallback(
    (value: string) => {
      updateSystemInstruction(configId, value);
    },
    [configId, updateSystemInstruction],
  );

  const handleTemperatureChange = React.useCallback(
    (value: number) => {
      updateTemperature(configId, value);
    },
    [configId, updateTemperature],
  );

  const handleStreamingToggle = React.useCallback(
    (enabled: boolean) => {
      updateStreamingEnabled(configId, enabled);
    },
    [configId, updateStreamingEnabled],
  );

  const handleModelChange = React.useCallback(
    (model: string) => {
      updateSelectedModel(configId, model);
    },
    [configId, updateSelectedModel],
  );

  const handleSubscriptionChange = React.useCallback(
    (subscription: string) => {
      updateSelectedSubscription(configId, subscription);
    },
    [configId, updateSelectedSubscription],
  );

  // Panel width state with session storage persistence
  const [panelWidth, setPanelWidth] = React.useState<string>(() => {
    const storedWidth = sessionStorage.getItem(SETTINGS_PANEL_WIDTH);
    return storedWidth || DEFAULT_WIDTH;
  });
  const tabsContainerRef = React.useRef<HTMLDivElement>(null);
  const promptTabRef = React.useRef<HTMLButtonElement>(null);
  const shouldFocusPromptTabRef = React.useRef(false);
  const [areTabsCompact, setAreTabsCompact] = React.useState(
    Number.parseFloat(panelWidth) < COMPACT_TABS_WIDTH_THRESHOLD,
  );
  // Key to force DrawerPanelContent remount when auto-closing, so it resets to defaultSize
  const [panelSizeKey, setPanelSizeKey] = React.useState(0);

  React.useEffect(() => {
    const tabsContainer = tabsContainerRef.current;
    if (!tabsContainer) {
      return undefined;
    }
    const observer = new ResizeObserver(([entry]) => {
      setAreTabsCompact(entry.contentRect.width < COMPACT_TABS_WIDTH_THRESHOLD);
    });
    observer.observe(tabsContainer);
    return () => observer.disconnect();
  }, [panelSizeKey]);

  // Tracks the last resize width so the auto-close logic only fires once per
  // threshold crossing, instead of on every resize callback while below it.
  const lastWidthRef = React.useRef<number>(AUTO_CLOSE_WIDTH_THRESHOLD);

  const handlePanelResize = (
    _event: MouseEvent | TouchEvent | React.KeyboardEvent<Element>,
    width: number,
  ) => {
    const wasAboveThreshold = lastWidthRef.current >= AUTO_CLOSE_WIDTH_THRESHOLD;
    lastWidthRef.current = width;

    if (width < AUTO_CLOSE_WIDTH_THRESHOLD) {
      if (wasAboveThreshold) {
        setPanelWidth(DEFAULT_WIDTH);
        sessionStorage.setItem(SETTINGS_PANEL_WIDTH, DEFAULT_WIDTH);
        setPanelSizeKey((k) => k + 1);
        onCloseClick?.();
      }
      return;
    }
    const newWidth = `${width}px`;
    setPanelWidth(newWidth);
    sessionStorage.setItem(SETTINGS_PANEL_WIDTH, newWidth);
  };

  // Tab state — controlled when activeTabKeyProp is provided, otherwise internal
  const [activeTabKeyInternal, setActiveTabKeyInternal] = React.useState<string | number>(
    defaultActiveTabKey ?? 0,
  );
  const rawActiveTabKey = activeTabKeyProp ?? activeTabKeyInternal;
  // Tabs below only ever compare/select against numeric indices, so string keys
  // (e.g. "1") must be normalized here or they'd silently deselect every tab.
  const parsedActiveTabKey =
    typeof rawActiveTabKey === 'string' ? Number(rawActiveTabKey) : rawActiveTabKey;
  // The Guardrails tab (eventKey 4) is unmounted when its feature is disabled — clamp
  // out-of-range keys so every panel is not left hidden at once.
  const maxTabKey = isGuardrailsFeatureEnabled ? 4 : 3;
  const activeTabKey = Math.min(
    Number.isInteger(parsedActiveTabKey) ? parsedActiveTabKey : 0,
    maxTabKey,
  );

  React.useEffect(() => {
    if (activeTabKey === 1 && shouldFocusPromptTabRef.current) {
      shouldFocusPromptTabRef.current = false;
      // PatternFly restores focus when the popover unmounts, before this effect runs.
      promptTabRef.current?.focus();
    }
  }, [activeTabKey]);

  const handleTabSelect = (tabIndex: string | number) => {
    // Only update internal state when uncontrolled so it doesn't diverge from the prop
    if (activeTabKeyProp === undefined) {
      setActiveTabKeyInternal(tabIndex);
    }
    onActiveTabKeyChange?.(tabIndex);
  };

  // Overlay drawer (compare mode) needs explicit background color
  const panelStyle: React.CSSProperties | undefined = isOverlay
    ? {
        backgroundColor: 'var(--pf-t--global--background--color--primary--default)',
        overflow: 'hidden',
      }
    : undefined;

  // In compact mode the tab tooltip carries both the MCP label and the warning text; the
  // warning icon keeps its own tooltip only in wide mode so the two triggers never nest.
  const mcpToolsWarningStatus = showMcpToolsWarning ? (
    areTabsCompact ? (
      MCP_TOOLS_WARNING_ICON
    ) : (
      <Tooltip content={MCP_TOOLS_WARNING_TEXT}>{MCP_TOOLS_WARNING_ICON}</Tooltip>
    )
  ) : undefined;

  return (
    <DrawerPanelContent
      key={panelSizeKey}
      isResizable
      defaultSize={panelWidth}
      minSize="300px"
      onResize={handlePanelResize}
      style={panelStyle}
    >
      <DrawerHead>
        {configIds.length === 1 ? (
          <Flex alignItems={{ default: 'alignItemsCenter' }} gap={{ default: 'gapSm' }}>
            <FlexItem>
              <Title headingLevel="h4" size="md" data-testid="chatbot-settings-panel-header">
                Settings
              </Title>
            </FlexItem>
            {agentConfigManagementEnabled && (
              <FlexItem>
                <Popover
                  headerContent="Settings"
                  bodyContent="Changes apply to this chat as you make them. Save an agent to keep your configuration."
                >
                  <Button
                    variant="plain"
                    aria-label="Settings information"
                    icon={<OutlinedQuestionCircleIcon />}
                    data-testid="settings-info-button"
                  />
                </Popover>
              </FlexItem>
            )}
          </Flex>
        ) : (
          <ToggleGroup
            aria-label="Chat configuration selector"
            data-testid="chatbot-config-switcher"
          >
            {configIds.map((id, index) => (
              <ToggleGroupItem
                key={id}
                text={`Chat ${index + 1}`}
                isSelected={id === configId}
                onChange={() => onActiveConfigChange?.(id)}
                data-testid={`chatbot-config-tab-${index + 1}`}
              />
            ))}
          </ToggleGroup>
        )}
        <DrawerActions
          className="pf-v6-u-align-self-center pf-v6-u-align-items-center pf-v6-u-mt-0"
          style={{ gap: 'var(--pf-t--global--spacer--sm)' }}
        >
          {agentConfigManagementEnabled && !isCompareMode && (
            <Button
              variant="secondary"
              icon={<RhUiUploadIcon />}
              onClick={onLoad}
              data-testid="settings-panel-load-button"
            >
              Load agent
            </Button>
          )}
          <DrawerCloseButton onClick={() => onCloseClick?.()} aria-label="Close settings panel" />
        </DrawerActions>
      </DrawerHead>
      <DrawerPanelBody
        style={{ flexGrow: 1, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}
      >
        <div ref={tabsContainerRef}>
          <Tabs
            isFilled
            activeKey={activeTabKey}
            onSelect={(_, key) => handleTabSelect(key)}
            aria-label="Chatbot settings page tabs"
            data-testid="chatbot-settings-page-tabs"
          >
            <Tab
              eventKey={0}
              tabContentId="chatbot-settings-page-tab-content-model"
              title={renderTabTitle(areTabsCompact, 'Model', <RhUiAiModelIcon />)}
              aria-label="Model"
              tooltip={areTabsCompact ? <Tooltip content="Model" /> : undefined}
              data-testid="chatbot-settings-page-tab-model"
            />
            <Tab
              ref={promptTabRef}
              eventKey={1}
              tabContentId="chatbot-settings-page-tab-content-prompt"
              title={renderTabTitle(areTabsCompact, 'Prompt', <RhUiTaskIcon />)}
              aria-label="Prompt"
              tooltip={areTabsCompact ? <Tooltip content="Prompt" /> : undefined}
              data-testid="chatbot-settings-page-tab-prompt"
            />
            <Tab
              eventKey={2}
              tabContentId="chatbot-settings-page-tab-content-knowledge"
              title={renderTabTitle(areTabsCompact, 'RAG', <RhUiStorageDomainIcon />)}
              aria-label="RAG"
              tooltip={areTabsCompact ? <Tooltip content="RAG" /> : undefined}
              data-testid="chatbot-settings-page-tab-knowledge"
            />
            <Tab
              eventKey={3}
              tabContentId="chatbot-settings-page-tab-content-mcp"
              title={renderTabTitle(
                areTabsCompact,
                'MCP',
                <RhUiMcpServerIcon />,
                mcpToolsWarningStatus,
              )}
              aria-label="MCP"
              tooltip={
                areTabsCompact ? (
                  <Tooltip
                    content={showMcpToolsWarning ? `MCP: ${MCP_TOOLS_WARNING_TEXT}` : 'MCP'}
                  />
                ) : undefined
              }
              data-testid="chatbot-settings-page-tab-mcp"
            />
            {isGuardrailsFeatureEnabled && (
              <Tab
                eventKey={4}
                tabContentId="chatbot-settings-page-tab-content-guardrails"
                title={renderTabTitle(areTabsCompact, 'Guardrails', <RhUiSecurityIcon />)}
                aria-label="Guardrails"
                tooltip={areTabsCompact ? <Tooltip content="Guardrails" /> : undefined}
                data-testid="chatbot-settings-page-tab-guardrails"
              />
            )}
          </Tabs>
        </div>

        {/* Keep all tab content mounted to preserve lifecycle state (data fetches, etc.)
           and toggle visibility via an inline `display: none` (NOT the `pf-v6-u-display-none`
           utility class — that class's CSS ships in @patternfly/patternfly's utilities bundle,
           which is only imported by the top-level dashboard shell, not by this package's own
           standalone build/dev-server used by Cypress. Without that import the class is a no-op,
           so every panel rendered stacked and visible at once, which is what was clipping
           essentially-random content depending on total stacked height).
           flex/minHeight/overflow let the active panel grow to fill the remaining space in
           DrawerPanelBody's flex column and scroll internally, instead of being clipped by
           its overflow:hidden (minHeight: 0 is required so the flex item can actually shrink
           below its content's natural size and hand scrolling to the inner overflow: auto).
           The Flex component supplies the column layout; the remaining inline styles have
           no PatternFly prop equivalents. */}
        <Flex
          direction={{ default: 'column' }}
          id="chatbot-settings-page-tab-content-model"
          role="tabpanel"
          tabIndex={activeTabKey === 0 ? 0 : -1}
          aria-label="Model settings"
          style={{
            display: activeTabKey !== 0 ? 'none' : undefined,
            flex: '1 1 auto',
            minHeight: 0,
            overflow: 'auto',
          }}
          data-testid="chatbot-settings-page-tab-content-model"
        >
          <ModelTabContent
            configId={configId}
            temperature={temperature}
            onTemperatureChange={handleTemperatureChange}
            isStreamingEnabled={isStreamingEnabled}
            onStreamingToggle={handleStreamingToggle}
            selectedModel={selectedModel}
            onModelChange={handleModelChange}
            selectedSubscription={selectedSubscription}
            onSubscriptionChange={handleSubscriptionChange}
          />
        </Flex>
        <Flex
          direction={{ default: 'column' }}
          id="chatbot-settings-page-tab-content-prompt"
          role="tabpanel"
          tabIndex={activeTabKey === 1 ? 0 : -1}
          aria-label="Prompt settings"
          style={{
            display: activeTabKey !== 1 ? 'none' : undefined,
            flex: '1 1 auto',
            minHeight: 0,
            overflow: 'auto',
          }}
          data-testid="chatbot-settings-page-tab-content-prompt"
        >
          <PromptTabContent
            configId={configId}
            systemInstruction={systemInstruction}
            onSystemInstructionChange={handleSystemInstructionChange}
          />
        </Flex>
        <Flex
          direction={{ default: 'column' }}
          id="chatbot-settings-page-tab-content-knowledge"
          role="tabpanel"
          tabIndex={activeTabKey === 2 ? 0 : -1}
          aria-label="RAG settings"
          style={{
            display: activeTabKey !== 2 ? 'none' : undefined,
            flex: '1 1 auto',
            minHeight: 0,
            overflow: 'auto',
          }}
          data-testid="chatbot-settings-page-tab-content-knowledge"
        >
          <KnowledgeTabContent
            configId={configId}
            onNavigateToPrompt={() => {
              shouldFocusPromptTabRef.current = activeTabKey !== 1;
              handleTabSelect(1);
            }}
            sourceManagement={sourceManagement}
            fileManagement={fileManagement}
            alerts={alerts}
          />
        </Flex>
        <Flex
          direction={{ default: 'column' }}
          id="chatbot-settings-page-tab-content-mcp"
          role="tabpanel"
          tabIndex={activeTabKey === 3 ? 0 : -1}
          aria-label="MCP settings"
          style={{
            display: activeTabKey !== 3 ? 'none' : undefined,
            flex: '1 1 auto',
            minHeight: 0,
            overflow: 'auto',
          }}
          data-testid="chatbot-settings-page-tab-content-mcp"
        >
          <MCPTabContent
            configId={configId}
            mcpServers={mcpServers}
            mcpServersLoaded={mcpServersLoaded}
            mcpServersLoadError={mcpServersLoadError}
            mcpRegistryAvailable={mcpRegistryAvailable}
            mcpServerTokens={mcpServerTokens}
            onMcpServerTokensChange={onMcpServerTokensChange}
            checkMcpServerStatus={checkMcpServerStatus}
            initialServerStatuses={initialServerStatuses}
            onActiveToolsCountChange={setActiveToolsCount}
            onToolsWarningChange={setShowMcpToolsWarning}
            onMissingAuthServersChange={onMcpMissingAuthServersChange}
          />
        </Flex>
        {isGuardrailsFeatureEnabled && (
          <Flex
            direction={{ default: 'column' }}
            id="chatbot-settings-page-tab-content-guardrails"
            role="tabpanel"
            tabIndex={activeTabKey === 4 ? 0 : -1}
            aria-label="Guardrails settings"
            style={{
              display: activeTabKey !== 4 ? 'none' : undefined,
              flex: '1 1 auto',
              minHeight: 0,
              overflow: 'auto',
            }}
            data-testid="chatbot-settings-page-tab-content-guardrails"
          >
            <GuardrailsTabContent configId={configId} />
          </Flex>
        )}
      </DrawerPanelBody>
      {showFooterActions && (
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: 'var(--pf-t--global--spacer--sm)',
            padding: 'var(--pf-t--global--spacer--md)',
            borderTop: '1px solid var(--pf-t--global--border--color--default)',
          }}
        >
          {!isCompareMode &&
            profileApplied &&
            (hasWarnings ? (
              <Tooltip
                content="You don't have permission to access every model, vector store, or prompt in this agent."
                trigger="mouseenter focus"
              >
                <Button variant="primary" isAriaDisabled data-testid="settings-panel-save-button">
                  Save
                </Button>
              </Tooltip>
            ) : (
              <Button variant="primary" onClick={onSave} data-testid="settings-panel-save-button">
                Save
              </Button>
            ))}
          {!isCompareMode && (
            <Button
              variant={profileApplied ? 'secondary' : 'primary'}
              onClick={() => {
                trackEvent(PLAYGROUND_AGENT_EVENTS.SAVE_COPY_SELECTED, {
                  agentID: loadedProfileId ?? '',
                  triggerContext: 'settings_drawer_button',
                });
                onSaveAs?.();
              }}
              data-testid="settings-panel-save-as-button"
            >
              Save as new agent
            </Button>
          )}
          {((profileApplied && isProfileDirty && onResetToLastSaved) ||
            (!profileApplied && isDefaultConfigDirty && onRevertToDefaults)) && (
            <Button
              variant="link"
              isDanger
              onClick={() => setShowResetModal(true)}
              data-testid="settings-panel-reset-button"
            >
              Revert
            </Button>
          )}
        </div>
      )}

      {showResetModal && (
        <Modal
          variant="small"
          isOpen
          onClose={() => setShowResetModal(false)}
          aria-labelledby="reset-agent-modal-title"
          data-testid="reset-agent-modal"
        >
          <ModalHeader
            title={profileApplied ? 'Revert to last saved agent?' : 'Revert to default settings?'}
            labelId="reset-agent-modal-title"
            titleIconVariant="warning"
          />
          <ModalBody>
            {profileApplied
              ? 'Your settings will return to the last saved version of this agent.'
              : 'Your settings will return to their default values.'}
          </ModalBody>
          <ModalFooter>
            <Button
              variant="primary"
              onClick={() => {
                if (profileApplied) {
                  onResetToLastSaved?.();
                } else {
                  onRevertToDefaults?.(configId);
                  setShowRevertedAlert(true);
                }
                setShowResetModal(false);
              }}
              data-testid="reset-agent-confirm-button"
            >
              Revert
            </Button>
            <Button variant="link" onClick={() => setShowResetModal(false)}>
              Cancel
            </Button>
          </ModalFooter>
        </Modal>
      )}
      {showRevertedAlert && (
        <AlertGroup isToast isLiveRegion>
          <Alert
            variant="info"
            title="Settings reverted to defaults"
            timeout={ALERT_TIMEOUT_MS}
            actionClose={<AlertActionCloseButton onClose={() => setShowRevertedAlert(false)} />}
            onTimeout={() => setShowRevertedAlert(false)}
            data-testid="settings-reverted-alert"
          />
        </AlertGroup>
      )}
    </DrawerPanelContent>
  );
};

export { ChatbotSettingsPanel };
