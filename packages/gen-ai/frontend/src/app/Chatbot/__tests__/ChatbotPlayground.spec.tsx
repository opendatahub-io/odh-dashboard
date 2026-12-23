/* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/no-shadow, react/no-unused-prop-types */
import * as React from 'react';
import { render, screen, act, waitFor, fireEvent, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { createTrackingWrapper } from '~/__tests__/unit/testUtils/TrackingProvider';
import { PLAYGROUND_DOCUMENT_EVENTS } from '~/app/tracking/playgroundDocumentTrackingConstants';

// ───────────────────── Mock functions ─────────────────────

const mockHandleSourceDrop = jest.fn().mockResolvedValue(undefined);
const mockRemoveUploadedSource = jest.fn();
const mockDeleteFileById = jest.fn().mockResolvedValue(undefined);
const mockRefreshFiles = jest.fn().mockResolvedValue(undefined);
const mockOnShowErrorAlert = jest.fn();
const mockHandleMessageSend = jest.fn().mockResolvedValue(undefined);
const mockUploadDocument = jest.fn(async (formData: FormData) => {
  const file = formData.get('file') as File;
  return {
    id: `document-${file.name}`,
    filename: file.name,
    // eslint-disable-next-line camelcase
    content_type: file.type,
    text: 'Extracted document content',
  };
});
const mockChatbotSettingsPanelProps = jest.fn();
const mockViewCodeModalProps = jest.fn();
const mockChatbotConfigInstanceProps = jest.fn();
const documentStorageKey = 'gen-ai-playground-document-cache:test-ns';

let mockFilesWithSettings: Array<{
  id: string;
  file: File;
  settings: null;
  status: string;
}> = [];
let mockFileManagementFiles: Array<{ id: string; filename: string }> = [];

// ───────────────────── Module mocks ─────────────────────

jest.mock('~/app/Chatbot/hooks/useSourceManagement', () => ({
  __esModule: true,
  default: () => ({
    selectedSourceSettings: null,
    isSourceSettingsOpen: false,
    autoEnableRag: false,
    get filesWithSettings() {
      return mockFilesWithSettings;
    },
    currentFileForSettings: null,
    pendingFiles: [],
    isUploading: false,
    uploadProgress: { current: 0, total: 0 },
    setAutoEnableRag: jest.fn(),
    handleSourceDrop: mockHandleSourceDrop,
    removeUploadedSource: mockRemoveUploadedSource,
    handleSourceSettingsSubmit: jest.fn(),
    handleModalClose: jest.fn(),
    setIsSourceSettingsOpen: jest.fn(),
    setSelectedSourceSettings: jest.fn(),
  }),
}));

jest.mock('~/app/Chatbot/hooks/useFileManagement', () => ({
  __esModule: true,
  default: () => ({
    get files() {
      return mockFileManagementFiles;
    },
    isLoading: false,
    error: null,
    refreshFiles: mockRefreshFiles,
    deleteFileById: mockDeleteFileById,
    isDeleting: false,
    currentVectorStoreId: 'vs-test-123',
  }),
}));

jest.mock('~/app/Chatbot/hooks/useAlertManagement', () => ({
  __esModule: true,
  default: () => ({
    showUploadSuccessAlert: false,
    showDeleteSuccessAlert: false,
    showTranscriptionSuccessAlert: false,
    showErrorAlert: false,
    errorAlertKey: 0,
    transcriptionAlertKey: 0,
    errorMessage: '',
    errorTitle: '',
    onShowUploadSuccessAlert: jest.fn(),
    onShowDeleteSuccessAlert: jest.fn(),
    onShowTranscriptionSuccessAlert: jest.fn(),
    onShowErrorAlert: mockOnShowErrorAlert,
    onHideUploadSuccessAlert: jest.fn(),
    onHideDeleteSuccessAlert: jest.fn(),
    onHideTranscriptionSuccessAlert: jest.fn(),
    onHideErrorAlert: jest.fn(),
  }),
}));

jest.mock('~/app/Chatbot/hooks/useChatbotMessages', () => ({
  __esModule: true,
  default: () => ({
    messages: [],
    isLoading: false,
    isStreamingWithoutContent: false,
    isMessageSendButtonDisabled: false,
    modelDisplayName: 'Test Model',
    scrollToBottomRef: { current: null },
    handleMessageSend: mockHandleMessageSend,
    handleStopStreaming: jest.fn(),
    clearConversation: jest.fn(),
    lastResponseMetrics: null,
  }),
}));

jest.mock('~/app/Chatbot/hooks/useDarkMode', () => ({
  __esModule: true,
  default: () => false,
}));

jest.mock('~/app/hooks/useFetchBFFConfig', () => ({
  __esModule: true,
  default: () => ({ data: null, isLoading: false }),
}));

jest.mock('~/app/services/llamaStackService', () => ({
  uploadMediaFile: jest.fn(),
  transcribeAudio: jest.fn(),
}));

jest.mock('~/app/context/UserContext', () => ({
  useUserContext: () => ({
    username: 'test-user',
    userAvatar: '',
  }),
}));

jest.mock('~/app/context/ChatbotContext', () => {
  const { createContext } = require('react');
  return {
    ChatbotContext: createContext({
      models: [{ id: 'test-model', name: 'Test Model' }],
      modelsLoaded: true,
      aiModels: [],
      maasModels: [],
      lastInput: '',
      setLastInput: jest.fn(),
      lsdStatus: null,
      lsdStatusLoaded: true,
      aiModelsLoaded: true,
      maasModelsLoaded: true,
      modelsError: undefined,
      lsdStatusError: undefined,
      aiModelsError: undefined,
      maasModelsError: undefined,
      nemoGuardrailsStatus: null,
      nemoGuardrailsStatusLoaded: true,
      nemoGuardrailsStatusError: undefined,
      refresh: jest.fn(),
    }),
  };
});

jest.mock('~/app/context/GenAiContext', () => {
  const { createContext } = require('react');
  return {
    GenAiContext: createContext({
      namespace: { name: 'test-ns' },
      apiState: { apiAvailable: true, api: { uploadDocument: mockUploadDocument } },
      refreshAPIState: jest.fn(),
    }),
  };
});

jest.mock('~/app/hooks/useGenAiAPI', () => ({
  useGenAiAPI: () => ({
    apiAvailable: true,
    api: { uploadDocument: mockUploadDocument },
    refreshAllAPI: jest.fn(),
  }),
}));

jest.mock('~/app/utilities', () => ({
  isLlamaModelEnabled: jest.fn(() => true),
  URL_PREFIX: '/gen-ai',
}));

const mockIsVisionModel: jest.Mock = jest.fn(() => true);
const mockIsPlaygroundModelMatch: jest.Mock = jest.fn(() => true);

jest.mock('~/app/utilities/utils', () => ({
  getId: jest.fn(() => 'mock-compare-id'),
  getLlamaModelDisplayName: jest.fn((id: string) => id),
  splitLlamaModelId: jest.fn((id: string) => ({ providerId: 'p', id })),
  convertMaaSModelToAIModel: jest.fn((m: unknown) => m),
  isPlaygroundModelMatchForAIModel: (a: unknown, b: unknown) => mockIsPlaygroundModelMatch(a, b),
  isVisionModel: (m: unknown) => mockIsVisionModel(m),
}));

jest.mock('~/app/hooks/useWorkspaceCapabilities', () => ({
  __esModule: true,
  default: jest.fn(() => ({
    hasVisionModel: true,
    hasASRModel: true,
    capabilitiesReady: true,
    capabilitiesError: false,
  })),
}));

jest.mock('~/app/hooks/useGenAiImageUploadEnabled', () => ({
  __esModule: true,
  default: jest.fn(() => true),
}));

jest.mock('~/app/hooks/useGenAiAudioUploadEnabled', () => ({
  __esModule: true,
  default: jest.fn(() => true),
}));

jest.mock('@odh-dashboard/ui-core/components/DashboardModalFooter', () => {
  const React = require('react');
  return {
    __esModule: true,
    default: ({
      onSubmit,
      onCancel,
      submitLabel,
    }: {
      onSubmit: () => void;
      onCancel: () => void;
      submitLabel?: string;
    }) =>
      React.createElement(
        'div',
        { 'data-testid': 'modal-footer' },
        React.createElement(
          'button',
          { 'data-testid': 'modal-submit', onClick: onSubmit, type: 'button' },
          submitLabel || 'Submit',
        ),
        React.createElement(
          'button',
          { 'data-testid': 'modal-cancel', onClick: onCancel, type: 'button' },
          'Cancel',
        ),
      ),
  };
});

jest.mock('@patternfly/chatbot', () => {
  const React = require('react');
  return {
    Chatbot: ({ children }: { children: unknown }) => React.createElement('div', null, children),
    ChatbotContent: ({ children }: { children: unknown }) =>
      React.createElement('div', null, children),
    ChatbotDisplayMode: { embedded: 'embedded' },
    MessageBox: ({ children }: { children: unknown }) => React.createElement('div', null, children),
    ChatbotWelcomePrompt: () => React.createElement('div', null, 'Welcome'),
    FileDetailsLabel: (props: {
      fileName: string;
      isLoading?: boolean;
      onClose?: (e: unknown) => void;
      'data-testid'?: string;
      hasTruncation?: boolean;
    }) =>
      React.createElement(
        'div',
        { 'data-testid': props['data-testid'] || `file-label-${props.fileName}` },
        React.createElement('span', { 'data-testid': 'chip-file-name' }, props.fileName),
        props.isLoading
          ? React.createElement('span', { 'data-testid': 'chip-loading' }, 'Loading')
          : null,
        !props.isLoading && props.onClose
          ? React.createElement(
              'button',
              {
                'data-testid': 'chip-close',
                onClick: (e: unknown) => props.onClose!(e),
                type: 'button',
              },
              '×',
            )
          : null,
      ),
    MessageBar: (props: {
      onSendMessage: (msg: string) => void;
      isSendButtonDisabled: boolean;
      hasAttachButton: boolean;
      hasStopButton?: boolean;
      handleStopButton?: () => void;
      alwayShowSendButton?: boolean;
      value?: string;
      onChange?: (e: unknown, val: string) => void;
      attachMenuProps?: {
        isAttachMenuOpen: boolean;
        setIsAttachMenuOpen: (v: boolean) => void;
        attachMenuItems: unknown;
        onAttachMenuToggleClick: () => void;
      };
      'data-testid'?: string;
      buttonProps?: unknown;
    }) =>
      React.createElement(
        'div',
        {
          'data-testid': 'chatbot-message-bar',
          'data-always-show-send': props.alwayShowSendButton ? 'true' : 'false',
        },
        React.createElement(
          'button',
          {
            'data-testid': 'send-button',
            disabled: props.isSendButtonDisabled,
            onClick: () => props.onSendMessage('test msg'),
            type: 'button',
          },
          'Send',
        ),
        React.createElement(
          'button',
          {
            'data-testid': 'send-empty-button',
            disabled: props.isSendButtonDisabled,
            onClick: () => props.onSendMessage(''),
            type: 'button',
          },
          'Send Empty',
        ),
        props.onChange
          ? React.createElement(
              'button',
              {
                'data-testid': 'clear-message-button',
                onClick: () => props.onChange!(null, ''),
                type: 'button',
              },
              'Clear',
            )
          : null,
        props.hasAttachButton && props.attachMenuProps
          ? React.createElement(
              'button',
              {
                'data-testid': 'attach-toggle',
                onClick: props.attachMenuProps.onAttachMenuToggleClick,
                type: 'button',
              },
              'Attach',
            )
          : null,
        props.hasAttachButton && props.attachMenuProps?.isAttachMenuOpen
          ? React.createElement(
              'div',
              { 'data-testid': 'attach-menu' },
              props.attachMenuProps.attachMenuItems,
            )
          : null,
      ),
    ChatbotFootnote: () => null,
  };
});

jest.mock('@patternfly/react-core', () => {
  const React = require('react');
  const actual = jest.requireActual('@patternfly/react-core');
  return {
    ...actual,
    Modal: ({
      children,
      isOpen,
      'data-testid': testId,
    }: {
      children: unknown;
      isOpen?: boolean;
      'data-testid'?: string;
    }) =>
      isOpen
        ? React.createElement(
            'div',
            {
              'data-testid': 'modal-backdrop',
            },
            React.createElement(
              'div',
              { className: 'pf-v6-c-modal-box', 'data-testid': testId || 'modal' },
              children,
            ),
          )
        : null,
    ModalHeader: ({ title }: { title: string }) => React.createElement('div', null, title),
    ModalBody: ({ children }: { children: unknown }) => React.createElement('div', null, children),
    ModalFooter: ({ children }: { children: unknown }) =>
      React.createElement('div', null, children),
    MenuItem: ({
      children,
      onClick,
      isDisabled,
      isAriaDisabled,
    }: {
      children: string;
      onClick?: () => void;
      isDisabled?: boolean;
      isAriaDisabled?: boolean;
      icon?: unknown;
    }) => {
      const label = typeof children === 'string' ? children : 'item';
      const effectiveDisabled = isDisabled || isAriaDisabled;
      return React.createElement(
        'button',
        {
          'data-testid': `menu-item-${label.replace(/\s+/g, '-').toLowerCase()}`,
          onClick: effectiveDisabled ? undefined : onClick,
          disabled: effectiveDisabled,
          type: 'button',
        },
        children,
      );
    },
    MenuList: ({ children }: { children: unknown }) => React.createElement('div', null, children),
  };
});

jest.mock('@patternfly/react-icons', () => {
  const React = require('react');
  return {
    OutlinedFileImageIcon: () => React.createElement('span'),
    VolumeUpIcon: () => React.createElement('span'),
    TimesIcon: () => React.createElement('span'),
    OutlinedFileAltIcon: () => React.createElement('span'),
  };
});

jest.mock('~/app/Chatbot/sourceUpload/ChatbotSourceSettingsModal', () => ({
  ChatbotSourceSettingsModal: () => null,
}));

jest.mock('~/app/Chatbot/components/ChatbotSettingsPanel', () => {
  const React = require('react');
  return {
    ChatbotSettingsPanel: (props: unknown) => {
      mockChatbotSettingsPanelProps(props);
      return React.createElement('div', { 'data-testid': 'settings-panel' });
    },
  };
});

jest.mock('~/app/Chatbot/components/ChatbotPaneHeader', () => {
  const React = require('react');
  return {
    __esModule: true,
    default: () => React.createElement('div', { 'data-testid': 'pane-header' }),
  };
});

jest.mock('~/app/Chatbot/components/ViewCodeModal', () => ({
  __esModule: true,
  default: (props: unknown) => {
    mockViewCodeModalProps(props);
    return null;
  },
}));

jest.mock('~/app/Chatbot/components/ChatModal', () => ({
  __esModule: true,
  default: () => null,
}));

jest.mock('~/app/Chatbot/ChatbotPane', () => {
  const React = require('react');
  return {
    __esModule: true,
    default: ({ children }: { children: unknown }) => React.createElement('div', null, children),
  };
});

jest.mock('~/app/Chatbot/components/CloseChatCompareModal', () => ({
  __esModule: true,
  default: () => null,
}));

jest.mock('~/app/Chatbot/ChatbotConfigInstance', () => {
  const React = require('react');
  return {
    ChatbotConfigInstance: (props: unknown) => {
      mockChatbotConfigInstanceProps(props);
      return React.createElement('div', { 'data-testid': 'config-instance' });
    },
  };
});

jest.mock('~/app/Chatbot/components/alerts/SourceUploadErrorAlert', () => ({
  __esModule: true,
  default: () => null,
}));

jest.mock('~/app/Chatbot/components/alerts/SourceUploadSuccessAlert', () => ({
  __esModule: true,
  default: () => null,
}));

jest.mock('~/app/Chatbot/components/alerts/SourceDeleteSuccessAlert', () => ({
  __esModule: true,
  default: () => null,
}));

// Mock crypto.randomUUID
let uuidCounter = 0;
Object.defineProperty(globalThis, 'crypto', {
  value: {
    randomUUID: jest.fn(() => `uuid-${++uuidCounter}`),
  },
  writable: true,
});

// Mock URL.createObjectURL / revokeObjectURL (not available in JSDOM)
global.URL.createObjectURL = jest.fn(() => 'blob:mock-preview-url');
global.URL.revokeObjectURL = jest.fn();

// ───────────────────── Import after mocks ─────────────────────

import ChatbotPlayground from '~/app/Chatbot/ChatbotPlayground';
import { useChatbotConfigStore } from '~/app/Chatbot/store/useChatbotConfigStore';
import { DEFAULT_CONFIGURATION } from '~/app/Chatbot/store/types';
import { DEFAULT_CONFIG_ID } from '~/app/Chatbot/store';
import { ChatbotContext } from '~/app/context/ChatbotContext';
import type { DocumentAttachment, MCPServerFromAPI } from '~/app/types';

const trackEvent = jest.fn();

const mockFireFormTrackingEvent = jest.mocked(trackEvent);
const mockFireMiscTrackingEvent = jest.mocked(trackEvent);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const mockSetLastInput = (ChatbotContext as any)._currentValue.setLastInput as jest.Mock;

// ───────────────────── Helpers ─────────────────────

const renderPlayground = (props: Partial<React.ComponentProps<typeof ChatbotPlayground>> = {}) =>
  render(
    <MemoryRouter initialEntries={['/gen-ai-studio/playground/test-ns']}>
      <ChatbotPlayground
        isViewCodeModalOpen={false}
        setIsViewCodeModalOpen={jest.fn()}
        isNewChatModalOpen={false}
        setIsNewChatModalOpen={jest.fn()}
        {...props}
      />
    </MemoryRouter>,
    { wrapper: createTrackingWrapper(trackEvent) },
  );

const createFile = (name: string, type = 'text/plain', size = 100): File =>
  new File(['x'.repeat(size)], name, { type });

/**
 * Create a mock FileList from an array of Files.
 */
const createFileList = (files: File[]): FileList => {
  const list = {
    length: files.length,
    item: (i: number) => files[i] || null,
    *[Symbol.iterator]() {
      for (const f of files) {
        yield f;
      }
    },
  } as unknown as FileList;
  files.forEach((f, i) => {
    Object.defineProperty(list, i, { value: f, enumerable: true });
  });
  return list;
};

/**
 * Trigger document file upload by programmatically setting files on the hidden
 * input and firing a change event — mirrors what the browser does.
 */
const triggerDocumentUpload = async (files: File[]) => {
  const input = screen.getByTestId('document-file-input') as HTMLInputElement;
  Object.defineProperty(input, 'files', { value: createFileList(files), configurable: true });

  await act(async () => {
    fireEvent.change(input);
  });
};

const createMCPServer = (overrides: Partial<MCPServerFromAPI> = {}): MCPServerFromAPI => ({
  name: 'test-server',
  url: 'https://example.com/mcp',
  transport: 'streamable-http',
  description: '',
  logo: null,
  status: 'healthy',
  version: '1.0.0',
  source: 'registry',
  tools: [],
  // eslint-disable-next-line camelcase
  tool_count: 0,
  ...overrides,
});

// ───────────────────── Tests ─────────────────────

describe('ChatbotPlayground — document upload and messaging', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    window.localStorage.clear();
    uuidCounter = 0;
    mockFilesWithSettings = [];
    mockFileManagementFiles = [];
    act(() => {
      useChatbotConfigStore.setState({
        configurations: {
          [DEFAULT_CONFIG_ID]: {
            ...DEFAULT_CONFIGURATION,
            selectedModel: 'test-model',
          },
        },
        configIds: [DEFAULT_CONFIG_ID],
      });
    });
  });

  it('should pass default-settings revert controls to the settings panel', () => {
    const onRevertToDefaults = jest.fn();
    renderPlayground({ isDefaultConfigDirty: true, onRevertToDefaults });

    const settingsProps = mockChatbotSettingsPanelProps.mock.calls.at(-1)?.[0] as {
      isDefaultConfigDirty: boolean;
      onRevertToDefaults: () => void;
    };
    expect(settingsProps.isDefaultConfigDirty).toBe(true);
    settingsProps.onRevertToDefaults();
    expect(onRevertToDefaults).toHaveBeenCalledTimes(1);
  });

  it('reports the model selected on load without reporting a later model edit', () => {
    act(() => useChatbotConfigStore.getState().updateSelectedModel(DEFAULT_CONFIG_ID, ''));
    const onInitialModelSelected = jest.fn();
    renderPlayground({ onInitialModelSelected });

    expect(onInitialModelSelected).toHaveBeenCalledWith('test-model');
    expect(useChatbotConfigStore.getState().configurations.default?.selectedModel).toBe(
      'test-model',
    );

    act(() =>
      useChatbotConfigStore.getState().updateSelectedModel(DEFAULT_CONFIG_ID, 'another-model'),
    );
    expect(onInitialModelSelected).toHaveBeenCalledTimes(1);
  });

  it('should omit unreachable Registry and ConfigMap servers from Playground consumers', () => {
    const unreachableRegistryServer = createMCPServer({
      name: 'unreachable-registry-server',
      url: 'https://unreachable.example.com/mcp',
    });
    const connectedRegistryServer = createMCPServer({
      name: 'connected-registry-server',
      url: 'https://connected.example.com/mcp',
    });
    const unreachableConfigMapServer = createMCPServer({
      name: 'unreachable-configmap-server',
      url: 'https://unreachable-configmap.example.com/mcp',
      source: 'configmap',
    });

    renderPlayground({
      mcpServers: [unreachableRegistryServer, connectedRegistryServer, unreachableConfigMapServer],
      mcpRegistryAvailable: true,
      mcpServersLoaded: true,
      mcpServerStatuses: new Map([
        [unreachableRegistryServer.url, { status: 'unreachable', message: 'Server unreachable' }],
        [connectedRegistryServer.url, { status: 'connected', message: 'Connected' }],
        [unreachableConfigMapServer.url, { status: 'unreachable', message: 'Server unreachable' }],
      ]),
      checkMcpServerStatus: jest.fn(),
    });

    const expectedServers = [connectedRegistryServer];
    const settingsProps = mockChatbotSettingsPanelProps.mock.calls.at(-1)?.[0] as {
      mcpServers: MCPServerFromAPI[];
    };
    const viewCodeProps = mockViewCodeModalProps.mock.calls.at(-1)?.[0] as {
      mcpServers: MCPServerFromAPI[];
    };
    const configInstanceProps = mockChatbotConfigInstanceProps.mock.calls.at(-1)?.[0] as {
      mcpServers: MCPServerFromAPI[];
    };

    expect(settingsProps.mcpServers).toEqual(expectedServers);
    expect(viewCodeProps.mcpServers).toEqual(expectedServers);
    expect(configInstanceProps.mcpServers).toEqual(expectedServers);
  });

  describe('handleAttach — document upload', () => {
    it('closes the extracted text modal when its backdrop is clicked', () => {
      renderPlayground();

      const configInstanceProps = mockChatbotConfigInstanceProps.mock.calls.at(-1)?.[0] as {
        onViewDocument: (attachment: DocumentAttachment, documentCount: number) => void;
      };
      const attachment: DocumentAttachment = {
        // eslint-disable-next-line camelcase -- matches the document-attachment API contract
        file_id: 'document-notes.txt',
        filename: 'notes.txt',
        // eslint-disable-next-line camelcase -- matches the document-attachment API contract
        content_type: 'text/plain',
        size: 42,
        text: 'Extracted document content',
      };

      act(() => configInstanceProps.onViewDocument(attachment, 1));

      expect(screen.getByTestId('document-extracted-text-modal')).toBeInTheDocument();
      expect(mockFireMiscTrackingEvent).toHaveBeenCalledWith(
        PLAYGROUND_DOCUMENT_EVENTS.CONTENT_VIEWED,
        {
          documentCount: 1,
          documentFileType: 'txt',
          viewSource: 'attachmentCard',
          success: true,
          error: null,
        },
      );

      fireEvent.mouseDown(screen.getByTestId('modal-backdrop'));

      expect(screen.queryByTestId('document-extracted-text-modal')).not.toBeInTheDocument();
    });

    it('uploads each document through the extraction API', async () => {
      renderPlayground();

      await triggerDocumentUpload([createFile('x.txt'), createFile('y.txt')]);

      await waitFor(() => expect(mockUploadDocument).toHaveBeenCalledTimes(2));
      expect((mockUploadDocument.mock.calls[0][0] as FormData).get('file')).toMatchObject({
        name: 'x.txt',
      });
      expect((mockUploadDocument.mock.calls[1][0] as FormData).get('file')).toMatchObject({
        name: 'y.txt',
      });
      expect(mockFireFormTrackingEvent).toHaveBeenCalledWith(PLAYGROUND_DOCUMENT_EVENTS.ATTACHED, {
        success: true,
        outcome: 'submit',
        documentCountAdded: 2,
        documentFileTypes: ['txt', 'txt'],
        source: 'filePicker',
        error: null,
      });
    });

    it('counts a duplicate document only once', async () => {
      renderPlayground();
      const file = createFile('notes.txt');

      await triggerDocumentUpload([file, file]);

      expect(mockUploadDocument).toHaveBeenCalledTimes(1);
      expect(mockFireFormTrackingEvent).toHaveBeenCalledWith(
        PLAYGROUND_DOCUMENT_EVENTS.ATTACHED,
        expect.objectContaining({ documentCountAdded: 1, documentFileTypes: ['txt'] }),
      );
    });

    it('tracks a document added after its previous attachment is removed during upload', async () => {
      renderPlayground();
      await triggerDocumentUpload([createFile('notes.txt')]);
      window.localStorage.removeItem(documentStorageKey);
      mockFireFormTrackingEvent.mockClear();

      let finishUpload: (() => void) | undefined;
      const uploadPending = new Promise<void>((resolve) => {
        finishUpload = resolve;
      });
      mockUploadDocument.mockImplementationOnce(async () => {
        await uploadPending;
        return {
          id: 'document-notes.txt',
          filename: 'notes.txt',
          // eslint-disable-next-line camelcase
          content_type: 'text/plain',
          text: 'Extracted document content',
        };
      });

      const input = screen.getByTestId('document-file-input') as HTMLInputElement;
      Object.defineProperty(input, 'files', {
        value: createFileList([createFile('notes.txt')]),
        configurable: true,
      });
      act(() => {
        fireEvent.change(input);
      });
      await waitFor(() => expect(mockUploadDocument).toHaveBeenCalledTimes(2));

      const staged = screen.getByTestId('document-attachment-document-notes.txt');
      fireEvent.click(within(staged).getAllByRole('button')[1]);
      expect(
        screen.queryByTestId('document-attachment-document-notes.txt'),
      ).not.toBeInTheDocument();

      await act(async () => {
        finishUpload?.();
        await uploadPending;
      });

      expect(screen.getByTestId('document-attachment-document-notes.txt')).toBeInTheDocument();
      expect(mockFireFormTrackingEvent).toHaveBeenCalledWith(
        PLAYGROUND_DOCUMENT_EVENTS.ATTACHED,
        expect.objectContaining({
          success: true,
          documentCountAdded: 1,
          documentFileTypes: ['txt'],
        }),
      );
    });

    it('counts an added document in a partially failed upload after removal', async () => {
      renderPlayground();
      await triggerDocumentUpload([createFile('notes.txt')]);
      window.localStorage.removeItem(documentStorageKey);
      mockFireFormTrackingEvent.mockClear();

      let finishUpload: (() => void) | undefined;
      const uploadPending = new Promise<void>((resolve) => {
        finishUpload = resolve;
      });
      mockUploadDocument.mockImplementationOnce(async () => {
        await uploadPending;
        return {
          id: 'document-notes.txt',
          filename: 'notes.txt',
          // eslint-disable-next-line camelcase
          content_type: 'text/plain',
          text: 'Extracted document content',
        };
      });
      mockUploadDocument.mockRejectedValueOnce(new Error('Document extraction failed'));

      const input = screen.getByTestId('document-file-input') as HTMLInputElement;
      Object.defineProperty(input, 'files', {
        value: createFileList([createFile('notes.txt'), createFile('fail.txt')]),
        configurable: true,
      });
      act(() => {
        fireEvent.change(input);
      });
      await waitFor(() => expect(mockUploadDocument).toHaveBeenCalledTimes(2));

      const staged = screen.getByTestId('document-attachment-document-notes.txt');
      fireEvent.click(within(staged).getAllByRole('button')[1]);

      await act(async () => {
        finishUpload?.();
        await uploadPending;
      });

      await waitFor(() => {
        expect(mockFireFormTrackingEvent).toHaveBeenCalledWith(
          PLAYGROUND_DOCUMENT_EVENTS.ATTACHED,
          expect.objectContaining({
            success: false,
            documentCountAdded: 1,
            documentFileTypes: ['txt'],
            error: 'uploadFailed',
          }),
        );
      });
      expect(screen.getByTestId('document-attachment-document-notes.txt')).toBeInTheDocument();
    });

    it('tracks viewing a staged document and allows removing it', async () => {
      renderPlayground();
      await triggerDocumentUpload([createFile('notes.txt')]);

      const staged = await screen.findByTestId('document-attachment-document-notes.txt');
      fireEvent.click(within(staged).getByText('notes.txt'));
      expect(mockFireMiscTrackingEvent).toHaveBeenCalledWith(
        PLAYGROUND_DOCUMENT_EVENTS.CONTENT_VIEWED,
        expect.objectContaining({ documentFileType: 'txt', viewSource: 'attachmentCard' }),
      );

      fireEvent.click(within(staged).getAllByRole('button')[1]);
      expect(
        screen.queryByTestId('document-attachment-document-notes.txt'),
      ).not.toBeInTheDocument();
    });

    it('shows an error alert when document extraction fails', async () => {
      mockUploadDocument.mockRejectedValueOnce(new Error('Document extraction failed'));
      renderPlayground();

      await triggerDocumentUpload([createFile('fail.txt')]);

      await waitFor(() => {
        expect(mockOnShowErrorAlert).toHaveBeenCalledWith(
          expect.stringContaining('Document extraction failed'),
          'Document upload error',
        );
      });
      expect(mockFireMiscTrackingEvent).toHaveBeenCalledWith(
        PLAYGROUND_DOCUMENT_EVENTS.PROCESSING_FAILED,
        {
          error: 'extractionFailed',
          stage: 'extraction',
          documentFileType: 'txt',
          documentCount: 1,
        },
      );
      expect(mockFireFormTrackingEvent).toHaveBeenCalledWith(
        PLAYGROUND_DOCUMENT_EVENTS.ATTACHED,
        expect.objectContaining({ success: false, error: 'uploadFailed' }),
      );
    });

    it('caches extracted attachments without restoring them into the composer after a reload', async () => {
      const { unmount } = renderPlayground();

      await triggerDocumentUpload([createFile('notes.txt')]);

      await waitFor(() => {
        const stored = JSON.parse(window.localStorage.getItem(documentStorageKey) || '[]');
        expect(stored).toEqual([
          expect.objectContaining({
            // eslint-disable-next-line camelcase
            file_id: 'document-notes.txt',
            filename: 'notes.txt',
            text: 'Extracted document content',
            fingerprint: expect.any(String),
          }),
        ]);
      });

      unmount();
      mockChatbotConfigInstanceProps.mockClear();
      renderPlayground();

      await waitFor(() => {
        const configProps = mockChatbotConfigInstanceProps.mock.calls.at(-1)?.[0] as {
          documentAttachments?: DocumentAttachment[];
        };
        expect(configProps.documentAttachments).toEqual([]);
      });
    });
  });

  describe('default message injection and alwaysShowSendButton', () => {
    const triggerImageUpload = async () => {
      const { uploadMediaFile } = require('~/app/services/llamaStackService') as {
        uploadMediaFile: jest.Mock;
      };
      uploadMediaFile.mockReturnValue({
        promise: Promise.resolve({ data: { id: 'img-file-123' } }),
        xhr: { abort: jest.fn() },
      });

      const input = screen.getByTestId('vision-file-input') as HTMLInputElement;
      const imageFile = new File(['pixels'], 'photo.png', { type: 'image/png' });
      Object.defineProperty(input, 'files', {
        value: createFileList([imageFile]),
        configurable: true,
      });

      await act(async () => {
        fireEvent.change(input);
      });

      // Wait for upload to complete and state to settle
      await waitFor(() => {
        expect(screen.getByTestId('chatbot-message-bar')).toHaveAttribute(
          'data-always-show-send',
          'true',
        );
      });
    };

    it('should exclude image upload diagnostics from analytics', async () => {
      const { uploadMediaFile } = require('~/app/services/llamaStackService') as {
        uploadMediaFile: jest.Mock;
      };
      const message = 'Private image upload diagnostic';
      uploadMediaFile.mockImplementation(() => ({
        promise: Promise.reject(new Error(message)),
        xhr: { abort: jest.fn() },
      }));
      renderPlayground();
      const input = screen.getByTestId('vision-file-input') as HTMLInputElement;
      Object.defineProperty(input, 'files', {
        value: createFileList([new File(['pixels'], 'photo.png', { type: 'image/png' })]),
        configurable: true,
      });
      await act(async () => {
        fireEvent.change(input);
      });
      expect(mockOnShowErrorAlert).toHaveBeenCalledWith(
        'photo.png failed to upload. Please try again.',
        'Image Upload Error',
      );
      expect(trackEvent).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ success: false, error: 'unknown_error' }),
      );
      expect(JSON.stringify(jest.mocked(trackEvent).mock.calls)).not.toContain(message);
    });

    it('sets alwaysShowSendButton=true when image is uploaded', async () => {
      renderPlayground();
      await triggerImageUpload();

      expect(screen.getByTestId('chatbot-message-bar')).toHaveAttribute(
        'data-always-show-send',
        'true',
      );
    });

    it('injects "Describe the image" when send is clicked with empty text and image only', async () => {
      renderPlayground();
      await triggerImageUpload();

      await act(async () => {
        fireEvent.click(screen.getByTestId('send-empty-button'));
      });

      expect(mockSetLastInput).toHaveBeenCalledWith('Describe the image');
    });

    it('does NOT inject default message when user typed text', async () => {
      renderPlayground();
      await triggerImageUpload();

      await act(async () => {
        fireEvent.click(screen.getByTestId('send-button'));
      });

      expect(mockSetLastInput).toHaveBeenCalledWith('test msg');
    });

    it('alwaysShowSendButton is false when no attachments', () => {
      renderPlayground();
      expect(screen.getByTestId('chatbot-message-bar')).toHaveAttribute(
        'data-always-show-send',
        'false',
      );
    });

    it('send handler runs successfully with no attachments', async () => {
      renderPlayground();

      await waitFor(() => {
        expect(screen.getByTestId('send-button')).not.toBeDisabled();
      });

      // Click should not throw — verifies the full send handler executes without error
      await act(async () => {
        fireEvent.click(screen.getByTestId('send-button'));
      });

      expect(screen.getByTestId('send-button')).toBeInTheDocument();
    });
  });

  describe('replace media modal', () => {
    const setupImageUpload = () => {
      const { uploadMediaFile } = require('~/app/services/llamaStackService') as {
        uploadMediaFile: jest.Mock;
      };
      uploadMediaFile.mockReturnValue({
        promise: Promise.resolve({ data: { id: 'img-file-1' } }),
        xhr: { abort: jest.fn() },
      });
      return uploadMediaFile;
    };

    const triggerImageFileChange = async (fileName = 'photo.png') => {
      const input = screen.getByTestId('vision-file-input') as HTMLInputElement;
      const imageFile = new File(['pixels'], fileName, { type: 'image/png' });
      Object.defineProperty(input, 'files', {
        value: createFileList([imageFile]),
        configurable: true,
      });
      await act(async () => {
        fireEvent.change(input);
      });
    };

    it('opens replace-media modal when uploading a second image before sending', async () => {
      const uploadMediaFile = setupImageUpload();
      renderPlayground();

      // First upload
      await triggerImageFileChange('first.png');
      await waitFor(() => {
        expect(uploadMediaFile).toHaveBeenCalledTimes(1);
      });

      // Second upload triggers the modal instead of uploading
      await triggerImageFileChange('second.png');
      expect(screen.getByTestId('replace-media-modal')).toBeInTheDocument();
      expect(uploadMediaFile).toHaveBeenCalledTimes(1);
    });

    it('confirm replaces image and revokes old blob', async () => {
      const uploadMediaFile = setupImageUpload();
      renderPlayground();

      await triggerImageFileChange('first.png');
      await waitFor(() => {
        expect(uploadMediaFile).toHaveBeenCalledTimes(1);
      });

      // Trigger replace modal
      await triggerImageFileChange('second.png');
      expect(screen.getByTestId('replace-media-modal')).toBeInTheDocument();

      // Click Replace (submit)
      await act(async () => {
        fireEvent.click(screen.getByTestId('modal-submit'));
      });

      // Modal closes and new upload starts
      expect(screen.queryByTestId('replace-media-modal')).not.toBeInTheDocument();
      expect(global.URL.revokeObjectURL).toHaveBeenCalledWith('blob:mock-preview-url');
      await waitFor(() => {
        expect(uploadMediaFile).toHaveBeenCalledTimes(2);
      });
    });

    it('cancel closes modal without uploading', async () => {
      const uploadMediaFile = setupImageUpload();
      renderPlayground();

      await triggerImageFileChange('first.png');
      await waitFor(() => {
        expect(uploadMediaFile).toHaveBeenCalledTimes(1);
      });

      // Trigger replace modal
      await triggerImageFileChange('second.png');
      expect(screen.getByTestId('replace-media-modal')).toBeInTheDocument();

      // Click Cancel
      await act(async () => {
        fireEvent.click(screen.getByTestId('modal-cancel'));
      });

      // Modal closes, no new upload
      expect(screen.queryByTestId('replace-media-modal')).not.toBeInTheDocument();
      expect(uploadMediaFile).toHaveBeenCalledTimes(1);
    });
  });
});

describe('ChatbotPlayground — audio transcription', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    uuidCounter = 0;
    mockFilesWithSettings = [];
    mockFileManagementFiles = [];

    act(() => {
      useChatbotConfigStore.setState({
        configurations: {
          [DEFAULT_CONFIG_ID]: {
            ...DEFAULT_CONFIGURATION,
            selectedModel: 'test-model',
          },
        },
        configIds: [DEFAULT_CONFIG_ID],
      });
    });
  });

  const enableAsrAndRender = () => {
    renderPlayground();
    act(() => {
      useChatbotConfigStore.getState().updateSelectedAsrModel(DEFAULT_CONFIG_ID, 'whisper-model');
      useChatbotConfigStore.getState().updateAsrModelEnabled(DEFAULT_CONFIG_ID, true);
    });
  };

  it('renders audio file input', () => {
    renderPlayground();
    expect(screen.getByTestId('audio-file-input')).toBeInTheDocument();
  });

  it('keeps audio pending until a transcription model is selected', async () => {
    const { uploadMediaFile } = require('~/app/services/llamaStackService');
    uploadMediaFile.mockReturnValue({
      promise: new Promise(() => {
        /* Keep the upload in progress. */
      }),
      xhr: { abort: jest.fn() },
    });
    renderPlayground();
    const file = new File(['audio-data'], 'test.wav', { type: 'audio/wav' });

    await act(async () => {
      fireEvent.change(screen.getByTestId('audio-file-input'), { target: { files: [file] } });
    });
    expect(screen.getByTestId('audio-file-chip')).toBeInTheDocument();
    expect(screen.getByTestId('audio-model-needed-alert')).toBeInTheDocument();
    expect(screen.getByTestId('send-button')).toBeDisabled();
    expect(uploadMediaFile).not.toHaveBeenCalled();

    act(() => {
      useChatbotConfigStore.getState().updateSelectedAsrModel(DEFAULT_CONFIG_ID, 'untagged-model');
    });
    expect(uploadMediaFile).not.toHaveBeenCalled();
    expect(screen.getByTestId('audio-model-needed-alert')).toBeInTheDocument();

    act(() => {
      useChatbotConfigStore.getState().updateAsrModelEnabled(DEFAULT_CONFIG_ID, true);
    });
    await waitFor(() => expect(uploadMediaFile).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId('audio-model-needed-alert')).not.toBeInTheDocument();
  });

  it('does not upload canceled audio after a transcription model is selected', async () => {
    const { uploadMediaFile } = require('~/app/services/llamaStackService');
    renderPlayground();

    await act(async () => {
      fireEvent.change(screen.getByTestId('audio-file-input'), {
        target: { files: [new File(['audio-data'], 'test.wav', { type: 'audio/wav' })] },
      });
    });
    expect(screen.getByTestId('audio-file-chip')).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Remove test.wav' }));
    });
    expect(screen.queryByTestId('audio-file-chip')).not.toBeInTheDocument();
    expect(screen.queryByTestId('audio-model-needed-alert')).not.toBeInTheDocument();

    act(() => {
      useChatbotConfigStore.getState().updateSelectedAsrModel(DEFAULT_CONFIG_ID, 'whisper-model');
    });
    expect(uploadMediaFile).not.toHaveBeenCalled();
  });

  it('audio upload triggers uploadMediaFile with audio type', async () => {
    const { uploadMediaFile } = require('~/app/services/llamaStackService');
    uploadMediaFile.mockReturnValue({
      promise: new Promise(() => {
        /* never resolves */
      }),
      xhr: { abort: jest.fn() },
    });

    enableAsrAndRender();

    const audioInput = screen.getByTestId('audio-file-input') as HTMLInputElement;
    const file = new File(['audio-data'], 'test.wav', { type: 'audio/wav' });

    await act(async () => {
      fireEvent.change(audioInput, { target: { files: [file] } });
    });

    await waitFor(() => {
      expect(uploadMediaFile).toHaveBeenCalledWith(
        expect.stringContaining('namespace=test-ns'),
        file,
        'audio',
        expect.any(Function),
      );
    });
  });

  it('per-message modal shows when trying to attach second audio', async () => {
    const { uploadMediaFile } = require('~/app/services/llamaStackService');
    uploadMediaFile.mockReturnValue({
      promise: new Promise(() => {
        /* never resolves */
      }),
      xhr: { abort: jest.fn() },
    });

    enableAsrAndRender();

    const audioInput = screen.getByTestId('audio-file-input') as HTMLInputElement;
    const file1 = new File(['audio-data'], 'first.wav', { type: 'audio/wav' });

    await act(async () => {
      fireEvent.change(audioInput, { target: { files: [file1] } });
    });

    const file2 = new File(['audio-data'], 'second.wav', { type: 'audio/wav' });
    await act(async () => {
      fireEvent.change(audioInput, { target: { files: [file2] } });
    });

    expect(screen.getByTestId('audio-per-message-modal')).toBeInTheDocument();
  });

  it('send resets hasAudioInCurrentMessage allowing new audio', async () => {
    const { uploadMediaFile, transcribeAudio } = require('~/app/services/llamaStackService');
    uploadMediaFile.mockReturnValue({
      promise: Promise.resolve({ data: { id: 'file-123' } }),
      xhr: { abort: jest.fn() },
    });
    transcribeAudio.mockResolvedValue({ text: 'Hello world' });

    enableAsrAndRender();

    const audioInput = screen.getByTestId('audio-file-input') as HTMLInputElement;
    const file = new File(['audio-data'], 'test.wav', { type: 'audio/wav' });

    await act(async () => {
      fireEvent.change(audioInput, { target: { files: [file] } });
    });

    await waitFor(() => {
      expect(transcribeAudio).toHaveBeenCalled();
    });

    // Send the message
    await waitFor(() => {
      expect(screen.getByTestId('audio-file-chip')).toBeInTheDocument();
    });
    const configInstanceProps = mockChatbotConfigInstanceProps.mock.calls.at(-1)?.[0] as {
      onMessagesHookReady: (hook: {
        handleMessageSend: typeof mockHandleMessageSend;
        isLoading: boolean;
        isMessageSendButtonDisabled: boolean;
      }) => void;
    };
    act(() => {
      configInstanceProps.onMessagesHookReady({
        handleMessageSend: mockHandleMessageSend,
        isLoading: false,
        isMessageSendButtonDisabled: false,
      });
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId('send-empty-button'));
    });
    expect(mockHandleMessageSend).toHaveBeenCalledWith(
      'Analyze the following transcription.\n\nHello world',
      '',
      undefined,
      undefined,
      file,
      '',
    );

    // Now a new audio upload should work (no per-message modal)
    const file2 = new File(['audio-data'], 'second.wav', { type: 'audio/wav' });
    await act(async () => {
      fireEvent.change(audioInput, { target: { files: [file2] } });
    });

    expect(screen.queryByTestId('audio-per-message-modal')).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('send-button')).not.toBeDisabled());
    await act(async () => {
      fireEvent.click(screen.getByTestId('send-button'));
    });
    expect(mockHandleMessageSend).toHaveBeenLastCalledWith(
      'Hello world\n\ntest msg',
      '',
      undefined,
      undefined,
      file2,
      'test msg',
    );
  });

  it('audio chip is visible in ready state after transcription completes', async () => {
    const { uploadMediaFile, transcribeAudio } = require('~/app/services/llamaStackService');
    uploadMediaFile.mockReturnValue({
      promise: Promise.resolve({ data: { id: 'file-123' } }),
      xhr: { abort: jest.fn() },
    });
    transcribeAudio.mockResolvedValue({ text: 'Hello world' });

    enableAsrAndRender();

    const audioInput = screen.getByTestId('audio-file-input') as HTMLInputElement;
    const file = new File(['audio-data'], 'test.wav', { type: 'audio/wav' });

    await act(async () => {
      fireEvent.change(audioInput, { target: { files: [file] } });
    });

    await waitFor(() => {
      expect(transcribeAudio).toHaveBeenCalled();
    });

    // The audio chip should remain visible in ready state
    await waitFor(() => {
      expect(screen.getByTestId('audio-file-chip')).toBeInTheDocument();
    });
  });

  it('namespace is included in the audio transcription API URL', async () => {
    const { uploadMediaFile, transcribeAudio } = require('~/app/services/llamaStackService');
    uploadMediaFile.mockReturnValue({
      promise: Promise.resolve({ data: { id: 'file-123' } }),
      xhr: { abort: jest.fn() },
    });
    transcribeAudio.mockResolvedValue({ text: 'Hello' });

    enableAsrAndRender();

    const audioInput = screen.getByTestId('audio-file-input') as HTMLInputElement;
    const file = new File(['audio-data'], 'test.wav', { type: 'audio/wav' });

    await act(async () => {
      fireEvent.change(audioInput, { target: { files: [file] } });
    });

    await waitFor(() => {
      expect(transcribeAudio).toHaveBeenCalledWith(
        expect.stringContaining('namespace=test-ns'),
        'file-123',
        'whisper-model',
        expect.any(AbortSignal),
        undefined,
        undefined,
      );
    });
  });

  it('clearAllMessagesRef aborts in-flight audio upload', async () => {
    const { uploadMediaFile } = require('~/app/services/llamaStackService');
    const mockXhrAbort = jest.fn();
    uploadMediaFile.mockReturnValue({
      promise: new Promise(() => {
        /* never resolves */
      }),
      xhr: { abort: mockXhrAbort },
    });

    const clearAllMessagesRef = { current: null } as React.MutableRefObject<(() => void) | null>;

    render(
      <MemoryRouter initialEntries={['/gen-ai-studio/playground/test-ns']}>
        <ChatbotPlayground
          isViewCodeModalOpen={false}
          setIsViewCodeModalOpen={jest.fn()}
          isNewChatModalOpen={false}
          setIsNewChatModalOpen={jest.fn()}
          clearAllMessagesRef={clearAllMessagesRef}
        />
      </MemoryRouter>,
      { wrapper: createTrackingWrapper(trackEvent) },
    );

    act(() => {
      useChatbotConfigStore.getState().updateSelectedAsrModel(DEFAULT_CONFIG_ID, 'whisper-model');
      useChatbotConfigStore.getState().updateAsrModelEnabled(DEFAULT_CONFIG_ID, true);
    });

    const audioInput = screen.getByTestId('audio-file-input') as HTMLInputElement;
    const file = new File(['audio-data'], 'test.wav', { type: 'audio/wav' });

    await act(async () => {
      fireEvent.change(audioInput, { target: { files: [file] } });
    });

    await waitFor(() => {
      expect(uploadMediaFile).toHaveBeenCalled();
    });

    // Invoke clearAllMessages (same as New Chat confirm)
    act(() => {
      clearAllMessagesRef.current?.();
    });

    expect(mockXhrAbort).toHaveBeenCalled();
  });
});

describe('ChatbotPlayground — compare mode attachments', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    uuidCounter = 0;
    mockFilesWithSettings = [];
    mockFileManagementFiles = [];
    mockIsVisionModel.mockReturnValue(true);
    mockIsPlaygroundModelMatch.mockReturnValue(true);

    // Reset useWorkspaceCapabilities to default — guards against mock leaks from prior tests
    const useWorkspaceCapabilities = require('~/app/hooks/useWorkspaceCapabilities').default;
    useWorkspaceCapabilities.mockReturnValue({
      hasVisionModel: true,
      hasASRModel: true,
      capabilitiesReady: true,
      capabilitiesError: false,
    });

    act(() => {
      useChatbotConfigStore.setState({
        configurations: {
          [DEFAULT_CONFIG_ID]: {
            ...DEFAULT_CONFIGURATION,
            selectedModel: 'test-model',
          },
          'config-2': {
            ...DEFAULT_CONFIGURATION,
            selectedModel: 'test-model',
          },
        },
        configIds: [DEFAULT_CONFIG_ID, 'config-2'],
      });
    });
  });

  it('shows attach button in compare mode', () => {
    renderPlayground();
    expect(screen.getByTestId('attach-toggle')).toBeInTheDocument();
  });

  it('shows document file input in compare mode', () => {
    renderPlayground();
    expect(screen.getByTestId('document-file-input')).toBeInTheDocument();
  });

  it('image upload is enabled when all compared models have vision', async () => {
    renderPlayground();

    await act(async () => {
      fireEvent.click(screen.getByTestId('attach-toggle'));
    });

    const imageMenuItem = screen.getByTestId('menu-item-upload-image');
    expect(imageMenuItem).not.toBeDisabled();
  });

  it('keeps an in-flight image upload when a compared model lacks vision capability', async () => {
    const visionModel = { id: 'vision-ai', capabilities: ['vision', 'text-generation'] };
    const textModel = { id: 'text-ai', capabilities: ['text-generation'] };

    mockIsPlaygroundModelMatch.mockImplementation(
      (llama: { id: string }, ai: { id: string }) =>
        (llama.id === 'vision-llama' && ai.id === 'vision-ai') ||
        (llama.id === 'text-llama' && ai.id === 'text-ai'),
    );
    mockIsVisionModel.mockImplementation(
      (model: { capabilities?: string[] }) => model.capabilities?.includes('vision') ?? false,
    );

    render(
      <MemoryRouter initialEntries={['/gen-ai-studio/playground/test-ns']}>
        <ChatbotContext.Provider
          value={
            {
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              ...(ChatbotContext as any)._currentValue,
              models: [
                { id: 'vision-llama', name: 'Vision Model' },
                { id: 'text-llama', name: 'Text Model' },
              ],
              aiModels: [visionModel, textModel],
              aiModelsLoaded: true,
            } as React.ContextType<typeof ChatbotContext>
          }
        >
          <ChatbotPlayground
            isViewCodeModalOpen={false}
            setIsViewCodeModalOpen={jest.fn()}
            isNewChatModalOpen={false}
            setIsNewChatModalOpen={jest.fn()}
          />
        </ChatbotContext.Provider>
      </MemoryRouter>,
      { wrapper: createTrackingWrapper(trackEvent) },
    );

    await act(async () => {
      useChatbotConfigStore.setState({
        configurations: {
          [DEFAULT_CONFIG_ID]: {
            ...DEFAULT_CONFIGURATION,
            selectedModel: 'vision-llama',
          },
          'config-2': {
            ...DEFAULT_CONFIGURATION,
            selectedModel: 'vision-llama',
          },
        },
        configIds: [DEFAULT_CONFIG_ID, 'config-2'],
      });
    });

    await act(async () => {
      fireEvent.click(screen.getByTestId('attach-toggle'));
    });

    const imageMenuItem = screen.getByTestId('menu-item-upload-image');
    expect(imageMenuItem).not.toBeDisabled();

    const { uploadMediaFile } = require('~/app/services/llamaStackService');
    let finishUpload: (response: { data: { id: string } }) => void = () => undefined;
    const abortUpload = jest.fn();
    uploadMediaFile.mockReturnValue({
      promise: new Promise((resolve) => {
        finishUpload = resolve;
      }),
      xhr: { abort: abortUpload },
    });
    const file = new File(['pixels'], 'photo.png', { type: 'image/png' });
    await act(async () => {
      fireEvent.change(screen.getByTestId('vision-file-input'), {
        target: { files: createFileList([file]) },
      });
    });
    expect(screen.getByTestId('vision-file-preview')).toBeInTheDocument();
    expect(screen.queryByTestId('image-capability-alert')).not.toBeInTheDocument();
    expect(screen.getByTestId('chip-loading')).toBeInTheDocument();

    act(() => {
      useChatbotConfigStore.getState().updateSelectedModel('config-2', 'text-llama');
    });
    expect(screen.getByTestId('vision-file-preview')).toBeInTheDocument();
    expect(screen.getByTestId('image-capability-alert')).toBeInTheDocument();
    expect(abortUpload).not.toHaveBeenCalled();

    act(() => {
      useChatbotConfigStore.getState().updateSelectedModel('config-2', 'vision-llama');
    });
    expect(screen.queryByTestId('image-capability-alert')).not.toBeInTheDocument();

    await act(async () => {
      finishUpload({ data: { id: 'image-file' } });
    });
    expect(screen.getByTestId('vision-file-preview')).toBeInTheDocument();
  });

  it('allows image upload when workspace has no vision-tagged models', async () => {
    const useWorkspaceCapabilities = require('~/app/hooks/useWorkspaceCapabilities').default;
    useWorkspaceCapabilities.mockReturnValue({
      hasVisionModel: false,
      hasASRModel: true,
      capabilitiesReady: true,
      capabilitiesError: false,
    });

    renderPlayground();

    await act(async () => {
      fireEvent.click(screen.getByTestId('attach-toggle'));
    });

    const imageMenuItem = screen.getByTestId('menu-item-upload-image');
    expect(imageMenuItem).not.toBeDisabled();

    const { uploadMediaFile } = require('~/app/services/llamaStackService');
    uploadMediaFile.mockReturnValue({
      promise: Promise.resolve({ data: { id: 'image-file' } }),
      xhr: { abort: jest.fn() },
    });
    await act(async () => {
      fireEvent.change(screen.getByTestId('vision-file-input'), {
        target: {
          files: createFileList([new File(['pixels'], 'photo.png', { type: 'image/png' })]),
        },
      });
    });
    expect(screen.getByTestId('vision-file-preview')).toBeInTheDocument();
    expect(screen.getByTestId('image-capability-alert')).toBeInTheDocument();
  });

  it.each([
    ['model metadata is loading', false, []],
    ['the selected model has no matching capability record', true, [{ id: 'other-model' }]],
  ])('shows the vision notice when %s', async (_scenario, aiModelsLoaded, aiModels) => {
    mockIsPlaygroundModelMatch.mockReturnValue(false);
    render(
      <MemoryRouter initialEntries={['/gen-ai-studio/playground/test-ns']}>
        <ChatbotContext.Provider
          value={
            {
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              ...(ChatbotContext as any)._currentValue,
              aiModels,
              aiModelsLoaded,
            } as React.ContextType<typeof ChatbotContext>
          }
        >
          <ChatbotPlayground
            isViewCodeModalOpen={false}
            setIsViewCodeModalOpen={jest.fn()}
            isNewChatModalOpen={false}
            setIsNewChatModalOpen={jest.fn()}
          />
        </ChatbotContext.Provider>
      </MemoryRouter>,
      { wrapper: createTrackingWrapper(trackEvent) },
    );

    const { uploadMediaFile } = require('~/app/services/llamaStackService');
    uploadMediaFile.mockReturnValue({
      promise: Promise.resolve({ data: { id: 'image-file' } }),
      xhr: { abort: jest.fn() },
    });
    await act(async () => {
      fireEvent.change(screen.getByTestId('vision-file-input'), {
        target: {
          files: createFileList([new File(['pixels'], 'photo.png', { type: 'image/png' })]),
        },
      });
    });

    expect(screen.getByTestId('vision-file-preview')).toBeInTheDocument();
    expect(screen.getByTestId('image-capability-alert')).toBeInTheDocument();
  });

  it('audio file input is rendered in compare mode', () => {
    renderPlayground();
    expect(screen.getByTestId('audio-file-input')).toBeInTheDocument();
  });

  it('document upload uses the extraction API in compare mode', async () => {
    renderPlayground();

    await triggerDocumentUpload([createFile('doc.pdf')]);

    await waitFor(() => expect(mockUploadDocument).toHaveBeenCalledTimes(1));
  });
});

describe('ChatbotPlayground — "Try in playground" from a vector store', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    uuidCounter = 0;
    mockFilesWithSettings = [];
    mockFileManagementFiles = [];

    act(() => {
      useChatbotConfigStore.setState({
        configurations: {
          [DEFAULT_CONFIG_ID]: {
            ...DEFAULT_CONFIGURATION,
            selectedModel: 'test-model',
          },
        },
        configIds: [DEFAULT_CONFIG_ID],
      });
    });
  });

  const renderPlaygroundWithRouteState = (
    state: Record<string, unknown>,
    props: Partial<React.ComponentProps<typeof ChatbotPlayground>> = {},
  ) =>
    render(
      <MemoryRouter initialEntries={[{ pathname: '/gen-ai-studio/playground/test-ns', state }]}>
        <ChatbotPlayground
          isViewCodeModalOpen={false}
          setIsViewCodeModalOpen={jest.fn()}
          isNewChatModalOpen={false}
          setIsNewChatModalOpen={jest.fn()}
          {...props}
        />
      </MemoryRouter>,
      { wrapper: createTrackingWrapper(trackEvent) },
    );

  it('reports a model preselected through the route as the starting model', () => {
    const onInitialModelSelected = jest.fn();
    renderPlaygroundWithRouteState({ model: 'route-model' }, { onInitialModelSelected });

    expect(onInitialModelSelected).toHaveBeenCalledWith('route-model');
    expect(useChatbotConfigStore.getState().configurations.default?.selectedModel).toBe(
      'route-model',
    );
  });

  it('enables RAG against the selected vector store', () => {
    renderPlaygroundWithRouteState({
      vectorStoreId: 'vs-test-1',
      openSettingsToTab: 'knowledge',
    });

    const config = useChatbotConfigStore.getState().getConfiguration(DEFAULT_CONFIG_ID);
    expect(config?.knowledgeMode).toBe('external');
    expect(config?.selectedVectorStoreId).toBe('vs-test-1');
    expect(config?.isRagEnabled).toBe(true);
  });

  it('opens the settings panel to the Knowledge tab', () => {
    renderPlaygroundWithRouteState({
      vectorStoreId: 'vs-test-1',
      openSettingsToTab: 'knowledge',
    });

    const lastCallProps = mockChatbotSettingsPanelProps.mock.calls.at(-1)?.[0] as {
      activeTabKey: number | string;
    };
    expect(lastCallProps.activeTabKey).toBe(2);
  });

  it('does not change knowledge configuration when no vector store is passed via route state', () => {
    renderPlaygroundWithRouteState({});

    const config = useChatbotConfigStore.getState().getConfiguration(DEFAULT_CONFIG_ID);
    expect(config?.knowledgeMode).toBe(DEFAULT_CONFIGURATION.knowledgeMode);
    expect(config?.selectedVectorStoreId).toBe(DEFAULT_CONFIGURATION.selectedVectorStoreId);
    expect(config?.isRagEnabled).toBe(DEFAULT_CONFIGURATION.isRagEnabled);
  });
});
