/* eslint-disable camelcase, @typescript-eslint/no-require-imports */
import * as React from 'react';
import { renderHook, render, screen, within, act } from '@testing-library/react';
import { T2_TENANT_OPTIONS, T2TenantProvider } from '~/__tests__/unit/testUtils/T2TenantProvider';
import { createTrackingWrapper } from '~/__tests__/unit/testUtils/TrackingProvider';
import useChatbotMessages from '~/app/Chatbot/hooks/useChatbotMessages';
import AudioAttachmentTile from '~/app/Chatbot/components/AudioAttachmentTile';
import { CreateResponseRequest, DocumentAttachment, SimplifiedResponseData } from '~/app/types';
import {
  mockModelId,
  mockSuccessResponse,
  mockMetrics,
  mockNamespace,
  defaultMcpProps,
} from './consts';

const trackEvent = jest.fn();

// Mock external dependencies
jest.mock('@patternfly/chatbot', () => ({}));
jest.mock('~/app/services/llamaStackService');
jest.mock('~/app/hooks/useGenAiAPI');

jest.mock('~/app/utilities/utils', () => {
  let idCounter = 0;
  return {
    getId: jest.fn(() => `mock-id-${idCounter++}`),
    getLlamaModelDisplayName: jest.fn((modelId: string) => modelId || 'Bot'),
    splitLlamaModelId: jest.fn((modelId: string) => ({
      providerId: 'provider-id',
      id: modelId,
    })),
  };
});

jest.mock('~/app/Chatbot/ChatbotMessagesToolResponse', () => ({
  ToolResponseCardTitle: jest.fn(() => 'ToolResponseCardTitle'),
  ToolResponseCardBody: jest.fn(() => 'ToolResponseCardBody'),
}));

jest.mock('react', () => ({
  ...jest.requireActual('react'),
  useContext: (context: React.Context<unknown>) => {
    const { GenAiContext } = jest.requireActual('~/app/context/GenAiContext');
    const { ChatbotContext } = jest.requireActual('~/app/context/ChatbotContext');
    if (context === GenAiContext || context === ChatbotContext) {
      return mockUseContext(context);
    }
    return jest.requireActual<typeof React>('react').useContext(context);
  },
}));

const mockUseContext = jest.fn();

// Import after mocking
const { useGenAiAPI } = jest.requireMock('~/app/hooks/useGenAiAPI');
const mockUseGenAiAPI = useGenAiAPI as jest.Mock;
const mockFireMiscTrackingEvent = jest.mocked(trackEvent);

// Create a properly typed mock for createResponse
const mockCreateResponse = jest.fn<
  Promise<SimplifiedResponseData>,
  [
    CreateResponseRequest,
    {
      onStreamData?: (chunk: string) => void;
      onToolCall?: (event: import('~/app/types').ToolCallStreamEvent) => void;
      abortSignal?: AbortSignal;
      headers?: Record<string, string>;
    }?,
  ]
>();

// Setup function to be called in beforeEach
const setupMocks = (): void => {
  jest.clearAllMocks();
  // Ensure createResponse mock is properly reset
  mockCreateResponse.mockReset();
  // Mock useContext for ChatbotContext (aiModels) and other contexts (namespace)
  mockUseContext.mockReturnValue({ namespace: mockNamespace, aiModels: [] });

  // Mock useGenAiAPI to return the API object with mocked functions
  mockUseGenAiAPI.mockReturnValue({
    apiAvailable: true,
    api: {
      createResponse: mockCreateResponse,
    },
  });
};

// Helper to create default hook props
const createDefaultHookProps = (overrides?: {
  configId?: string;
  modelId?: string;
  systemInstruction?: string;
  isRagEnabled?: boolean;
  isStreamingEnabled?: boolean;
  isTracingEnabled?: boolean;
  temperature?: number;
  currentVectorStoreId?: string | null;
  knowledgeMode?: 'inline' | 'external';
  selectedServerIds?: string[];
  subscription?: string;
  documentAttachments?: DocumentAttachment[];
}) => ({
  ...defaultMcpProps,
  configId: 'default',
  modelId: mockModelId,
  systemInstruction: '',
  isRagEnabled: true,
  isStreamingEnabled: false,
  temperature: 0.7,
  currentVectorStoreId: 'test-vector-db',
  knowledgeMode: 'inline' as const,
  selectedServerIds: [],
  ...overrides,
});

describe('useChatbotMessages', () => {
  beforeEach(() => {
    setupMocks();
  });

  describe('initialization', () => {
    it('should initialize with correct default values', () => {
      mockCreateResponse.mockResolvedValue(mockSuccessResponse);

      const { result } = renderHook(() => useChatbotMessages(createDefaultHookProps()), {
        wrapper: createTrackingWrapper(trackEvent),
      });

      expect(result.current.messages).toHaveLength(0);
      expect(result.current.isMessageSendButtonDisabled).toBe(false);
      expect(result.current.scrollToBottomRef).toBeDefined();
      expect(result.current.handleMessageSend).toBeDefined();
    });
  });

  describe('handleMessageSend', () => {
    it('tracks zero document attachments on a plain query', async () => {
      mockCreateResponse.mockResolvedValue(mockSuccessResponse);
      const { result } = renderHook(() => useChatbotMessages(createDefaultHookProps()), {
        wrapper: createTrackingWrapper(trackEvent),
      });

      await act(async () => {
        await result.current.handleMessageSend('Hello');
      });

      expect(mockFireMiscTrackingEvent).toHaveBeenCalledWith(
        'Playground Query Submitted',
        expect.objectContaining({
          hasDocumentAttachments: false,
          documentAttachmentCount: 0,
          documentFileTypes: [],
        }),
      );
    });

    it('tracks a query routed to a custom external endpoint', async () => {
      mockUseContext.mockReturnValue({
        namespace: mockNamespace,
        aiModels: [
          {
            // eslint-disable-next-line camelcase
            model_id: mockModelId,
            // eslint-disable-next-line camelcase
            model_source_type: 'custom_endpoint',
          },
        ],
      });
      mockCreateResponse.mockResolvedValue(mockSuccessResponse);
      const { result } = renderHook(() => useChatbotMessages(createDefaultHookProps()), {
        wrapper: createTrackingWrapper(trackEvent),
      });

      await act(async () => {
        await result.current.handleMessageSend('Hello');
      });

      expect(mockFireMiscTrackingEvent).toHaveBeenCalledWith(
        'Playground Query Submitted',
        expect.objectContaining({ externalProviderRouted: true }),
      );
    });

    it('should use file search queries as tool call arguments', async () => {
      mockCreateResponse.mockImplementation((_request, opts) => {
        opts?.onToolCall?.({
          type: 'response.output_item.added',
          item: {
            id: 'file-search-1',
            type: 'file_search_call',
            status: 'in_progress',
            queries: ['{"query":"example"}'],
          },
        });
        return Promise.resolve(mockSuccessResponse);
      });

      const { result } = renderHook(
        () => useChatbotMessages(createDefaultHookProps({ isStreamingEnabled: true })),
        { wrapper: createTrackingWrapper(trackEvent) },
      );

      await act(async () => {
        await result.current.handleMessageSend('Search for example');
      });

      expect(result.current.messages[1].toolCalls).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            category: 'RAG',
            arguments: '{"query":"example"}',
          }),
        ]),
      );
    });

    it('should retain MCP tool calls with nullable initial response fields', async () => {
      mockCreateResponse.mockImplementation((_request, opts) => {
        opts?.onToolCall?.({
          type: 'response.output_item.added',
          item: {
            id: 'mcp-call-1',
            type: 'mcp_call',
            arguments: '',
            name: 'list_branches',
            server_label: 'GitHub-MCP-Server',
            error: null,
            output: null,
          },
        });
        opts?.onToolCall?.({
          type: 'response.mcp_call.arguments.done',
          item_id: 'mcp-call-1',
          arguments: '{"owner":"octocat"}',
        });
        opts?.onToolCall?.({
          type: 'response.output_item.done',
          item: {
            id: 'mcp-call-1',
            type: 'mcp_call',
            arguments: '{"owner":"octocat"}',
            name: 'list_branches',
            server_label: 'GitHub-MCP-Server',
            error: null,
            output: '[]',
          },
        });
        return Promise.resolve(mockSuccessResponse);
      });

      const { result } = renderHook(
        () => useChatbotMessages(createDefaultHookProps({ isStreamingEnabled: true })),
        { wrapper: createTrackingWrapper(trackEvent) },
      );

      await act(async () => {
        await result.current.handleMessageSend('List branches');
      });

      expect(result.current.messages[1].toolCalls).toEqual([
        expect.objectContaining({
          id: 'mcp-call-1',
          category: 'MCP',
          status: 'completed',
          name: 'list_branches',
          serverLabel: 'GitHub-MCP-Server',
          arguments: '{"owner":"octocat"}',
          output: '[]',
        }),
      ]);
    });

    it('should retain a failed tool call status when no error is provided', async () => {
      mockCreateResponse.mockImplementation((_request, opts) => {
        opts?.onToolCall?.({
          type: 'response.output_item.done',
          item: {
            id: 'mcp-call-1',
            type: 'mcp_call',
            status: 'failed',
            arguments: '{"owner":"octocat"}',
            name: 'list_branches',
            server_label: 'GitHub-MCP-Server',
            error: null,
            output: null,
          },
        });
        return Promise.resolve(mockSuccessResponse);
      });

      const { result } = renderHook(
        () => useChatbotMessages(createDefaultHookProps({ isStreamingEnabled: true })),
        { wrapper: createTrackingWrapper(trackEvent) },
      );

      await act(async () => {
        await result.current.handleMessageSend('List branches');
      });

      expect(result.current.messages[1].toolCalls).toEqual([
        expect.objectContaining({ id: 'mcp-call-1', status: 'failed', error: undefined }),
      ]);
    });

    it('should successfully send a message and receive a bot response', async () => {
      mockCreateResponse.mockResolvedValueOnce(mockSuccessResponse);

      const { result } = renderHook(() => useChatbotMessages(createDefaultHookProps()), {
        wrapper: createTrackingWrapper(trackEvent),
      });

      await act(async () => {
        await result.current.handleMessageSend('Hello, bot!');
      });

      expect(result.current.messages).toHaveLength(2); // user + bot

      // Test user message - only check what matters
      expect(result.current.messages[0]).toMatchObject({
        role: 'user',
        content: 'Hello, bot!',
        name: 'User',
      });

      // Test bot response - only check what matters (name shows selected model)
      expect(result.current.messages[1]).toMatchObject({
        role: 'bot',
        content: 'This is a bot response',
        name: mockModelId,
      });
      expect(result.current.isMessageSendButtonDisabled).toBe(false);
    });

    it('should disable and re-enable send button during message sending', async () => {
      mockCreateResponse.mockResolvedValueOnce(mockSuccessResponse);

      const { result } = renderHook(() => useChatbotMessages(createDefaultHookProps()), {
        wrapper: createTrackingWrapper(trackEvent),
      });

      // Initially button should be enabled
      expect(result.current.isMessageSendButtonDisabled).toBe(false);

      await act(async () => {
        await result.current.handleMessageSend('Test message');
      });

      // After sending, button should be re-enabled
      expect(result.current.isMessageSendButtonDisabled).toBe(false);
    });

    it('should call createResponse with correct parameters', async () => {
      mockCreateResponse.mockResolvedValueOnce(mockSuccessResponse);

      const { result } = renderHook(() => useChatbotMessages(createDefaultHookProps()), {
        wrapper: createTrackingWrapper(trackEvent),
      });

      await act(async () => {
        await result.current.handleMessageSend('Test query');
      });

      // Check that createResponse was called with the correct request data
      expect(mockCreateResponse).toHaveBeenCalledWith(
        {
          input: 'Test query',
          model: 'test-model-id',
          vector_store_ids: ['test-vector-db'],
          chat_context: [],
          instructions: '',
          stream: false,
          temperature: 0.7,
        },
        expect.objectContaining({
          abortSignal: expect.any(Object),
        }),
      );
    });
  });

  describe('error handling', () => {
    it('includes persisted document attachments in each Responses request', async () => {
      mockCreateResponse.mockResolvedValueOnce(mockSuccessResponse);
      const attachments: DocumentAttachment[] = [
        {
          file_id: 'file-document',
          filename: 'notes.txt',
          text: 'Extracted document content',
          content_type: 'text/plain',
          size: 42,
        },
      ];

      const { result } = renderHook(
        () =>
          useChatbotMessages(
            createDefaultHookProps({ isRagEnabled: false, documentAttachments: attachments }),
          ),
        { wrapper: createTrackingWrapper(trackEvent) },
      );

      await act(async () => {
        await result.current.handleMessageSend('Summarize these notes');
      });

      expect(mockCreateResponse).toHaveBeenCalledWith(
        expect.objectContaining({
          attachments: [
            {
              file_id: 'file-document',
              filename: 'notes.txt',
              text: 'Extracted document content',
            },
          ],
        }),
        expect.objectContaining({ abortSignal: expect.any(Object) }),
      );
      expect(mockFireMiscTrackingEvent).toHaveBeenCalledWith(
        'Playground Query Submitted',
        expect.objectContaining({
          hasDocumentAttachments: true,
          documentAttachmentCount: 1,
          documentFileTypes: ['txt'],
          externalProviderRouted: false,
          contextWindowWarningShown: false,
          contentTruncated: false,
        }),
      );
    });

    it('should handle missing modelId', async () => {
      const { result } = renderHook(
        () => useChatbotMessages(createDefaultHookProps({ modelId: '' })),
        { wrapper: createTrackingWrapper(trackEvent) },
      );

      await act(async () => {
        await result.current.handleMessageSend('Test message');
      });

      expect(result.current.messages).toHaveLength(2); // user + error bot
      expect(result.current.messages[1]).toMatchObject({
        role: 'bot',
        content: '',
        name: 'Bot',
      });
      expect(result.current.messages[1].errorClassification).toMatchObject({
        pattern: 'full-failure',
        variant: 'danger',
      });
      expect(result.current.isMessageSendButtonDisabled).toBe(false);
      expect(mockCreateResponse).not.toHaveBeenCalled();
    });

    it('should call createResponse without vector_store_ids when RAG is disabled', async () => {
      mockCreateResponse.mockResolvedValueOnce(mockSuccessResponse);

      const { result } = renderHook(
        () =>
          useChatbotMessages(
            createDefaultHookProps({
              isRagEnabled: false,
            }),
          ),
        { wrapper: createTrackingWrapper(trackEvent) },
      );

      await act(async () => {
        await result.current.handleMessageSend('Test message');
      });

      expect(result.current.messages).toHaveLength(2); // user + bot response
      expect(result.current.messages[1]).toMatchObject({
        role: 'bot',
        content: 'This is a bot response',
        name: mockModelId,
      });
      expect(result.current.isMessageSendButtonDisabled).toBe(false);
      expect(mockCreateResponse).toHaveBeenCalledWith(
        {
          input: 'Test message',
          model: 'test-model-id',
          chat_context: [],
          instructions: '',
          stream: false,
          temperature: 0.7,
        },
        expect.objectContaining({
          abortSignal: expect.any(Object),
        }),
      );
    });

    it('should handle API errors', async () => {
      mockCreateResponse.mockRejectedValueOnce({
        error: {
          component: 'bff',
          code: 'unknown',
          message: 'API Error',
          retriable: false,
        },
      });

      const { result } = renderHook(() => useChatbotMessages(createDefaultHookProps()), {
        wrapper: createTrackingWrapper(trackEvent),
      });

      await act(async () => {
        await result.current.handleMessageSend('Test message');
      });

      expect(result.current.messages).toHaveLength(2); // user + error bot
      expect(result.current.messages[1]).toMatchObject({
        role: 'bot',
        content: '',
        name: mockModelId,
      });
      expect(result.current.messages[1].errorClassification).toMatchObject({
        pattern: 'full-failure',
        variant: 'danger',
      });
      expect(result.current.isMessageSendButtonDisabled).toBe(false);
    });

    it('should re-enable send button even when errors occur', async () => {
      mockCreateResponse.mockRejectedValueOnce({
        error: {
          component: 'bff',
          code: 'unknown',
          message: 'API Error',
          retriable: false,
        },
      });

      const { result } = renderHook(() => useChatbotMessages(createDefaultHookProps()), {
        wrapper: createTrackingWrapper(trackEvent),
      });

      await act(async () => {
        await result.current.handleMessageSend('Test message');
      });

      expect(result.current.isMessageSendButtonDisabled).toBe(false);
    });

    it('should handle API not available', async () => {
      // Override the useGenAiAPI mock for this test
      mockUseGenAiAPI.mockReturnValue({
        apiAvailable: false,
        api: {
          createResponse: mockCreateResponse,
        },
      });

      const { result } = renderHook(() => useChatbotMessages(createDefaultHookProps()), {
        wrapper: createTrackingWrapper(trackEvent),
      });

      await act(async () => {
        await result.current.handleMessageSend('Test message');
      });

      expect(result.current.messages).toHaveLength(2); // user + error bot
      expect(result.current.messages[1]).toMatchObject({
        role: 'bot',
        content: '',
        name: mockModelId,
      });
      expect(result.current.messages[1].errorClassification).toMatchObject({
        pattern: 'full-failure',
        variant: 'danger',
      });
      expect(result.current.isMessageSendButtonDisabled).toBe(false);
      expect(mockCreateResponse).not.toHaveBeenCalled();
    });

    it('should display error message from streaming error', async () => {
      const customErrorMessage = 'Custom streaming error message';
      mockCreateResponse.mockRejectedValueOnce({
        error: {
          component: 'bff',
          code: 'unknown',
          message: customErrorMessage,
          retriable: false,
        },
      });

      const { result } = renderHook(() => useChatbotMessages(createDefaultHookProps()), {
        wrapper: createTrackingWrapper(trackEvent),
      });

      await act(async () => {
        await result.current.handleMessageSend('Test message');
      });

      expect(result.current.messages).toHaveLength(2); // user + error bot
      expect(result.current.messages[1]).toMatchObject({
        role: 'bot',
        content: '',
        name: mockModelId,
      });
      expect(result.current.messages[1].errorClassification).toMatchObject({
        pattern: 'full-failure',
        variant: 'danger',
      });
      expect(result.current.isMessageSendButtonDisabled).toBe(false);
    });

    it('should update existing bot message on streaming error', async () => {
      const streamingErrorMessage = 'Streaming error occurred';

      // Mock streaming response that will error
      mockCreateResponse.mockImplementation(
        (_request: CreateResponseRequest, opts?: { onStreamData?: (chunk: string) => void }) => {
          // Simulate some streaming before error
          if (opts?.onStreamData) {
            opts.onStreamData('Hello ');
          }
          return Promise.reject({
            error: {
              component: 'bff',
              code: 'streaming_error',
              message: streamingErrorMessage,
              retriable: false,
            },
          });
        },
      );

      const { result } = renderHook(
        () => useChatbotMessages(createDefaultHookProps({ isStreamingEnabled: true })),
        { wrapper: createTrackingWrapper(trackEvent) },
      );

      await act(async () => {
        await result.current.handleMessageSend('Test message');
      });

      // Should have user + bot (updated with error, not added separately)
      expect(result.current.messages).toHaveLength(2);
      expect(result.current.messages[1]).toMatchObject({
        role: 'bot',
        content: '', // Error happened before streaming content was persisted
        name: mockModelId,
      });
      expect(result.current.messages[1].errorClassification).toMatchObject({
        pattern: 'partial-failure',
        variant: 'warning',
      });
      expect(result.current.isMessageSendButtonDisabled).toBe(false);
      expect(result.current.isLoading).toBe(false);
      expect(result.current.isStreamingWithoutContent).toBe(false);
    });

    it('should use currentVectorStoreId when RAG is enabled', async () => {
      mockCreateResponse.mockResolvedValueOnce(mockSuccessResponse);

      const { result } = renderHook(
        () =>
          useChatbotMessages(
            createDefaultHookProps({
              currentVectorStoreId: 'vs_current_store_123',
            }),
          ),
        { wrapper: createTrackingWrapper(trackEvent) },
      );

      await act(async () => {
        await result.current.handleMessageSend('Test message');
      });

      expect(result.current.messages).toHaveLength(2); // user + bot response
      expect(mockCreateResponse).toHaveBeenCalledWith(
        {
          input: 'Test message',
          model: 'test-model-id',
          vector_store_ids: ['vs_current_store_123'],
          chat_context: [],
          instructions: '',
          stream: false,
          temperature: 0.7,
        },
        expect.objectContaining({
          abortSignal: expect.any(Object),
        }),
      );
    });
  });

  describe('conversation context', () => {
    it('should include conversation history in system prompt', async () => {
      mockCreateResponse.mockResolvedValue(mockSuccessResponse);

      const { result } = renderHook(
        () =>
          useChatbotMessages(
            createDefaultHookProps({ systemInstruction: 'You are a helpful assistant.' }),
          ),
        { wrapper: createTrackingWrapper(trackEvent) },
      );

      // Send first message
      await act(async () => {
        await result.current.handleMessageSend('Hello');
      });

      // Send second message
      await act(async () => {
        await result.current.handleMessageSend('How are you?');
      });

      // Check that querySource was called with conversation history in system prompt
      expect(mockCreateResponse).toHaveBeenCalledTimes(2);

      const firstCall = mockCreateResponse.mock.calls[0][0];
      expect(firstCall.instructions).toBe('You are a helpful assistant.');
      expect(firstCall.chat_context).toHaveLength(0);
      const secondCall = mockCreateResponse.mock.calls[1][0];
      expect(secondCall.chat_context).toHaveLength(2);
      expect(secondCall.chat_context![0]).toMatchObject({
        role: 'user',
        content: 'Hello',
      });
      expect(secondCall.chat_context![1]).toMatchObject({
        role: 'assistant',
        content: 'This is a bot response',
      });
    });

    it('should include sent document text in conversation history for follow-up messages', async () => {
      mockCreateResponse.mockResolvedValue(mockSuccessResponse);
      const attachments: DocumentAttachment[] = [
        {
          file_id: 'file-document',
          filename: 'notes.txt',
          text: 'The project owner is Ada.',
          content_type: 'text/plain',
          size: 42,
        },
      ];

      const { result } = renderHook(
        () =>
          useChatbotMessages(
            createDefaultHookProps({ isRagEnabled: false, documentAttachments: attachments }),
          ),
        { wrapper: createTrackingWrapper(trackEvent) },
      );

      await act(async () => {
        await result.current.handleMessageSend('Summarize these notes');
      });
      await act(async () => {
        await result.current.handleMessageSend('Who owns the project?');
      });

      const secondCall = mockCreateResponse.mock.calls[1][0];
      expect(secondCall.chat_context![0]).toMatchObject({
        role: 'user',
        content: 'Summarize these notes\n\nThe project owner is Ada.',
      });
    });

    it('should handle empty system instruction correctly', async () => {
      mockCreateResponse.mockResolvedValueOnce(mockSuccessResponse);

      const { result } = renderHook(() => useChatbotMessages(createDefaultHookProps()), {
        wrapper: createTrackingWrapper(trackEvent),
      });

      await act(async () => {
        await result.current.handleMessageSend('Test message');
      });

      const call = mockCreateResponse.mock.calls[0][0];
      expect(call.instructions).toBe('');
      expect(call.chat_context).toHaveLength(0);
    });

    it('should maintain conversation context when modelId changes', async () => {
      mockCreateResponse.mockResolvedValue(mockSuccessResponse);

      const { result, rerender } = renderHook(
        ({ modelId }) =>
          useChatbotMessages(
            createDefaultHookProps({
              modelId,
              systemInstruction: 'Be helpful.',
            }),
          ),
        { wrapper: createTrackingWrapper(trackEvent), initialProps: { modelId: 'model-1' } },
      );

      // Send message with first model
      await act(async () => {
        await result.current.handleMessageSend('Hello with model 1');
      });

      // Change model
      rerender({ modelId: 'model-2' });

      // Send message with second model
      await act(async () => {
        await result.current.handleMessageSend('Hello with model 2');
      });

      // Verify conversation context is preserved (placeholder excluded after first send)
      const secondCall = mockCreateResponse.mock.calls[1][0];
      expect(secondCall.chat_context).toHaveLength(2);
      expect(secondCall.chat_context![0]).toMatchObject({
        role: 'user',
        content: 'Hello with model 1',
      });
      expect(secondCall.chat_context![1]).toMatchObject({
        role: 'assistant',
        content: 'This is a bot response',
      });
      expect(secondCall.model).toBe('model-2');
    });

    it('should maintain conversation context when system instruction changes', async () => {
      mockCreateResponse.mockResolvedValue(mockSuccessResponse);

      const { result, rerender } = renderHook(
        ({ systemInstruction }) =>
          useChatbotMessages(
            createDefaultHookProps({
              systemInstruction,
            }),
          ),
        {
          wrapper: createTrackingWrapper(trackEvent),
          initialProps: { systemInstruction: 'Be concise.' },
        },
      );

      // Send message with first instruction
      await act(async () => {
        await result.current.handleMessageSend('Hello with concise instruction');
      });

      // Change system instruction
      rerender({ systemInstruction: 'Be detailed.' });

      // Send message with second instruction
      await act(async () => {
        await result.current.handleMessageSend('Hello with detailed instruction');
      });

      // Verify conversation context is preserved (placeholder excluded after first send)
      const secondCall = mockCreateResponse.mock.calls[1][0];
      expect(secondCall.instructions).toBe('Be detailed.');
      expect(secondCall.chat_context).toHaveLength(2);
      expect(secondCall.chat_context![0]).toMatchObject({
        role: 'user',
        content: 'Hello with concise instruction',
      });
      expect(secondCall.chat_context![1]).toMatchObject({
        role: 'assistant',
        content: 'This is a bot response',
      });
    });
  });

  describe('legacy tool response handling', () => {
    it('should not create a legacy tool response for a non-streaming response', async () => {
      const mockResponseWithToolData: SimplifiedResponseData = {
        ...mockSuccessResponse,
        toolCallData: {
          serverLabel: 'MCP Server',
          toolName: 'calculator_tool',
          toolArguments: '{"operation": "add"}',
          toolOutput: '{"result": 8}',
        },
      };

      mockCreateResponse.mockResolvedValueOnce(mockResponseWithToolData);

      const { result } = renderHook(() => useChatbotMessages(createDefaultHookProps()), {
        wrapper: createTrackingWrapper(trackEvent),
      });

      await act(async () => {
        await result.current.handleMessageSend('Calculate');
      });

      const botMessage = result.current.messages[1];

      expect(botMessage.toolResponse).toBeUndefined();
    });

    it('should not create a legacy tool response for a streaming response', async () => {
      const mockStreamingResponseWithToolData: SimplifiedResponseData = {
        ...mockSuccessResponse,
        toolCallData: {
          serverLabel: 'Streaming Server',
          toolName: 'stream_tool',
          toolArguments: '{"param": "test"}',
          toolOutput: '{"status": "completed"}',
        },
      };

      mockCreateResponse.mockImplementation(
        (_request: CreateResponseRequest, opts?: { onStreamData?: (chunk: string) => void }) => {
          if (opts?.onStreamData) {
            opts.onStreamData('Streaming content');
          }
          return Promise.resolve(mockStreamingResponseWithToolData);
        },
      );

      const { result } = renderHook(
        () => useChatbotMessages(createDefaultHookProps({ isStreamingEnabled: true })),
        { wrapper: createTrackingWrapper(trackEvent) },
      );

      await act(async () => {
        await result.current.handleMessageSend('Test streaming');
      });

      const botMessage = result.current.messages[1];

      expect(botMessage.toolResponse).toBeUndefined();
    });
  });

  describe('metrics handling', () => {
    it('should include metrics in non-streaming response', async () => {
      const mockResponseWithMetrics: SimplifiedResponseData = {
        ...mockSuccessResponse,
        metrics: mockMetrics,
      };

      mockCreateResponse.mockResolvedValueOnce(mockResponseWithMetrics);

      const { result } = renderHook(() => useChatbotMessages(createDefaultHookProps()), {
        wrapper: createTrackingWrapper(trackEvent),
      });

      await act(async () => {
        await result.current.handleMessageSend('Test message');
      });

      const botMessage = result.current.messages[1];

      expect(botMessage.metrics).toBeDefined();
      expect(botMessage.metrics?.latency_ms).toBe(1500);
      expect(botMessage.metrics?.usage?.total_tokens).toBe(60);
    });

    it('should include metrics in streaming response', async () => {
      const mockStreamingResponseWithMetrics: SimplifiedResponseData = {
        ...mockSuccessResponse,
        metrics: {
          ...mockMetrics,
          time_to_first_token_ms: 200,
        },
      };

      mockCreateResponse.mockImplementation(
        (_request: CreateResponseRequest, opts?: { onStreamData?: (chunk: string) => void }) => {
          if (opts?.onStreamData) {
            opts.onStreamData('Streaming content');
          }
          return Promise.resolve(mockStreamingResponseWithMetrics);
        },
      );

      const { result } = renderHook(
        () => useChatbotMessages(createDefaultHookProps({ isStreamingEnabled: true })),
        { wrapper: createTrackingWrapper(trackEvent) },
      );

      await act(async () => {
        await result.current.handleMessageSend('Test streaming');
      });

      const botMessage = result.current.messages[1];

      expect(botMessage.metrics).toBeDefined();
      expect(botMessage.metrics?.latency_ms).toBe(1500);
      expect(botMessage.metrics?.time_to_first_token_ms).toBe(200);
    });
  });

  describe('subscription', () => {
    it('should include subscription in payload when provided', async () => {
      mockCreateResponse.mockResolvedValueOnce(mockSuccessResponse);

      const { result } = renderHook(
        () => useChatbotMessages(createDefaultHookProps({ subscription: 'premium-subscription' })),
        { wrapper: createTrackingWrapper(trackEvent) },
      );

      await act(async () => {
        await result.current.handleMessageSend('Hello with subscription');
      });

      expect(mockCreateResponse).toHaveBeenCalledWith(
        expect.objectContaining({
          input: 'Hello with subscription',
          subscription: 'premium-subscription',
        }),
        expect.objectContaining({
          abortSignal: expect.any(Object),
        }),
      );
    });

    it('should omit subscription from payload when not provided', async () => {
      mockCreateResponse.mockResolvedValueOnce(mockSuccessResponse);

      const { result } = renderHook(() => useChatbotMessages(createDefaultHookProps()), {
        wrapper: createTrackingWrapper(trackEvent),
      });

      await act(async () => {
        await result.current.handleMessageSend('Hello without subscription');
      });

      const payload = mockCreateResponse.mock.calls[0][0];
      expect(payload).not.toHaveProperty('subscription');
    });

    it('should omit subscription from payload when subscription is empty string', async () => {
      mockCreateResponse.mockResolvedValueOnce(mockSuccessResponse);

      const { result } = renderHook(
        () => useChatbotMessages(createDefaultHookProps({ subscription: '' })),
        { wrapper: createTrackingWrapper(trackEvent) },
      );

      await act(async () => {
        await result.current.handleMessageSend('Hello with empty subscription');
      });

      expect(mockCreateResponse.mock.calls[0][0]).not.toHaveProperty('subscription');
    });
  });

  describe('multimodal input (vision)', () => {
    it('should construct multimodal input when fileId is provided', async () => {
      mockCreateResponse.mockResolvedValueOnce(mockSuccessResponse);

      const { result } = renderHook(() => useChatbotMessages(createDefaultHookProps()), {
        wrapper: createTrackingWrapper(trackEvent),
      });

      await act(async () => {
        await result.current.handleMessageSend('Describe this image', undefined, 'file-vision-123');
      });

      const payload = mockCreateResponse.mock.calls[0][0];
      expect(Array.isArray(payload.input)).toBe(true);
      expect(payload.input).toEqual([
        { type: 'input_text', text: 'Describe this image' },
        { type: 'input_image', file_id: 'file-vision-123' },
      ]);
    });

    it('should send only input_image when message text is empty', async () => {
      mockCreateResponse.mockResolvedValueOnce(mockSuccessResponse);

      const { result } = renderHook(() => useChatbotMessages(createDefaultHookProps()), {
        wrapper: createTrackingWrapper(trackEvent),
      });

      await act(async () => {
        await result.current.handleMessageSend('', undefined, 'file-vision-456');
      });

      const payload = mockCreateResponse.mock.calls[0][0];
      expect(payload.input).toEqual([{ type: 'input_image', file_id: 'file-vision-456' }]);
    });

    it('should send plain string input when no fileId is provided', async () => {
      mockCreateResponse.mockResolvedValueOnce(mockSuccessResponse);

      const { result } = renderHook(() => useChatbotMessages(createDefaultHookProps()), {
        wrapper: createTrackingWrapper(trackEvent),
      });

      await act(async () => {
        await result.current.handleMessageSend('Plain text message');
      });

      const payload = mockCreateResponse.mock.calls[0][0];
      expect(typeof payload.input).toBe('string');
      expect(payload.input).toBe('Plain text message');
    });

    it('should preserve multimodal content in chat_context for subsequent turns', async () => {
      // Need unique IDs so the multimodalContentRef map distinguishes user vs bot messages
      const mockGetId = jest.requireMock('~/app/utilities/utils').getId as jest.Mock;
      let idCounter = 0;
      mockGetId.mockImplementation(() => `msg-${idCounter++}`);
      const attachments: DocumentAttachment[] = [
        {
          file_id: 'file-document-789',
          filename: 'notes.txt',
          text: 'The project owner is Ada.',
          content_type: 'text/plain',
          size: 42,
        },
      ];

      try {
        mockCreateResponse.mockResolvedValue(mockSuccessResponse);

        const { result } = renderHook(
          () => useChatbotMessages(createDefaultHookProps({ documentAttachments: attachments })),
          { wrapper: createTrackingWrapper(trackEvent) },
        );

        // First turn: multimodal message with image
        await act(async () => {
          await result.current.handleMessageSend(
            'What is in this image?',
            undefined,
            'file-img-789',
          );
        });

        // Second turn: plain text follow-up
        await act(async () => {
          await result.current.handleMessageSend('Tell me more about it');
        });

        const secondPayload = mockCreateResponse.mock.calls[1][0];
        expect(secondPayload.chat_context).toHaveLength(2);
        expect(secondPayload.chat_context![0]).toMatchObject({
          role: 'user',
          content: [
            { type: 'input_text', text: 'What is in this image?' },
            { type: 'input_image', file_id: 'file-img-789' },
            { type: 'input_text', text: 'The project owner is Ada.' },
          ],
        });
        expect(secondPayload.chat_context![1]).toMatchObject({
          role: 'assistant',
          content: 'This is a bot response',
        });
      } finally {
        let restoreCounter = 0;
        mockGetId.mockImplementation(() => `mock-id-${restoreCounter++}`);
      }
    });
  });

  describe('inline image rendering', () => {
    it('should set extraContent.beforeMainContent as img element when imagePreview is provided', async () => {
      mockCreateResponse.mockResolvedValueOnce(mockSuccessResponse);
      const { result } = renderHook(() => useChatbotMessages(createDefaultHookProps()), {
        wrapper: createTrackingWrapper(trackEvent),
      });

      await act(async () => {
        await result.current.handleMessageSend('Describe this image', undefined, 'file-123', {
          previewUrl: 'blob:http://localhost/abc',
          fileName: 'photo.png',
        });
      });

      const userMessage = result.current.messages[0];
      expect(userMessage.role).toBe('user');
      expect(userMessage.content).toBe('Describe this image');
      expect(userMessage.extraContent).toBeDefined();
      expect(React.isValidElement(userMessage.extraContent?.beforeMainContent)).toBe(true);
    });

    it('should not include markdown image syntax in content when imagePreview is provided', async () => {
      mockCreateResponse.mockResolvedValueOnce(mockSuccessResponse);
      const { result } = renderHook(() => useChatbotMessages(createDefaultHookProps()), {
        wrapper: createTrackingWrapper(trackEvent),
      });

      await act(async () => {
        await result.current.handleMessageSend('Describe this image', undefined, 'file-123', {
          previewUrl: 'blob:http://localhost/abc',
          fileName: 'photo.png',
        });
      });

      const userMessage = result.current.messages[0];
      expect(userMessage.content).not.toContain('![');
      expect(userMessage.content).not.toContain('blob:');
    });

    it('should render content as empty string when only an image (no text) is sent', async () => {
      mockCreateResponse.mockResolvedValueOnce(mockSuccessResponse);
      const { result } = renderHook(() => useChatbotMessages(createDefaultHookProps()), {
        wrapper: createTrackingWrapper(trackEvent),
      });

      await act(async () => {
        await result.current.handleMessageSend('', undefined, 'file-123', {
          previewUrl: 'blob:http://localhost/abc',
          fileName: 'photo.png',
        });
      });

      const userMessage = result.current.messages[0];
      expect(userMessage.role).toBe('user');
      expect(userMessage.content).toBe('');
      expect(React.isValidElement(userMessage.extraContent?.beforeMainContent)).toBe(true);
    });

    it('should set content to text message when both image and text are provided', async () => {
      mockCreateResponse.mockResolvedValueOnce(mockSuccessResponse);
      const { result } = renderHook(() => useChatbotMessages(createDefaultHookProps()), {
        wrapper: createTrackingWrapper(trackEvent),
      });

      await act(async () => {
        await result.current.handleMessageSend('What is this?', undefined, 'file-123', {
          previewUrl: 'blob:http://localhost/abc',
          fileName: 'photo.png',
        });
      });

      const userMessage = result.current.messages[0];
      expect(userMessage.content).toBe('What is this?');
      expect(React.isValidElement(userMessage.extraContent?.beforeMainContent)).toBe(true);
    });

    it('should not set extraContent when no imagePreview is provided', async () => {
      mockCreateResponse.mockResolvedValueOnce(mockSuccessResponse);
      const { result } = renderHook(() => useChatbotMessages(createDefaultHookProps()), {
        wrapper: createTrackingWrapper(trackEvent),
      });

      await act(async () => {
        await result.current.handleMessageSend('Hello, bot!');
      });

      const userMessage = result.current.messages[0];
      expect(userMessage.content).toBe('Hello, bot!');
      expect(userMessage.extraContent).toBeUndefined();
    });
  });

  describe('inline audio playback', () => {
    const originalCreateObjectURL = URL.createObjectURL;
    const originalRevokeObjectURL = URL.revokeObjectURL;
    const createObjectURL = jest.fn(() => 'blob:audio-preview');
    const revokeObjectURL = jest.fn();

    beforeEach(() => {
      URL.createObjectURL = createObjectURL;
      URL.revokeObjectURL = revokeObjectURL;
    });

    afterEach(() => {
      URL.createObjectURL = originalCreateObjectURL;
      URL.revokeObjectURL = originalRevokeObjectURL;
    });

    it('should show audio without transcript text and keep the transcript in later context', async () => {
      mockCreateResponse.mockResolvedValue(mockSuccessResponse);
      const { result } = renderHook(() => useChatbotMessages(createDefaultHookProps()), {
        wrapper: createTrackingWrapper(trackEvent),
      });
      const file = new File(['audio-data'], 'recording.wav', { type: 'audio/wav' });

      await act(async () => {
        await result.current.handleMessageSend(
          'Transcribed speech',
          undefined,
          undefined,
          undefined,
          file,
          '',
        );
      });

      const userMessage = result.current.messages[0];
      const player = userMessage.extraContent?.beforeMainContent as React.ReactElement<{
        src: string;
      }>;
      expect(userMessage.content).toBe('');
      expect(userMessage.attachments).toBeUndefined();
      expect(player.type).toBe(AudioAttachmentTile);
      render(player, { wrapper: createTrackingWrapper(trackEvent) });
      const tile = screen.getByTestId('sent-audio-tile');
      expect(tile).toHaveStyle({ width: '18.75rem', maxWidth: '100%' });
      expect(within(tile).getByText('recording.wav')).toBeInTheDocument();
      expect(within(tile).getByText('WAV')).toBeInTheDocument();
      expect(within(tile).getByTestId('sent-audio-player')).toHaveAttribute(
        'src',
        'blob:audio-preview',
      );
      expect(within(tile).getByLabelText('Play recording.wav')).toHaveAttribute('controls');
      expect(within(tile).getByTestId('sent-audio-player')).toHaveStyle({ width: '100%' });
      expect(within(tile).queryByRole('button', { name: /remove/i })).not.toBeInTheDocument();
      expect(createObjectURL).toHaveBeenCalledWith(file);
      expect(mockCreateResponse.mock.calls[0][0].input).toBe('Transcribed speech');

      await act(async () => {
        await result.current.handleMessageSend('What sound was that?');
      });
      expect(mockCreateResponse.mock.calls[1][0].chat_context).toEqual([
        { role: 'user', content: 'Transcribed speech' },
        { role: 'assistant', content: 'This is a bot response' },
      ]);

      act(() => result.current.clearConversation());
      expect(revokeObjectURL).toHaveBeenCalledWith('blob:audio-preview');
    });

    it('should show only the typed question while keeping audio transcription in the request', async () => {
      mockCreateResponse.mockResolvedValue(mockSuccessResponse);
      const { result } = renderHook(() => useChatbotMessages(createDefaultHookProps()), {
        wrapper: createTrackingWrapper(trackEvent),
      });
      const file = new File(['audio-data'], 'recording.wav', { type: 'audio/wav' });

      await act(async () => {
        await result.current.handleMessageSend(
          'Transcribed speech\n\nWhat sound was that?',
          undefined,
          undefined,
          undefined,
          file,
          'What sound was that?',
        );
      });

      expect(result.current.messages[0].content).toBe('What sound was that?');
      expect(mockCreateResponse.mock.calls[0][0].input).toBe(
        'Transcribed speech\n\nWhat sound was that?',
      );
      await act(async () => {
        await result.current.handleMessageSend('Tell me more');
      });
      expect(mockCreateResponse.mock.calls[1][0].chat_context?.[0]).toEqual({
        role: 'user',
        content: 'Transcribed speech\n\nWhat sound was that?',
      });
      act(() => result.current.clearConversation());
    });

    it('should retain a playable audio attachment for each sent turn', async () => {
      createObjectURL
        .mockReturnValueOnce('blob:first-audio')
        .mockReturnValueOnce('blob:second-audio');
      mockCreateResponse.mockResolvedValue(mockSuccessResponse);
      const { result } = renderHook(() => useChatbotMessages(createDefaultHookProps()), {
        wrapper: createTrackingWrapper(trackEvent),
      });
      const firstFile = new File(['first-audio'], 'first.wav', { type: 'audio/wav' });
      const secondFile = new File(['second-audio'], 'second.wav', { type: 'audio/wav' });

      await act(async () => {
        await result.current.handleMessageSend(
          'First transcription',
          undefined,
          undefined,
          undefined,
          firstFile,
          '',
        );
      });
      await act(async () => {
        await result.current.handleMessageSend(
          'Second transcription',
          undefined,
          undefined,
          undefined,
          secondFile,
          '',
        );
      });

      expect(mockCreateResponse).toHaveBeenCalledTimes(2);
      expect(mockCreateResponse.mock.calls[1][0]).toMatchObject({
        input: 'Second transcription',
        chat_context: [
          { role: 'user', content: 'First transcription' },
          { role: 'assistant', content: 'This is a bot response' },
        ],
      });
      expect(result.current.messages[0].content).toBe('');
      expect(result.current.messages[2].content).toBe('');
      render(result.current.messages[0].extraContent?.beforeMainContent, {
        wrapper: createTrackingWrapper(trackEvent),
      });
      render(result.current.messages[2].extraContent?.beforeMainContent, {
        wrapper: createTrackingWrapper(trackEvent),
      });
      const tiles = screen.getAllByTestId('sent-audio-tile');
      expect(within(tiles[0]).getByText('first.wav')).toBeInTheDocument();
      expect(within(tiles[0]).getByTestId('sent-audio-player')).toHaveAttribute(
        'src',
        'blob:first-audio',
      );
      expect(within(tiles[1]).getByText('second.wav')).toBeInTheDocument();
      expect(within(tiles[1]).getByTestId('sent-audio-player')).toHaveAttribute(
        'src',
        'blob:second-audio',
      );
      act(() => result.current.clearConversation());
    });

    it('should keep document and image attachments alongside the audio tile', async () => {
      mockCreateResponse.mockResolvedValueOnce(mockSuccessResponse);
      const document: DocumentAttachment = {
        file_id: 'file-document-1',
        filename: 'notes.txt',
        text: 'Notes',
        content_type: 'text/plain',
        size: 5,
      };
      const { result } = renderHook(
        () => useChatbotMessages(createDefaultHookProps({ documentAttachments: [document] })),
        { wrapper: createTrackingWrapper(trackEvent) },
      );
      const file = new File(['audio-data'], 'recording.wav', { type: 'audio/wav' });

      await act(async () => {
        await result.current.handleMessageSend(
          'Transcribed speech',
          undefined,
          'file-image-1',
          { previewUrl: 'blob:image-preview', fileName: 'photo.png' },
          file,
        );
      });

      expect(result.current.messages[0].attachments).toEqual([
        { id: document.file_id, name: document.filename },
      ]);
      render(result.current.messages[0].extraContent?.beforeMainContent, {
        wrapper: createTrackingWrapper(trackEvent),
      });
      expect(screen.getByRole('img', { name: 'photo.png' })).toBeInTheDocument();
      expect(screen.getByTestId('sent-audio-tile')).toBeInTheDocument();
      expect(result.current.messages[0].documentAttachments).toEqual([document]);
      act(() => result.current.clearConversation());
    });

    it('should keep each pane audio URL until that pane unmounts', async () => {
      createObjectURL
        .mockReturnValueOnce('blob:first-pane')
        .mockReturnValueOnce('blob:second-pane');
      mockCreateResponse.mockResolvedValue(mockSuccessResponse);
      const firstPane = renderHook(() => useChatbotMessages(createDefaultHookProps()), {
        wrapper: createTrackingWrapper(trackEvent),
      });
      const secondPane = renderHook(() => useChatbotMessages(createDefaultHookProps()), {
        wrapper: createTrackingWrapper(trackEvent),
      });
      const file = new File(['audio-data'], 'recording.mp3', { type: 'audio/mpeg' });

      await act(async () => {
        await firstPane.result.current.handleMessageSend(
          'Speech',
          undefined,
          undefined,
          undefined,
          file,
        );
        await secondPane.result.current.handleMessageSend(
          'Speech',
          undefined,
          undefined,
          undefined,
          file,
        );
      });

      firstPane.unmount();
      expect(revokeObjectURL).toHaveBeenCalledWith('blob:first-pane');
      expect(revokeObjectURL).not.toHaveBeenCalledWith('blob:second-pane');

      secondPane.unmount();
      expect(revokeObjectURL).toHaveBeenCalledWith('blob:second-pane');
    });

    it('should clear audio URL tracking when URL.revokeObjectURL is unavailable', async () => {
      mockCreateResponse.mockResolvedValue(mockSuccessResponse);
      const { result } = renderHook(() => useChatbotMessages(createDefaultHookProps()), {
        wrapper: createTrackingWrapper(trackEvent),
      });
      const file = new File(['audio-data'], 'recording.wav', { type: 'audio/wav' });

      await act(async () => {
        await result.current.handleMessageSend(
          'Transcribed speech',
          undefined,
          'file-image-1',
          { previewUrl: 'blob:image-preview', fileName: 'photo.png' },
          file,
        );
      });

      URL.revokeObjectURL = undefined as unknown as typeof URL.revokeObjectURL;
      act(() => result.current.clearConversation());

      await act(async () => {
        await result.current.handleMessageSend(
          'Transcribed speech',
          undefined,
          undefined,
          undefined,
          file,
        );
      });
      expect(createObjectURL).toHaveBeenCalledTimes(2);
    });

    it('should unmount with audio when URL.revokeObjectURL is unavailable', async () => {
      mockCreateResponse.mockResolvedValue(mockSuccessResponse);
      const hook = renderHook(() => useChatbotMessages(createDefaultHookProps()), {
        wrapper: createTrackingWrapper(trackEvent),
      });

      await act(async () => {
        await hook.result.current.handleMessageSend(
          'Transcribed speech',
          undefined,
          undefined,
          undefined,
          new File(['audio-data'], 'recording.wav', { type: 'audio/wav' }),
        );
      });

      URL.revokeObjectURL = undefined as unknown as typeof URL.revokeObjectURL;
      expect(hook.unmount).not.toThrow();
    });
  });

  describe('thinking collapsible (non-streaming)', () => {
    it('should set extraContent.beforeMainContent on bot message when reasoningContent exists', async () => {
      const responseWithReasoning: SimplifiedResponseData = {
        ...mockSuccessResponse,
        reasoningContent: 'I need to think about this step by step...',
      };
      mockCreateResponse.mockResolvedValueOnce(responseWithReasoning);
      const { result } = renderHook(() => useChatbotMessages(createDefaultHookProps()), {
        wrapper: createTrackingWrapper(trackEvent),
      });

      await act(async () => {
        await result.current.handleMessageSend('Solve this puzzle');
      });

      const botMessage = result.current.messages[1];
      expect(botMessage.role).toBe('bot');
      expect(botMessage.extraContent).toBeDefined();
      expect(botMessage.extraContent?.beforeMainContent).toBeDefined();
      expect(botMessage.deepThinking).toBeUndefined();
    });

    it('should not set extraContent.beforeMainContent when no reasoningContent exists', async () => {
      mockCreateResponse.mockResolvedValueOnce(mockSuccessResponse);
      const { result } = renderHook(() => useChatbotMessages(createDefaultHookProps()), {
        wrapper: createTrackingWrapper(trackEvent),
      });

      await act(async () => {
        await result.current.handleMessageSend('Hello');
      });

      const botMessage = result.current.messages[1];
      expect(botMessage.role).toBe('bot');
      expect(botMessage.extraContent?.beforeMainContent).toBeUndefined();
      expect(botMessage.deepThinking).toBeUndefined();
    });
  });

  describe('streaming thinking collapsible', () => {
    it('should show reasoning in extraContent.beforeMainContent during streaming (not in content)', async () => {
      mockCreateResponse.mockImplementation(
        (
          _request: CreateResponseRequest,
          opts?: {
            onStreamData?: (chunk: string, clearPrevious?: boolean, isReasoning?: boolean) => void;
            abortSignal?: AbortSignal;
          },
        ) => {
          if (opts?.onStreamData) {
            opts.onStreamData('Let me think about this\n', false, true);
            opts.onStreamData('Step 1: analyze\n', false, true);
            opts.onStreamData('The answer is 42', false, false);
          }
          return Promise.resolve({
            ...mockSuccessResponse,
            content: 'The answer is 42',
            reasoningContent: 'Let me think about this\nStep 1: analyze',
          });
        },
      );

      const { result } = renderHook(
        () => useChatbotMessages(createDefaultHookProps({ isStreamingEnabled: true })),
        { wrapper: createTrackingWrapper(trackEvent) },
      );

      await act(async () => {
        await result.current.handleMessageSend('What is the meaning of life?');
      });

      const botMessage = result.current.messages[1];
      expect(botMessage.role).toBe('bot');
      expect(botMessage.extraContent?.beforeMainContent).toBeDefined();
      expect(React.isValidElement(botMessage.extraContent?.beforeMainContent)).toBe(true);
      expect(botMessage.deepThinking).toBeUndefined();
    });

    it('should include final answer in content after reasoning completes', async () => {
      mockCreateResponse.mockImplementation(
        (
          _request: CreateResponseRequest,
          opts?: {
            onStreamData?: (chunk: string, clearPrevious?: boolean, isReasoning?: boolean) => void;
            abortSignal?: AbortSignal;
          },
        ) => {
          if (opts?.onStreamData) {
            opts.onStreamData('thinking...\n', false, true);
            opts.onStreamData('The answer is 42', false, false);
          }
          return Promise.resolve({
            ...mockSuccessResponse,
            content: 'The answer is 42',
            reasoningContent: 'thinking...',
          });
        },
      );

      const { result } = renderHook(
        () => useChatbotMessages(createDefaultHookProps({ isStreamingEnabled: true })),
        { wrapper: createTrackingWrapper(trackEvent) },
      );

      await act(async () => {
        await result.current.handleMessageSend('Question');
      });

      const botMessage = result.current.messages[1];
      expect(botMessage.content).toBe('The answer is 42');
      expect(botMessage.extraContent?.beforeMainContent).toBeDefined();
    });

    it('should handle responses with no reasoning (direct answer)', async () => {
      mockCreateResponse.mockImplementation(
        (
          _request: CreateResponseRequest,
          opts?: {
            onStreamData?: (chunk: string, clearPrevious?: boolean, isReasoning?: boolean) => void;
            abortSignal?: AbortSignal;
          },
        ) => {
          if (opts?.onStreamData) {
            opts.onStreamData('Hello! How can I help?', false, false);
          }
          return Promise.resolve({
            ...mockSuccessResponse,
            content: 'Hello! How can I help?',
          });
        },
      );

      const { result } = renderHook(
        () => useChatbotMessages(createDefaultHookProps({ isStreamingEnabled: true })),
        { wrapper: createTrackingWrapper(trackEvent) },
      );

      await act(async () => {
        await result.current.handleMessageSend('Hi');
      });

      const botMessage = result.current.messages[1];
      expect(botMessage.content).toBe('Hello! How can I help?');
      expect(botMessage.extraContent?.beforeMainContent).toBeUndefined();
    });

    it('should handle responses with only reasoning (no answer tokens)', async () => {
      mockCreateResponse.mockImplementation(
        (
          _request: CreateResponseRequest,
          opts?: {
            onStreamData?: (chunk: string, clearPrevious?: boolean, isReasoning?: boolean) => void;
            abortSignal?: AbortSignal;
          },
        ) => {
          if (opts?.onStreamData) {
            opts.onStreamData('Deep thoughts...\n', false, true);
          }
          return Promise.resolve({
            ...mockSuccessResponse,
            content: '',
            reasoningContent: 'Deep thoughts...',
          });
        },
      );

      const { result } = renderHook(
        () => useChatbotMessages(createDefaultHookProps({ isStreamingEnabled: true })),
        { wrapper: createTrackingWrapper(trackEvent) },
      );

      await act(async () => {
        await result.current.handleMessageSend('Think');
      });

      const botMessage = result.current.messages[1];
      expect(botMessage.extraContent?.beforeMainContent).toBeDefined();
    });
  });

  describe('reasoning effort in payload', () => {
    it('reasoning field is never sent in request payload', async () => {
      mockCreateResponse.mockResolvedValueOnce(mockSuccessResponse);
      const { result } = renderHook(() => useChatbotMessages(createDefaultHookProps()), {
        wrapper: createTrackingWrapper(trackEvent),
      });

      await act(async () => {
        await result.current.handleMessageSend('Hello');
      });

      const payload = mockCreateResponse.mock.calls[0][0];
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      expect((payload as any).reasoning).toBeUndefined();
    });
  });

  // ─── Tracing headers (X-Session-ID) ───────────────────────────────────────

  describe('tracing headers', () => {
    it('sends X-Session-ID header when isTracingEnabled is true', async () => {
      mockCreateResponse.mockResolvedValueOnce(mockSuccessResponse);

      const { result } = renderHook(
        () => useChatbotMessages(createDefaultHookProps({ isTracingEnabled: true })),
        { wrapper: createTrackingWrapper(trackEvent) },
      );

      await act(async () => {
        await result.current.handleMessageSend('hello');
      });

      expect(mockCreateResponse).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          headers: expect.objectContaining({ 'X-Session-ID': expect.any(String) }),
        }),
      );
    });

    it.each([true, false])(
      'sends the MaaS tenant header next to X-Session-ID (streaming: %s)',
      async (isStreamingEnabled) => {
        mockCreateResponse.mockResolvedValueOnce(mockSuccessResponse);

        const { result } = renderHook(
          () =>
            useChatbotMessages(
              createDefaultHookProps({ isTracingEnabled: true, isStreamingEnabled }),
            ),
          { wrapper: createTrackingWrapper(trackEvent, T2TenantProvider) },
        );

        await act(async () => {
          await result.current.handleMessageSend('hello');
        });

        expect(mockCreateResponse).toHaveBeenCalledTimes(1);
        expect(mockCreateResponse.mock.calls[0][1]?.headers).toEqual({
          ...T2_TENANT_OPTIONS.headers,
          'X-Session-ID': expect.any(String),
        });
      },
    );

    it('does not send X-Session-ID header when isTracingEnabled is false', async () => {
      mockCreateResponse.mockResolvedValueOnce(mockSuccessResponse);

      const { result } = renderHook(
        () => useChatbotMessages(createDefaultHookProps({ isTracingEnabled: false })),
        { wrapper: createTrackingWrapper(trackEvent) },
      );

      await act(async () => {
        await result.current.handleMessageSend('hello');
      });

      expect(mockCreateResponse).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          headers: {},
        }),
      );
    });

    it('does not send X-Session-ID header by default', async () => {
      mockCreateResponse.mockResolvedValueOnce(mockSuccessResponse);

      const { result } = renderHook(() => useChatbotMessages(createDefaultHookProps()), {
        wrapper: createTrackingWrapper(trackEvent),
      });

      await act(async () => {
        await result.current.handleMessageSend('hello');
      });

      expect(mockCreateResponse).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          headers: {},
        }),
      );
    });

    it('uses a stable session ID across multiple sends', async () => {
      mockCreateResponse
        .mockResolvedValueOnce(mockSuccessResponse)
        .mockResolvedValueOnce(mockSuccessResponse);

      const { result } = renderHook(
        () => useChatbotMessages(createDefaultHookProps({ isTracingEnabled: true })),
        { wrapper: createTrackingWrapper(trackEvent) },
      );

      await act(async () => {
        await result.current.handleMessageSend('first');
      });

      const firstCallHeaders = mockCreateResponse.mock.calls[0][1]?.headers as
        Record<string, string> | undefined;
      const firstSessionId = firstCallHeaders?.['X-Session-ID'];

      await act(async () => {
        await result.current.handleMessageSend('second');
      });

      const secondCallHeaders = mockCreateResponse.mock.calls[1][1]?.headers as
        Record<string, string> | undefined;
      const secondSessionId = secondCallHeaders?.['X-Session-ID'];

      expect(firstSessionId).toBeDefined();
      expect(firstSessionId).toBe(secondSessionId);
    });
  });
});
