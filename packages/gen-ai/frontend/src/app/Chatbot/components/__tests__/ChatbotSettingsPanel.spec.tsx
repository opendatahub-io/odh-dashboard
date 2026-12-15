import * as React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ChatbotSettingsPanel } from '~/app/Chatbot/components/ChatbotSettingsPanel';
import { UseSourceManagementReturn } from '~/app/Chatbot/hooks/useSourceManagement';
import { UseFileManagementReturn } from '~/app/Chatbot/hooks/useFileManagement';
import { useChatbotConfigStore, DEFAULT_CONFIG_ID } from '~/app/Chatbot/store';
import useGuardrailsEnabled from '~/app/Chatbot/hooks/useGuardrailsEnabled';

const SETTINGS_PANEL_WIDTH = 'chatbot-settings-panel-width';
const DEFAULT_WIDTH = '550px';

const mockResizeEvent = new Event('click');
let mockAgentConfigManagementEnabled = false;
let mockProfileDirty = false;
let mockResizeObserverCallback: ResizeObserverCallback = jest.fn();
const mockObserveTabs = jest.fn();

Object.defineProperty(window, 'ResizeObserver', {
  value: jest.fn().mockImplementation((callback: ResizeObserverCallback) => {
    mockResizeObserverCallback = callback;
    return { observe: mockObserveTabs, unobserve: jest.fn(), disconnect: jest.fn() };
  }),
});

// Track DrawerPanelContent defaultSize (must be prefixed with 'mock' for Jest)
let mockDrawerPanelDefaultSize: string | undefined;
let mockDrawerPanelStyle: React.CSSProperties | undefined;
let mockDrawerHeadStyle: React.CSSProperties | undefined;
let mockDrawerBodyStyle: React.CSSProperties | undefined;

jest.mock('@patternfly/react-core', () => {
  const actual = jest.requireActual('@patternfly/react-core');
  return {
    ...actual,
    DrawerPanelContent: ({
      children,
      onResize,
      defaultSize,
      style,
    }: {
      children: React.ReactNode;
      onResize?: (event: Event, width: number, id: string) => void;
      defaultSize?: string;
      style?: React.CSSProperties;
    }) => {
      mockDrawerPanelDefaultSize = defaultSize;
      mockDrawerPanelStyle = style;
      return (
        <div data-testid="mock-drawer-panel" data-default-size={defaultSize} style={style}>
          <button
            data-testid="trigger-resize-50"
            onClick={() => onResize?.(mockResizeEvent as unknown as MouseEvent, 50, '')}
            type="button"
          >
            Resize 50
          </button>
          <button
            data-testid="trigger-resize-99"
            onClick={() => onResize?.(mockResizeEvent as unknown as MouseEvent, 99, '')}
            type="button"
          >
            Resize 99
          </button>
          <button
            data-testid="trigger-resize-100"
            onClick={() => onResize?.(mockResizeEvent as unknown as MouseEvent, 100, '')}
            type="button"
          >
            Resize 100
          </button>
          <button
            data-testid="trigger-resize-149"
            onClick={() => onResize?.(mockResizeEvent as unknown as MouseEvent, 149, '')}
            type="button"
          >
            Resize 149
          </button>
          <button
            data-testid="trigger-resize-150"
            onClick={() => onResize?.(mockResizeEvent as unknown as MouseEvent, 150, '')}
            type="button"
          >
            Resize 150
          </button>
          <button
            data-testid="trigger-resize-200"
            onClick={() => onResize?.(mockResizeEvent as unknown as MouseEvent, 200, '')}
            type="button"
          >
            Resize 200
          </button>
          <button
            data-testid="trigger-resize-250"
            onClick={() => onResize?.(mockResizeEvent as unknown as MouseEvent, 250, '')}
            type="button"
          >
            Resize 250
          </button>
          {children}
        </div>
      );
    },
    DrawerHead: ({
      children,
      style,
    }: {
      children: React.ReactNode;
      style?: React.CSSProperties;
    }) => {
      mockDrawerHeadStyle = style;
      return (
        <div data-testid="mock-drawer-head" style={style}>
          {children}
        </div>
      );
    },
    DrawerPanelBody: ({
      children,
      style,
    }: {
      children: React.ReactNode;
      style?: React.CSSProperties;
    }) => {
      mockDrawerBodyStyle = style;
      return (
        <div data-testid="mock-drawer-body" style={style}>
          {children}
        </div>
      );
    },
  };
});

jest.mock('~/app/Chatbot/hooks/useGuardrailsEnabled', () => ({
  __esModule: true,
  default: jest.fn(() => false),
}));

jest.mock('~/app/agentProfile/useIsProfileDirty', () => ({
  __esModule: true,
  default: () => mockProfileDirty,
}));

jest.mock('~/app/components/SafeNavigationBlocker', () => ({
  __esModule: true,
  default: () => null,
}));

jest.mock('~/app/Chatbot/components/settingsPanelTabs/MCPTabContent', () => ({
  __esModule: true,
  default: ({ onToolsWarningChange }: { onToolsWarningChange: (show: boolean) => void }) => (
    <button
      type="button"
      data-testid="trigger-tools-warning"
      onClick={() => onToolsWarningChange(true)}
    >
      Show tools warning
    </button>
  ),
}));

const mockUseGuardrailsEnabled = jest.mocked(useGuardrailsEnabled);

jest.mock('@openshift/dynamic-plugin-sdk', () => ({
  useFeatureFlag: jest.fn(() => [mockAgentConfigManagementEnabled]),
}));

jest.mock('@odh-dashboard/plugin-core', () => ({
  useExtensions: () => [],
}));

jest.mock('~/app/Chatbot/store/usePlaygroundStore', () => ({
  usePlaygroundStore: jest.fn(() => ({
    openModal: jest.fn(),
    closeModal: jest.fn(),
  })),
}));

const createMockSourceManagement = (
  overrides?: Partial<UseSourceManagementReturn>,
): UseSourceManagementReturn => ({
  selectedSourceSettings: null,
  isSourceSettingsOpen: false,
  autoEnableRag: false,
  filesWithSettings: [],
  currentFileForSettings: null,
  pendingFiles: [],
  isUploading: false,
  uploadProgress: { current: 0, total: 0 },
  setAutoEnableRag: jest.fn(),
  handleSourceDrop: jest.fn(),
  removeUploadedSource: jest.fn(),
  handleSourceSettingsSubmit: jest.fn(),
  handleModalClose: jest.fn(),
  setIsSourceSettingsOpen: jest.fn(),
  setSelectedSourceSettings: jest.fn(),
  ...overrides,
});

const createMockFileManagement = (
  overrides?: Partial<UseFileManagementReturn>,
): UseFileManagementReturn => ({
  files: [],
  isLoading: false,
  isDeleting: false,
  error: null,
  deleteFileById: jest.fn(),
  refreshFiles: jest.fn(),
  currentVectorStoreId: null,
  ...overrides,
});

describe('ChatbotSettingsPanel', () => {
  const defaultProps = {
    configId: DEFAULT_CONFIG_ID,
    alerts: {
      uploadSuccessAlert: undefined,
      deleteSuccessAlert: undefined,
      errorAlert: undefined,
    },
    sourceManagement: createMockSourceManagement(),
    fileManagement: createMockFileManagement(),
    mcpServers: [],
    mcpServersLoaded: true,
    mcpServerTokens: new Map(),
    onMcpServerTokensChange: jest.fn(),
    checkMcpServerStatus: jest.fn().mockResolvedValue({ status: 'ok', toolsCount: 0 }),
  };

  beforeEach(() => {
    jest.clearAllMocks();
    sessionStorage.clear();
    mockAgentConfigManagementEnabled = false;
    mockProfileDirty = false;
    useChatbotConfigStore.getState().resetConfiguration();
    mockDrawerPanelDefaultSize = undefined;
    mockDrawerPanelStyle = undefined;
    mockDrawerHeadStyle = undefined;
    mockDrawerBodyStyle = undefined;
  });

  afterEach(() => jest.useRealTimers());

  it('should confirm before reverting changed default settings', async () => {
    mockAgentConfigManagementEnabled = true;
    const user = userEvent.setup();
    const onRevertToDefaults = jest.fn(() => useChatbotConfigStore.getState().resetConfiguration());
    act(() => {
      useChatbotConfigStore.getState().updateTemperature(DEFAULT_CONFIG_ID, 0.8);
      useChatbotConfigStore.getState().updateStreamingEnabled(DEFAULT_CONFIG_ID, false);
    });
    const { rerender } = render(
      <ChatbotSettingsPanel {...defaultProps} onRevertToDefaults={onRevertToDefaults} />,
    );

    expect(screen.queryByTestId('settings-panel-reset-button')).not.toBeInTheDocument();
    rerender(
      <ChatbotSettingsPanel
        {...defaultProps}
        isDefaultConfigDirty
        onRevertToDefaults={onRevertToDefaults}
      />,
    );
    expect(screen.getByTestId('temperature-input')).toHaveValue(0.8);
    expect(screen.getByTestId('streaming-toggle')).not.toBeChecked();

    await user.click(screen.getByTestId('settings-panel-reset-button'));
    expect(screen.getByText('Revert to default settings?')).toBeInTheDocument();
    expect(
      screen.getByText('Your settings will return to their default values.'),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onRevertToDefaults).not.toHaveBeenCalled();

    await user.click(screen.getByTestId('settings-panel-reset-button'));
    await user.click(screen.getByTestId('reset-agent-confirm-button'));
    expect(onRevertToDefaults).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('temperature-input')).toHaveValue(0.1);
    expect(screen.getByTestId('streaming-toggle')).toBeChecked();
    rerender(<ChatbotSettingsPanel {...defaultProps} onRevertToDefaults={onRevertToDefaults} />);
    expect(screen.queryByTestId('settings-panel-reset-button')).not.toBeInTheDocument();
    expect(screen.getByTestId('settings-reverted-alert')).toBeInTheDocument();
    await user.click(
      within(screen.getByTestId('settings-reverted-alert')).getByRole('button', {
        name: /Close Info alert/,
      }),
    );
    expect(screen.queryByTestId('settings-reverted-alert')).not.toBeInTheDocument();
  });

  it('should offer Revert for the active pane in compare mode while hiding save actions', async () => {
    mockAgentConfigManagementEnabled = true;
    act(() => {
      useChatbotConfigStore.getState().duplicateConfiguration(DEFAULT_CONFIG_ID);
    });
    const user = userEvent.setup();
    const onRevertToDefaults = jest.fn();
    render(
      <ChatbotSettingsPanel
        {...defaultProps}
        isDefaultConfigDirty
        onRevertToDefaults={onRevertToDefaults}
      />,
    );

    expect(screen.queryByTestId('settings-panel-save-as-button')).not.toBeInTheDocument();
    expect(screen.queryByTestId('settings-panel-save-button')).not.toBeInTheDocument();
    await user.click(screen.getByTestId('settings-panel-reset-button'));
    await user.click(screen.getByTestId('reset-agent-confirm-button'));
    expect(onRevertToDefaults).toHaveBeenCalledWith(DEFAULT_CONFIG_ID);
  });

  it('should show saved-agent Revert only while settings have changed', async () => {
    mockAgentConfigManagementEnabled = true;
    useChatbotConfigStore.getState().applyAgentProfile({}, 'agent-id', 'Agent', '');
    const onResetToLastSaved = jest.fn();
    const user = userEvent.setup();
    const { rerender } = render(
      <ChatbotSettingsPanel {...defaultProps} onResetToLastSaved={onResetToLastSaved} />,
    );

    expect(screen.queryByTestId('settings-panel-reset-button')).not.toBeInTheDocument();
    mockProfileDirty = true;
    rerender(<ChatbotSettingsPanel {...defaultProps} onResetToLastSaved={onResetToLastSaved} />);

    await user.click(screen.getByTestId('settings-panel-reset-button'));
    expect(screen.getByText('Revert to last saved agent?')).toBeInTheDocument();
    expect(
      screen.getByText('Your settings will return to the last saved version of this agent.'),
    ).toBeInTheDocument();
    await user.click(screen.getByTestId('reset-agent-confirm-button'));
    expect(onResetToLastSaved).toHaveBeenCalledTimes(1);
    mockProfileDirty = false;
    rerender(<ChatbotSettingsPanel {...defaultProps} onResetToLastSaved={onResetToLastSaved} />);
    expect(screen.queryByTestId('settings-panel-reset-button')).not.toBeInTheDocument();
    expect(screen.queryByTestId('settings-reverted-alert')).not.toBeInTheDocument();
  });

  it('should hide the default-settings toast after its timeout', () => {
    jest.useFakeTimers();
    mockAgentConfigManagementEnabled = true;
    render(
      <ChatbotSettingsPanel
        {...defaultProps}
        isDefaultConfigDirty
        onRevertToDefaults={jest.fn()}
      />,
    );

    fireEvent.click(screen.getByTestId('settings-panel-reset-button'));
    fireEvent.click(screen.getByTestId('reset-agent-confirm-button'));
    expect(screen.getByTestId('settings-reverted-alert')).toBeInTheDocument();
    act(() => jest.runOnlyPendingTimers());
    expect(screen.queryByTestId('settings-reverted-alert')).not.toBeInTheDocument();
  });

  it('should hide the default-settings toast when an agent profile is loaded', () => {
    mockAgentConfigManagementEnabled = true;
    render(
      <ChatbotSettingsPanel
        {...defaultProps}
        isDefaultConfigDirty
        onRevertToDefaults={jest.fn()}
      />,
    );

    fireEvent.click(screen.getByTestId('settings-panel-reset-button'));
    fireEvent.click(screen.getByTestId('reset-agent-confirm-button'));
    expect(screen.getByTestId('settings-reverted-alert')).toBeInTheDocument();
    act(() => {
      useChatbotConfigStore.getState().applyAgentProfile({}, 'agent-id', 'Agent', '');
    });
    expect(screen.queryByTestId('settings-reverted-alert')).not.toBeInTheDocument();
  });

  it('should call onCloseClick and reset sessionStorage when panel is resized below 150px', async () => {
    const user = userEvent.setup();
    const mockOnCloseClick = jest.fn();
    render(<ChatbotSettingsPanel {...defaultProps} onCloseClick={mockOnCloseClick} />);

    const resize50Button = screen.getByTestId('trigger-resize-50');
    await user.click(resize50Button);

    expect(mockOnCloseClick).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem(SETTINGS_PANEL_WIDTH)).toBe(DEFAULT_WIDTH);
  });

  it('should call onCloseClick when panel is resized to 149px', async () => {
    const user = userEvent.setup();
    const mockOnCloseClick = jest.fn();
    render(<ChatbotSettingsPanel {...defaultProps} onCloseClick={mockOnCloseClick} />);

    const resize149Button = screen.getByTestId('trigger-resize-149');
    await user.click(resize149Button);

    expect(mockOnCloseClick).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem(SETTINGS_PANEL_WIDTH)).toBe(DEFAULT_WIDTH);
  });

  it('should not call onCloseClick when panel is resized to 150px or more', async () => {
    const user = userEvent.setup();
    const mockOnCloseClick = jest.fn();
    render(<ChatbotSettingsPanel {...defaultProps} onCloseClick={mockOnCloseClick} />);

    const resize150Button = screen.getByTestId('trigger-resize-150');
    await user.click(resize150Button);

    expect(mockOnCloseClick).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(SETTINGS_PANEL_WIDTH)).toBe('150px');

    mockOnCloseClick.mockClear();
    const resize200Button = screen.getByTestId('trigger-resize-200');
    await user.click(resize200Button);

    expect(mockOnCloseClick).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(SETTINGS_PANEL_WIDTH)).toBe('200px');
  });

  it('should persist width to sessionStorage when resized above threshold', async () => {
    const user = userEvent.setup();
    render(<ChatbotSettingsPanel {...defaultProps} onCloseClick={jest.fn()} />);

    const resize200Button = screen.getByTestId('trigger-resize-200');
    await user.click(resize200Button);

    expect(sessionStorage.getItem(SETTINGS_PANEL_WIDTH)).toBe('200px');
  });

  it('should only call onCloseClick once when resized below threshold multiple times in a row', async () => {
    const user = userEvent.setup();
    const mockOnCloseClick = jest.fn();
    render(<ChatbotSettingsPanel {...defaultProps} onCloseClick={mockOnCloseClick} />);

    const resize99Button = screen.getByTestId('trigger-resize-99');
    await user.click(resize99Button);
    expect(mockOnCloseClick).toHaveBeenCalledTimes(1);

    const resize50Button = screen.getByTestId('trigger-resize-50');
    await user.click(resize50Button);
    expect(mockOnCloseClick).toHaveBeenCalledTimes(1);
  });

  it('observes the replacement tab bar after the drawer resets on close', async () => {
    const user = userEvent.setup();
    render(<ChatbotSettingsPanel {...defaultProps} onCloseClick={jest.fn()} />);

    expect(mockObserveTabs).toHaveBeenCalledTimes(1);
    await user.click(screen.getByTestId('trigger-resize-50'));
    expect(mockObserveTabs).toHaveBeenCalledTimes(2);
  });

  it('should call onCloseClick again after crossing back above the threshold and below it again', async () => {
    const user = userEvent.setup();
    const mockOnCloseClick = jest.fn();
    render(<ChatbotSettingsPanel {...defaultProps} onCloseClick={mockOnCloseClick} />);

    // Panel remounts (new `key`) on auto-close, so re-query the buttons fresh each time
    // rather than reusing a stale reference to the unmounted element.
    await user.click(screen.getByTestId('trigger-resize-50'));
    expect(mockOnCloseClick).toHaveBeenCalledTimes(1);

    await user.click(screen.getByTestId('trigger-resize-200'));
    expect(mockOnCloseClick).toHaveBeenCalledTimes(1);

    await user.click(screen.getByTestId('trigger-resize-50'));
    expect(mockOnCloseClick).toHaveBeenCalledTimes(2);
  });

  it('should not throw when onCloseClick is not provided and panel is resized below threshold', async () => {
    const user = userEvent.setup();
    expect(() => {
      render(<ChatbotSettingsPanel {...defaultProps} />);
    }).not.toThrow();

    const resize50Button = screen.getByTestId('trigger-resize-50');
    await expect(user.click(resize50Button)).resolves.not.toThrow();
    expect(sessionStorage.getItem(SETTINGS_PANEL_WIDTH)).toBe(DEFAULT_WIDTH);
  });

  it('should auto-close when panel is resized below threshold without debouncing', async () => {
    const user = userEvent.setup();
    const mockOnCloseClick = jest.fn();
    render(<ChatbotSettingsPanel {...defaultProps} onCloseClick={mockOnCloseClick} />);

    // Verify tabs are initially rendered
    expect(screen.getByTestId('chatbot-settings-page-tabs')).toBeInTheDocument();

    // Resize below threshold (should auto-close, not resize)
    const resize50Button = screen.getByTestId('trigger-resize-50');
    await user.click(resize50Button);

    // Auto-close should have been triggered immediately
    expect(mockOnCloseClick).toHaveBeenCalledTimes(1);

    // Width should reset to default
    expect(sessionStorage.getItem(SETTINGS_PANEL_WIDTH)).toBe(DEFAULT_WIDTH);

    // Tabs should still be rendered (early return path worked correctly)
    expect(screen.getByTestId('chatbot-settings-page-tabs')).toBeInTheDocument();
  });

  it('should initialize with 550px default width when no stored width exists', () => {
    render(<ChatbotSettingsPanel {...defaultProps} />);

    // Should use default width
    expect(mockDrawerPanelDefaultSize).toBe(DEFAULT_WIDTH);
  });

  it('should use stored width from session storage if available', () => {
    const customWidth = '700px';
    sessionStorage.setItem(SETTINGS_PANEL_WIDTH, customWidth);

    render(<ChatbotSettingsPanel {...defaultProps} />);

    // Should use the stored width
    expect(mockDrawerPanelDefaultSize).toBe(customWidth);
  });

  it('should apply background color to DrawerPanelContent when isOverlay is true', () => {
    render(<ChatbotSettingsPanel {...defaultProps} isOverlay />);

    const expectedBackgroundColor = 'var(--pf-t--global--background--color--primary--default)';

    // DrawerPanelContent should have background color applied via style prop
    expect(mockDrawerPanelStyle).toEqual({
      backgroundColor: expectedBackgroundColor,
      overflow: 'hidden',
    });

    // DrawerHead and DrawerPanelBody should not have styles
    expect(mockDrawerHeadStyle).toBeUndefined();
    expect(mockDrawerBodyStyle).toEqual({
      flexGrow: 1,
      overflow: 'hidden',
      display: 'flex',
      flexDirection: 'column',
    });
  });

  it('should not apply background color when isOverlay is false', () => {
    render(<ChatbotSettingsPanel {...defaultProps} isOverlay={false} />);

    // DrawerPanelContent should not have style
    expect(mockDrawerPanelStyle).toBeUndefined();

    // DrawerHead and DrawerPanelBody should not have styles
    expect(mockDrawerHeadStyle).toBeUndefined();
    expect(mockDrawerBodyStyle).toEqual({
      flexGrow: 1,
      overflow: 'hidden',
      display: 'flex',
      flexDirection: 'column',
    });
  });

  it('should not apply background color when isOverlay is not provided', () => {
    render(<ChatbotSettingsPanel {...defaultProps} />);

    // DrawerPanelContent should not have style when isOverlay defaults to false
    expect(mockDrawerPanelStyle).toBeUndefined();

    // DrawerHead and DrawerPanelBody should not have styles
    expect(mockDrawerHeadStyle).toBeUndefined();
    expect(mockDrawerBodyStyle).toEqual({
      flexGrow: 1,
      overflow: 'hidden',
      display: 'flex',
      flexDirection: 'column',
    });
  });

  describe('Layout clipping (RHAI-60111)', () => {
    it('should render tab content panels as scrollable flex columns so the body background spans the drawer', () => {
      render(<ChatbotSettingsPanel {...defaultProps} />);

      const modelPanel = screen.getByTestId('chatbot-settings-page-tab-content-model');
      // toHaveStyle normalizes shorthand inconsistently across jsdom versions, so
      // assert the individual inline style properties directly. The column layout
      // itself comes from the PatternFly Flex component's classes
      expect(modelPanel.className).toContain('pf-v6-l-flex');
      expect(modelPanel.className).toContain('pf-m-column');
      expect(modelPanel.style.flex).toBe('1 1 auto');
      expect(modelPanel.style.minHeight).toBe('0');
      expect(modelPanel.style.overflow).toBe('auto');

      // Inactive panels are hidden but keep the same scrollable structure
      const promptPanel = screen.getByTestId('chatbot-settings-page-tab-content-prompt');
      expect(promptPanel.style.display).toBe('none');
    });
  });

  it('should use default width of 550px even when isOverlay is true', () => {
    render(<ChatbotSettingsPanel {...defaultProps} isOverlay />);

    // Should still use the default width, overlay only affects background color
    expect(mockDrawerPanelDefaultSize).toBe(DEFAULT_WIDTH);

    // And should have the overlay background color on DrawerPanelContent
    const expectedBackgroundColor = 'var(--pf-t--global--background--color--primary--default)';
    expect(mockDrawerPanelStyle).toEqual({
      backgroundColor: expectedBackgroundColor,
      overflow: 'hidden',
    });
  });

  it('should preserve stored width and apply overlay background when both are active', () => {
    const customWidth = '700px';
    sessionStorage.setItem(SETTINGS_PANEL_WIDTH, customWidth);

    render(<ChatbotSettingsPanel {...defaultProps} isOverlay />);

    // Should use stored width
    expect(mockDrawerPanelDefaultSize).toBe(customWidth);

    // And should have overlay background on DrawerPanelContent
    const expectedBackgroundColor = 'var(--pf-t--global--background--color--primary--default)';
    expect(mockDrawerPanelStyle).toEqual({
      backgroundColor: expectedBackgroundColor,
      overflow: 'hidden',
    });
  });

  describe('Panel structure consistency between single and compare modes', () => {
    it('should have identical DOM structure in both single and compare mode', () => {
      const { container: singleContainer } = render(
        <ChatbotSettingsPanel {...defaultProps} isOverlay={false} />,
      );

      // Both should have DrawerPanelContent as direct parent
      const singlePanel = singleContainer.querySelector('[data-testid="mock-drawer-panel"]');

      // Both should have DrawerHead and DrawerPanelBody as direct children
      const singleHead = singlePanel?.querySelector('[data-testid="mock-drawer-head"]');
      const singleBody = singlePanel?.querySelector('[data-testid="mock-drawer-body"]');
      const singleToggleGroup = singleContainer.querySelector(
        '[data-testid="chatbot-settings-page-tabs"]',
      );

      // Verify structure
      expect(singleHead?.parentElement).toBe(singlePanel);
      expect(singleBody?.parentElement).toBe(singlePanel);
      expect(singleToggleGroup).toBeInTheDocument();

      // Now render compare mode
      const { container: compareContainer } = render(
        <ChatbotSettingsPanel {...defaultProps} isOverlay />,
      );

      const comparePanel = compareContainer.querySelector('[data-testid="mock-drawer-panel"]');
      const compareHead = comparePanel?.querySelector('[data-testid="mock-drawer-head"]');
      const compareBody = comparePanel?.querySelector('[data-testid="mock-drawer-body"]');
      const compareToggleGroup = compareContainer.querySelector(
        '[data-testid="chatbot-settings-page-tabs"]',
      );

      // Verify structure is identical to single mode
      expect(compareHead?.parentElement).toBe(comparePanel);
      expect(compareBody?.parentElement).toBe(comparePanel);
      expect(compareToggleGroup).toBeInTheDocument();
    });

    it('should render content directly in DrawerPanelContent for both modes', () => {
      const { container } = render(<ChatbotSettingsPanel {...defaultProps} isOverlay={false} />);

      const panel = container.querySelector('[data-testid="mock-drawer-panel"]');
      const drawerHead = panel?.querySelector('[data-testid="mock-drawer-head"]');
      const drawerBody = panel?.querySelector('[data-testid="mock-drawer-body"]');

      // Content should be direct children of panel
      expect(drawerHead?.parentElement).toBe(panel);
      expect(drawerBody?.parentElement).toBe(panel);
    });

    it('should have no wrapper divs between DrawerPanelContent and DrawerHead/DrawerPanelBody in either mode', () => {
      const { container: singleContainer } = render(
        <ChatbotSettingsPanel {...defaultProps} isOverlay={false} />,
      );
      const { container: compareContainer } = render(
        <ChatbotSettingsPanel {...defaultProps} isOverlay />,
      );

      // Single mode: DrawerHead should be direct child of DrawerPanelContent
      const singlePanel = singleContainer.querySelector('[data-testid="mock-drawer-panel"]');
      const singleHead = singleContainer.querySelector('[data-testid="mock-drawer-head"]');
      expect(singleHead?.parentElement).toBe(singlePanel);

      // Compare mode: DrawerHead should be direct child of DrawerPanelContent
      const comparePanel = compareContainer.querySelector('[data-testid="mock-drawer-panel"]');
      const compareHead = compareContainer.querySelector('[data-testid="mock-drawer-head"]');
      expect(compareHead?.parentElement).toBe(comparePanel);
    });

    it('should only differ in background color style on DrawerPanelContent between modes', () => {
      const { rerender } = render(<ChatbotSettingsPanel {...defaultProps} isOverlay={false} />);

      // Single mode: no style
      const singleModeStyle = mockDrawerPanelStyle;
      expect(singleModeStyle).toBeUndefined();

      // Compare mode: backgroundColor + overflow in style
      rerender(<ChatbotSettingsPanel {...defaultProps} isOverlay />);
      const compareModeStyle = mockDrawerPanelStyle;
      expect(compareModeStyle).toEqual({
        backgroundColor: 'var(--pf-t--global--background--color--primary--default)',
        overflow: 'hidden',
      });

      // No positioning or layout styles that could affect structure
      expect(compareModeStyle).not.toHaveProperty('position');
      expect(compareModeStyle).not.toHaveProperty('display');
      expect(compareModeStyle).not.toHaveProperty('flexDirection');
    });
  });

  describe('Width preservation with overlay mode', () => {
    beforeEach(() => {
      sessionStorage.clear();
      mockDrawerPanelDefaultSize = undefined;
      mockDrawerPanelStyle = undefined;
    });

    it('should only apply background color style to DrawerPanelContent in overlay mode', () => {
      const { rerender } = render(<ChatbotSettingsPanel {...defaultProps} isOverlay={false} />);
      expect(mockDrawerPanelStyle).toBeUndefined();

      rerender(<ChatbotSettingsPanel {...defaultProps} isOverlay />);
      expect(mockDrawerPanelStyle).toEqual({
        backgroundColor: 'var(--pf-t--global--background--color--primary--default)',
        overflow: 'hidden',
      });
    });

    it('should use default width of 550px when no stored width exists', () => {
      render(<ChatbotSettingsPanel {...defaultProps} isOverlay={false} />);
      expect(mockDrawerPanelDefaultSize).toBe('550px');

      sessionStorage.clear();
      mockDrawerPanelDefaultSize = undefined;

      render(<ChatbotSettingsPanel {...defaultProps} isOverlay />);
      expect(mockDrawerPanelDefaultSize).toBe('550px');
    });

    it('should preserve stored width regardless of overlay mode', () => {
      const customWidth = '650px';
      sessionStorage.setItem(SETTINGS_PANEL_WIDTH, customWidth);

      render(<ChatbotSettingsPanel {...defaultProps} isOverlay={false} />);
      expect(mockDrawerPanelDefaultSize).toBe(customWidth);

      sessionStorage.setItem(SETTINGS_PANEL_WIDTH, customWidth);
      mockDrawerPanelDefaultSize = undefined;

      render(<ChatbotSettingsPanel {...defaultProps} isOverlay />);
      expect(mockDrawerPanelDefaultSize).toBe(customWidth);
    });

    it('should maintain width after toggling overlay mode', () => {
      const { rerender } = render(<ChatbotSettingsPanel {...defaultProps} isOverlay={false} />);
      const initialWidth = mockDrawerPanelDefaultSize;

      rerender(<ChatbotSettingsPanel {...defaultProps} isOverlay />);
      expect(mockDrawerPanelDefaultSize).toBe(initialWidth);

      rerender(<ChatbotSettingsPanel {...defaultProps} isOverlay={false} />);
      expect(mockDrawerPanelDefaultSize).toBe(initialWidth);
    });
  });

  describe('Background color application for compare mode', () => {
    it('should apply correct PatternFly background color token to DrawerPanelContent in overlay mode', () => {
      render(<ChatbotSettingsPanel {...defaultProps} isOverlay />);

      expect(mockDrawerPanelStyle).toEqual({
        backgroundColor: 'var(--pf-t--global--background--color--primary--default)',
        overflow: 'hidden',
      });
    });

    it('should not apply background to child components in overlay mode', () => {
      render(<ChatbotSettingsPanel {...defaultProps} isOverlay />);

      // Background is only on DrawerPanelContent, not on children
      expect(mockDrawerHeadStyle).toBeUndefined();
      expect(mockDrawerBodyStyle).toEqual({
        flexGrow: 1,
        overflow: 'hidden',
        display: 'flex',
        flexDirection: 'column',
      });
    });

    it('should only apply backgroundColor style without positioning styles', () => {
      render(<ChatbotSettingsPanel {...defaultProps} isOverlay />);

      expect(mockDrawerPanelStyle).toEqual({
        backgroundColor: 'var(--pf-t--global--background--color--primary--default)',
        overflow: 'hidden',
      });
      expect(mockDrawerPanelStyle).not.toHaveProperty('position');
      expect(mockDrawerPanelStyle).not.toHaveProperty('inset');
      expect(mockDrawerPanelStyle).not.toHaveProperty('display');
      expect(mockDrawerPanelStyle).not.toHaveProperty('flexDirection');
    });
  });

  describe('Conditional styling based on overlay mode', () => {
    it('should conditionally apply background style only when isOverlay is true', () => {
      const { rerender } = render(<ChatbotSettingsPanel {...defaultProps} isOverlay={false} />);

      expect(mockDrawerPanelStyle).toBeUndefined();

      rerender(<ChatbotSettingsPanel {...defaultProps} isOverlay />);

      expect(mockDrawerPanelStyle).toEqual({
        backgroundColor: 'var(--pf-t--global--background--color--primary--default)',
        overflow: 'hidden',
      });
    });

    it('should default to non-overlay mode when isOverlay prop is not provided', () => {
      render(<ChatbotSettingsPanel {...defaultProps} />);

      expect(mockDrawerPanelStyle).toBeUndefined();
    });
  });

  describe('Settings tabs', () => {
    const clickTabToggle = async (
      user: ReturnType<typeof userEvent.setup>,
      testId: string,
    ): Promise<void> => {
      await user.click(screen.getByTestId(testId));
    };

    afterEach(() => {
      mockUseGuardrailsEnabled.mockReturnValue(false);
    });

    it('shows icons and descriptive labels when the panel is wide', () => {
      mockUseGuardrailsEnabled.mockReturnValue(true);
      render(<ChatbotSettingsPanel {...defaultProps} />);

      for (const label of ['Model', 'Prompt', 'RAG', 'MCP', 'Guardrails']) {
        const tab = screen.getByRole('tab', { name: label });
        expect(tab).toHaveTextContent(label);
        expect(tab.querySelector('svg')).toBeInTheDocument();
      }
      expect(screen.getByRole('tab', { name: 'Model' })).toHaveAttribute('aria-selected', 'true');
    });

    it('keeps every icon visible when the panel becomes narrow', () => {
      mockUseGuardrailsEnabled.mockReturnValue(true);
      render(<ChatbotSettingsPanel {...defaultProps} />);

      act(() => {
        mockResizeObserverCallback(
          [{ contentRect: { width: 300 } } as ResizeObserverEntry],
          {} as ResizeObserver,
        );
      });

      for (const label of ['Model', 'Prompt', 'RAG', 'MCP', 'Guardrails']) {
        const tab = screen.getByRole('tab', { name: label });
        expect(tab).not.toHaveTextContent(label);
        expect(tab.querySelector('svg')).toBeInTheDocument();
      }
    });

    it('starts with compact tabs when a narrow panel width was saved', () => {
      sessionStorage.setItem(SETTINGS_PANEL_WIDTH, '300px');
      render(<ChatbotSettingsPanel {...defaultProps} />);

      expect(screen.getByRole('tab', { name: 'Model' })).not.toHaveTextContent('Model');
    });

    it('omits RAG status and MCP server count from wide and compact tabs', () => {
      render(<ChatbotSettingsPanel {...defaultProps} />);
      expect(screen.getByRole('tab', { name: 'RAG' })).not.toHaveTextContent('Off');

      act(() => {
        useChatbotConfigStore.getState().updateRagEnabled(DEFAULT_CONFIG_ID, true);
        useChatbotConfigStore
          .getState()
          .updateSelectedMcpServerIds(DEFAULT_CONFIG_ID, ['server-one']);
      });

      expect(screen.getByRole('tab', { name: 'RAG' })).toHaveTextContent('RAG');
      expect(screen.getByRole('tab', { name: 'RAG' })).not.toHaveTextContent('On');
      expect(screen.getByRole('tab', { name: 'MCP' })).not.toHaveTextContent('1');

      act(() => {
        mockResizeObserverCallback(
          [{ contentRect: { width: 300 } } as ResizeObserverEntry],
          {} as ResizeObserver,
        );
      });

      expect(screen.getByRole('tab', { name: 'RAG' })).not.toHaveTextContent('On');
      expect(screen.getByRole('tab', { name: 'MCP' })).not.toHaveTextContent('1');
    });

    it('keeps the MCP tools warning visible in the compact tab', async () => {
      const user = userEvent.setup();
      sessionStorage.setItem(SETTINGS_PANEL_WIDTH, '300px');
      render(<ChatbotSettingsPanel {...defaultProps} />);

      await user.click(screen.getByRole('tab', { name: 'MCP' }));
      await user.click(screen.getByTestId('trigger-tools-warning'));

      expect(screen.getByTestId('mcp-tools-warning-icon')).toBeInTheDocument();
    });

    it('shows the MCP label and tools warning in a single compact tab tooltip', async () => {
      const user = userEvent.setup();
      sessionStorage.setItem(SETTINGS_PANEL_WIDTH, '300px');
      render(<ChatbotSettingsPanel {...defaultProps} />);

      await user.click(screen.getByRole('tab', { name: 'MCP' }));
      await user.click(screen.getByTestId('trigger-tools-warning'));

      screen.getByRole('tab', { name: 'MCP' }).focus();
      const tooltip = await screen.findByRole('tooltip');
      expect(tooltip).toHaveTextContent('MCP');
      expect(tooltip).toHaveTextContent(
        'Performance may be degraded with more than 40 active tools',
      );
    });

    it('shows a compact tab label on keyboard focus and restores visible labels when widened', async () => {
      render(<ChatbotSettingsPanel {...defaultProps} />);

      act(() => {
        mockResizeObserverCallback(
          [{ contentRect: { width: 300 } } as ResizeObserverEntry],
          {} as ResizeObserver,
        );
      });

      screen.getByRole('tab', { name: 'RAG' }).focus();
      expect(await screen.findByRole('tooltip')).toHaveTextContent('RAG');

      act(() => {
        mockResizeObserverCallback(
          [{ contentRect: { width: 550 } } as ResizeObserverEntry],
          {} as ResizeObserver,
        );
      });
      expect(screen.getByRole('tab', { name: 'RAG' })).toHaveTextContent('RAG');
    });

    it('links every tab to its content panel', () => {
      mockUseGuardrailsEnabled.mockReturnValue(true);
      render(<ChatbotSettingsPanel {...defaultProps} />);

      for (const name of ['model', 'prompt', 'knowledge', 'mcp', 'guardrails']) {
        const tab = screen.getByTestId(`chatbot-settings-page-tab-${name}`);
        const panel = screen.getByTestId(`chatbot-settings-page-tab-content-${name}`);
        expect(tab).toHaveAttribute('aria-controls', panel.id);
      }
    });

    it('should keep only the active tab panel in the tab order', async () => {
      const user = userEvent.setup();
      render(<ChatbotSettingsPanel {...defaultProps} />);

      expect(screen.getByTestId('chatbot-settings-page-tab-content-model')).toHaveAttribute(
        'tabindex',
        '0',
      );
      expect(screen.getByTestId('chatbot-settings-page-tab-content-prompt')).toHaveAttribute(
        'tabindex',
        '-1',
      );

      await clickTabToggle(user, 'chatbot-settings-page-tab-prompt');

      expect(screen.getByTestId('chatbot-settings-page-tab-content-model')).toHaveAttribute(
        'tabindex',
        '-1',
      );
      expect(screen.getByTestId('chatbot-settings-page-tab-content-prompt')).toHaveAttribute(
        'tabindex',
        '0',
      );
    });

    it('should show the Model tab content and hide all other tab contents by default', () => {
      render(<ChatbotSettingsPanel {...defaultProps} />);

      expect(screen.getByTestId('chatbot-settings-page-tab-content-model')).not.toHaveStyle({
        display: 'none',
      });
      expect(screen.getByTestId('chatbot-settings-page-tab-content-prompt')).toHaveStyle({
        display: 'none',
      });
      expect(screen.getByTestId('chatbot-settings-page-tab-content-knowledge')).toHaveStyle({
        display: 'none',
      });
      expect(screen.getByTestId('chatbot-settings-page-tab-content-mcp')).toHaveStyle({
        display: 'none',
      });
    });

    it('should keep all tab content mounted in the DOM regardless of active tab', () => {
      render(<ChatbotSettingsPanel {...defaultProps} />);

      // All tab content divs should be present in the DOM even though only one is visible,
      // preserving lifecycle state (data fetches, etc.) instead of unmounting inactive tabs.
      expect(screen.getByTestId('chatbot-settings-page-tab-content-model')).toBeInTheDocument();
      expect(screen.getByTestId('chatbot-settings-page-tab-content-prompt')).toBeInTheDocument();
      expect(screen.getByTestId('chatbot-settings-page-tab-content-knowledge')).toBeInTheDocument();
      expect(screen.getByTestId('chatbot-settings-page-tab-content-mcp')).toBeInTheDocument();

      // A field deep within the Prompt tab content should already be mounted, even while hidden.
      expect(screen.getByTestId('system-instructions-section')).toBeInTheDocument();
    });

    it('should switch visibility to the Prompt tab content when its toggle is selected', async () => {
      const user = userEvent.setup();
      render(<ChatbotSettingsPanel {...defaultProps} />);

      await clickTabToggle(user, 'chatbot-settings-page-tab-prompt');

      expect(screen.getByTestId('chatbot-settings-page-tab-content-prompt')).not.toHaveStyle({
        display: 'none',
      });
      expect(screen.getByTestId('chatbot-settings-page-tab-content-model')).toHaveStyle({
        display: 'none',
      });
      // Still mounted, just hidden
      expect(screen.getByTestId('chatbot-settings-page-tab-content-model')).toBeInTheDocument();
    });

    it('should focus the Prompt tab after activating the troubleshooting link with Enter', async () => {
      const user = userEvent.setup();
      useChatbotConfigStore.getState().updateRagEnabled(DEFAULT_CONFIG_ID, true);
      render(
        <ChatbotSettingsPanel
          {...defaultProps}
          defaultActiveTabKey={2}
          fileManagement={createMockFileManagement({
            files: [
              {
                id: 'file-1',
                filename: 'example.txt',
                bytes: 10,
                object: 'file',
                purpose: 'assistants',
                status: 'completed',
                /* eslint-disable camelcase */
                created_at: 0,
                expires_at: 0,
                status_details: '',
                /* eslint-enable camelcase */
              },
            ],
          })}
        />,
      );

      screen.getByTestId('rag-troubleshooting-button').focus();
      await user.keyboard('{Enter}');

      const dialog = await screen.findByRole('dialog', { name: 'RAG troubleshooting' });
      const closeButton = within(dialog).getByRole('button', { name: 'Close troubleshooting' });
      await waitFor(() => expect(closeButton).toHaveFocus());
      await user.tab();
      expect(screen.getByTestId('go-to-prompt-tab')).toHaveFocus();
      await user.keyboard('{Enter}');

      const promptTab = screen.getByTestId('chatbot-settings-page-tab-prompt');
      await waitFor(() => {
        expect(dialog).not.toBeInTheDocument();
        expect(promptTab).toHaveAttribute('aria-selected', 'true');
        expect(promptTab).toHaveFocus();
      });
    });

    it('should switch visibility to the Knowledge tab content when its toggle is selected', async () => {
      const user = userEvent.setup();
      render(<ChatbotSettingsPanel {...defaultProps} />);

      await clickTabToggle(user, 'chatbot-settings-page-tab-knowledge');

      expect(screen.getByTestId('chatbot-settings-page-tab-content-knowledge')).not.toHaveStyle({
        display: 'none',
      });
      expect(screen.getByTestId('chatbot-settings-page-tab-content-model')).toHaveStyle({
        display: 'none',
      });
      expect(screen.getByTestId('chatbot-settings-page-tab-content-prompt')).toHaveStyle({
        display: 'none',
      });
      expect(screen.getByTestId('chatbot-settings-page-tab-content-mcp')).toHaveStyle({
        display: 'none',
      });
    });

    it('should switch visibility to the MCP tab content when its toggle is selected', async () => {
      const user = userEvent.setup();
      render(<ChatbotSettingsPanel {...defaultProps} />);

      await clickTabToggle(user, 'chatbot-settings-page-tab-mcp');

      expect(screen.getByTestId('chatbot-settings-page-tab-content-mcp')).not.toHaveStyle({
        display: 'none',
      });
      expect(screen.getByTestId('chatbot-settings-page-tab-content-model')).toHaveStyle({
        display: 'none',
      });
    });

    it('should restore Model tab visibility when switching back after visiting another tab', async () => {
      const user = userEvent.setup();
      render(<ChatbotSettingsPanel {...defaultProps} />);

      await clickTabToggle(user, 'chatbot-settings-page-tab-knowledge');
      expect(screen.getByTestId('chatbot-settings-page-tab-content-model')).toHaveStyle({
        display: 'none',
      });

      await clickTabToggle(user, 'chatbot-settings-page-tab-model');
      expect(screen.getByTestId('chatbot-settings-page-tab-content-model')).not.toHaveStyle({
        display: 'none',
      });
      expect(screen.getByTestId('chatbot-settings-page-tab-content-knowledge')).toHaveStyle({
        display: 'none',
      });
    });

    it('should respect defaultActiveTabKey for initial tab content visibility', () => {
      render(<ChatbotSettingsPanel {...defaultProps} defaultActiveTabKey={1} />);

      expect(screen.getByTestId('chatbot-settings-page-tab-content-prompt')).not.toHaveStyle({
        display: 'none',
      });
      expect(screen.getByTestId('chatbot-settings-page-tab-content-model')).toHaveStyle({
        display: 'none',
      });
    });

    it('should normalize a string defaultActiveTabKey to select the matching tab', () => {
      render(<ChatbotSettingsPanel {...defaultProps} defaultActiveTabKey="1" />);

      expect(screen.getByTestId('chatbot-settings-page-tab-content-prompt')).not.toHaveStyle({
        display: 'none',
      });
      expect(screen.getByTestId('chatbot-settings-page-tab-content-model')).toHaveStyle({
        display: 'none',
      });
    });

    it('should normalize a controlled string activeTabKey to select the matching tab', () => {
      render(<ChatbotSettingsPanel {...defaultProps} activeTabKey="2" />);

      expect(screen.getByTestId('chatbot-settings-page-tab-content-knowledge')).not.toHaveStyle({
        display: 'none',
      });
      expect(screen.getByTestId('chatbot-settings-page-tab-content-model')).toHaveStyle({
        display: 'none',
      });
    });

    it('should clamp a controlled activeTabKey beyond the last tab when guardrails is disabled', () => {
      render(<ChatbotSettingsPanel {...defaultProps} activeTabKey={4} />);

      expect(screen.getByRole('tab', { name: 'MCP' })).toHaveAttribute('aria-selected', 'true');
      expect(screen.getByTestId('chatbot-settings-page-tab-content-mcp')).not.toHaveStyle({
        display: 'none',
      });
      expect(screen.getByTestId('chatbot-settings-page-tab-content-model')).toHaveStyle({
        display: 'none',
      });
    });

    describe('when guardrails feature flag is enabled', () => {
      beforeEach(() => {
        mockUseGuardrailsEnabled.mockReturnValue(true);
      });

      afterEach(() => {
        mockUseGuardrailsEnabled.mockReturnValue(false);
      });

      it('should render the Guardrails tab content hidden by default', () => {
        render(<ChatbotSettingsPanel {...defaultProps} />);

        expect(screen.getByTestId('chatbot-settings-page-tab-content-guardrails')).toHaveStyle({
          display: 'none',
        });
      });

      it('should show the Guardrails tab content when its toggle is selected', async () => {
        const user = userEvent.setup();
        render(<ChatbotSettingsPanel {...defaultProps} />);

        await clickTabToggle(user, 'chatbot-settings-page-tab-guardrails');

        expect(screen.getByTestId('chatbot-settings-page-tab-content-guardrails')).not.toHaveStyle({
          display: 'none',
        });
        expect(screen.getByTestId('chatbot-settings-page-tab-content-model')).toHaveStyle({
          display: 'none',
        });
      });
    });

    it('should not render the Guardrails tab content when the feature flag is disabled', () => {
      render(<ChatbotSettingsPanel {...defaultProps} />);

      expect(
        screen.queryByTestId('chatbot-settings-page-tab-content-guardrails'),
      ).not.toBeInTheDocument();
      expect(screen.queryByTestId('chatbot-settings-page-tab-guardrails')).not.toBeInTheDocument();
    });
  });
});
