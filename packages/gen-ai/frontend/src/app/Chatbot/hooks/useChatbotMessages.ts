/* eslint-disable camelcase */
import { useTrackEvent } from '@odh-dashboard/analytics/react';
import * as React from 'react';
import { MessageProps } from '@patternfly/chatbot';
import { Modality } from '~/app/tracking/playgroundMultimodalTrackingConstants';
import userAvatar from '~/app/bgimages/user_avatar.svg';
import { getId, getLlamaModelDisplayName, splitLlamaModelId } from '~/app/utilities/utils';
import {
  ApiError,
  ChatMessageRole,
  CreateResponseRequest,
  FileCitationAnnotation,
  FileSearchCallData,
  GuardrailInlineConfig,
  isApiError,
  InputContentPart,
  MCPServerFromAPI,
  ResponseMetrics,
  StreamingToolCall,
  TokenInfo,
  ToolCallStreamEvent,
  ClassifiedError,
  DocumentAttachment,
} from '~/app/types';
import {
  ERROR_MESSAGES,
  GUARDRAIL_ERROR_CODES,
  GUARDRAIL_INPUT_PROMPT,
  GUARDRAIL_OUTPUT_PROMPT,
  GUARDRAIL_MESSAGES,
} from '~/app/Chatbot/const';
import { getSelectedServersForAPI } from '~/app/utilities/mcp';
import { ServerStatusInfo } from '~/app/hooks/useMCPServerStatuses';
import { classifyError } from '~/app/utilities/errorClassifier';
import { useMaaSTenant } from '~/app/context/MaaSTenantContext';
import { useGenAiAPI } from '~/app/hooks/useGenAiAPI';
import { ChatbotContext } from '~/app/context/ChatbotContext';
import { useChatbotConfigStore } from '~/app/Chatbot/store';
import { StreamingThinkingSection } from '~/app/Chatbot/components/StreamingThinkingSection';
import AudioAttachmentTile from '~/app/Chatbot/components/AudioAttachmentTile';
import { PLAYGROUND_AGENT_EVENTS } from '~/app/tracking/playgroundAgentTrackingConstants';
import { getDocumentTrackingFileType } from '~/app/tracking/playgroundDocumentTrackingConstants';

export type GuardrailsConfig = {
  enabled: boolean;
  guardrail: string;
  userInputEnabled: boolean;
  modelOutputEnabled: boolean;
  guardrailSubscription: string;
};

// Extended message type that includes metrics data for display
export type ChatbotMessageProps = MessageProps & {
  metrics?: ResponseMetrics;
  errorClassification?: ClassifiedError;
  onRetryError?: () => void;
  fileSearchData?: FileSearchCallData;
  annotations?: FileCitationAnnotation[];
  citationMap?: Map<string, number>;
  toolCalls?: StreamingToolCall[];
  isTextStreaming?: boolean;
  /** True only after the stream has reached its terminal event. */
  isToolCallStreamComplete?: boolean;
  attachmentWarning?: 'general' | 'near-limit' | 'context-exceeded';
  /**
   * Full document metadata retained with the sent message so its attachment
   * card can reopen the extracted text that was included in the prompt.
   */
  documentAttachments?: DocumentAttachment[];
};

const isDocumentContextWindowExceeded = (error: ApiError): boolean => {
  const errorCode = error.error.code.toLowerCase();
  const errorMessage = error.error.message.toLowerCase();

  return (
    ['context_length', 'context_length_exceeded', 'stream_context'].includes(errorCode) ||
    (errorCode === 'invalid_prompt' && errorMessage.includes('maximum context length'))
  );
};

export interface UseChatbotMessagesReturn {
  messages: ChatbotMessageProps[];
  isMessageSendButtonDisabled: boolean;
  isLoading: boolean;
  isStreamingWithoutContent: boolean;
  handleMessageSend: (
    message: string,
    compareID?: string,
    fileId?: string,
    imagePreview?: { previewUrl: string; fileName: string },
    audioFile?: File,
    displayMessage?: string,
  ) => Promise<void>;
  handleStopStreaming: () => void;
  clearConversation: () => void;
  scrollToBottomRef: React.RefObject<HTMLDivElement>;
  /** Metrics from the last bot response (latency, tokens, TTFT) */
  lastResponseMetrics: ResponseMetrics | null;
  /** Display name of the selected model (for showing in message headers) */
  modelDisplayName: string;
}

interface UseChatbotMessagesProps {
  configId: string;
  modelId: string;
  systemInstruction: string;
  isRagEnabled: boolean;
  knowledgeMode: 'inline' | 'external';
  username?: string;
  isStreamingEnabled: boolean;
  temperature: number;
  currentVectorStoreId: string | null;
  selectedServerIds: string[];
  // MCP data as props (instead of contexts)
  mcpServers: MCPServerFromAPI[];
  mcpServerStatuses: Map<string, ServerStatusInfo>;
  mcpServerTokens: Map<string, TokenInfo>;
  toolSelections?: (ns: string, url: string) => string[] | undefined;
  namespace?: string;
  // Guardrails configuration
  guardrailsConfig?: GuardrailsConfig;
  // MaaS subscription name for API key generation
  subscription?: string;
  // Tracing
  isTracingEnabled?: boolean;
  // Compare-mode analytics
  configIndex?: number;
  isCompareMode?: boolean;
  isGuardrailEnabled?: boolean;
  promptVersion?: number;
  promptName?: string;
  // Multimodal tracking
  hasAudioInCurrentMessage?: boolean;
  hasImageInConversation?: boolean;
  hasAudioInConversation?: boolean;
  isProfileDirty?: boolean;
  documentAttachments?: DocumentAttachment[];
}

const useChatbotMessages = ({
  configId,
  modelId,
  systemInstruction,
  isRagEnabled,
  knowledgeMode,
  username,
  isStreamingEnabled,
  temperature,
  currentVectorStoreId,
  selectedServerIds,
  mcpServers,
  mcpServerStatuses,
  mcpServerTokens,
  toolSelections,
  namespace,
  guardrailsConfig,
  subscription,
  isTracingEnabled,
  configIndex,
  isCompareMode,
  isGuardrailEnabled,
  promptVersion,
  promptName,
  hasAudioInCurrentMessage,
  hasImageInConversation,
  hasAudioInConversation,
  isProfileDirty,
  documentAttachments = [],
}: UseChatbotMessagesProps): UseChatbotMessagesReturn => {
  const trackEvent = useTrackEvent();
  const [messages, setMessages] = React.useState<ChatbotMessageProps[]>([]);
  const [isMessageSendButtonDisabled, setIsMessageSendButtonDisabled] = React.useState(false);
  const [isLoading, setIsLoading] = React.useState(false);

  // Track whether streaming content has been received (avoids stale messages in error handler)
  const streamingReceivedRef = React.useRef(false);
  const [isStreamingWithoutContent, setIsStreamingWithoutContent] = React.useState(false);
  const [lastResponseMetrics, setLastResponseMetrics] = React.useState<ResponseMetrics | null>(
    null,
  );
  const scrollToBottomRef = React.useRef<HTMLDivElement>(null);
  const timeoutRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const abortControllerRef = React.useRef<AbortController | null>(null);
  const isStoppingStreamRef = React.useRef<boolean>(false);
  const isClearingRef = React.useRef<boolean>(false);
  // Keep messages in a ref for handleRetry to access latest state
  const messagesRef = React.useRef<ChatbotMessageProps[]>(messages);
  // Keep handleMessageSend in a ref for handleRetry to access latest function
  const handleMessageSendRef = React.useRef<
    | ((
        message: string,
        compareID?: string,
        fileId?: string,
        imagePreview?: { previewUrl: string; fileName: string },
        audioFile?: File,
        displayMessage?: string,
        retryMessageId?: string,
      ) => Promise<void>)
    | null
  >(null);
  const multimodalContentRef = React.useRef<Map<string, string | InputContentPart[]>>(new Map());
  const imagePreviewRef = React.useRef<Map<string, { previewUrl: string; fileName: string }>>(
    new Map(),
  );
  const audioFileUrlRef = React.useRef<Map<File, string>>(new Map());
  const sessionIdRef = React.useRef<string>(getId());
  const { api, apiAvailable } = useGenAiAPI();
  const { requestOptions: tenantOptions } = useMaaSTenant();
  const { aiModels } = React.useContext(ChatbotContext);

  const modelDisplayName = React.useMemo(
    () => (modelId ? getLlamaModelDisplayName(modelId, aiModels) || modelId : 'Bot'),
    [modelId, aiModels],
  );

  const getSelectedServersForAPICallback = React.useCallback(
    () =>
      getSelectedServersForAPI(
        selectedServerIds,
        mcpServers,
        mcpServerStatuses,
        mcpServerTokens,
        toolSelections,
        namespace,
      ),
    [selectedServerIds, mcpServers, mcpServerStatuses, mcpServerTokens, toolSelections, namespace],
  );

  // Build the inline guardrail_config object from the current guardrails selection.
  // Prompt presence drives enablement — no separate boolean flags needed.
  const buildGuardrailConfig = React.useCallback((): GuardrailInlineConfig | undefined => {
    if (!guardrailsConfig?.enabled || !guardrailsConfig.guardrail) {
      return undefined;
    }

    const { userInputEnabled, modelOutputEnabled } = guardrailsConfig;

    // Don't send guardrail_config when both toggles are off
    if (!userInputEnabled && !modelOutputEnabled) {
      return undefined;
    }

    const { providerId, id: baseGuardrailModelId } = splitLlamaModelId(guardrailsConfig.guardrail);
    const isMaaS = providerId.startsWith('maas-');

    // Resolve model_source_type the same way as the main model: look up in aiModels
    const guardrailAIModel = aiModels.find((m) => m.model_id === baseGuardrailModelId);
    const guardrailSourceType = isMaaS
      ? 'maas'
      : (guardrailAIModel?.model_source_type ?? 'namespace');

    const config: GuardrailInlineConfig = {
      guardrail_model: guardrailsConfig.guardrail,
      guardrail_model_source_type: guardrailSourceType,
      ...(userInputEnabled && { input_prompt: GUARDRAIL_INPUT_PROMPT }),
      ...(modelOutputEnabled && { output_prompt: GUARDRAIL_OUTPUT_PROMPT }),
    };

    if (guardrailSourceType === 'maas' && guardrailsConfig.guardrailSubscription) {
      config.guardrail_subscription = guardrailsConfig.guardrailSubscription;
    }

    return config;
  }, [guardrailsConfig, aiModels]);

  // Cleanup timeout and abort controller on unmount
  React.useEffect(
    () => () => {
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current);
      }
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
    },
    [],
  );

  // Sync messagesRef with messages state for handleRetry
  React.useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  // Update initial message name with the initially selected model (runs once on mount)
  React.useEffect(() => {
    setMessages((prev) =>
      prev.length === 1 && prev[0].role === 'bot' && prev[0].name !== modelDisplayName
        ? [{ ...prev[0], name: modelDisplayName }]
        : prev,
    );
  }, [modelDisplayName]);

  // Auto-scroll to bottom when messages change
  React.useEffect(() => {
    if (scrollToBottomRef.current) {
      scrollToBottomRef.current.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages]);

  // Create a collapsible thinking section (no Card wrapper) to display reasoning content
  const createThinkingCollapsible = React.useCallback(
    (reasoningText: string): React.ReactNode =>
      React.createElement(StreamingThinkingSection, { reasoningText, isComplete: true }),
    [],
  );

  const updateToolCalls = React.useCallback((botMessageId: string, event: ToolCallStreamEvent) => {
    const { item } = event;
    const { item_id: itemId } = event;
    const id = itemId ?? item?.id;
    const isToolItem = item?.type === 'file_search_call' || item?.type === 'mcp_call';

    if (!id || (!isToolItem && !event.type.includes('call'))) {
      return;
    }

    setMessages((previousMessages) =>
      previousMessages.map((message) => {
        if (message.id !== botMessageId) {
          return message;
        }

        const currentCalls = message.toolCalls ?? [];
        const currentCall = currentCalls.find((toolCall) => toolCall.id === id);
        if (!currentCall && !isToolItem) {
          return message;
        }

        const completed =
          event.type === 'response.output_item.done' || event.type.endsWith('.completed');
        const failed =
          event.type.endsWith('.failed') || item?.status === 'failed' || Boolean(item?.error);
        const output = item?.results
          ? JSON.stringify(item.results, null, 2)
          : (item?.output ?? currentCall?.output);
        const argumentsText = event.type.endsWith('.delta')
          ? `${currentCall?.arguments ?? ''}${event.delta ?? ''}`
          : (event.arguments ?? item?.arguments ?? item?.queries?.[0] ?? currentCall?.arguments);
        const nextCall: StreamingToolCall = {
          id,
          type: item?.type ?? currentCall?.type ?? 'mcp_call',
          name:
            item?.name ??
            currentCall?.name ??
            (item?.type === 'file_search_call' ? 'file_search' : 'MCP tool'),
          category:
            item?.type === 'file_search_call' || currentCall?.category === 'RAG' ? 'RAG' : 'MCP',
          status: failed ? 'failed' : completed ? 'completed' : 'in_progress',
          serverLabel: item?.server_label ?? currentCall?.serverLabel,
          arguments: argumentsText,
          output,
          error: item?.error ?? currentCall?.error,
          startedAt: currentCall?.startedAt ?? Date.now(),
          ...(completed || failed
            ? { completedAt: Date.now() }
            : currentCall?.completedAt
              ? { completedAt: currentCall.completedAt }
              : {}),
        };

        return {
          ...message,
          // Tool activity is visible response activity. Stop the PatternFly loading
          // ellipsis immediately so the tool list renders before text starts streaming.
          isLoading: false,
          toolCalls: currentCall
            ? currentCalls.map((toolCall) => (toolCall.id === id ? nextCall : toolCall))
            : [...currentCalls, nextCall],
        };
      }),
    );
  }, []);

  const handleStopStreaming = React.useCallback(() => {
    if (abortControllerRef.current) {
      isStoppingStreamRef.current = true;

      // Track stop button click
      trackEvent('Playground Query Stopped', {
        isStreaming: isStreamingEnabled,
        isRag: isRagEnabled,
        hasImage: hasImageInConversation ?? false,
        hasAudio: hasAudioInConversation ?? false,
      });

      // Clear any pending streaming updates to prevent them from overwriting the stop message
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current);
        timeoutRef.current = null;
      }
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
  }, [
    trackEvent,
    isStreamingEnabled,
    isRagEnabled,
    hasImageInConversation,
    hasAudioInConversation,
  ]);

  const clearConversation = React.useCallback(() => {
    // Mark that we're clearing (not just stopping)
    isClearingRef.current = true;

    // Clean up any pending timeouts first
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }

    // Abort any ongoing requests without showing stop message
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }

    setMessages([]);
    setIsMessageSendButtonDisabled(false);
    setIsLoading(false);
    setIsStreamingWithoutContent(false);
    setLastResponseMetrics(null);
    isStoppingStreamRef.current = false;
    multimodalContentRef.current.clear();
    if (typeof URL.revokeObjectURL === 'function') {
      imagePreviewRef.current.forEach(({ previewUrl }) => URL.revokeObjectURL(previewUrl));
      audioFileUrlRef.current.forEach((previewUrl) => URL.revokeObjectURL(previewUrl));
    }
    imagePreviewRef.current.clear();
    audioFileUrlRef.current.clear();

    // Reset clearing flag after state updates complete
    // Use setTimeout to ensure this runs after React finishes all state updates
    setTimeout(() => {
      isClearingRef.current = false;
    }, 0);
  }, []);

  const handleMessageSend = async (
    message: string,
    compareID?: string,
    fileId?: string,
    imagePreview?: { previewUrl: string; fileName: string },
    audioFile?: File,
    displayMessage?: string,
    retryMessageId?: string,
  ) => {
    // Reset streaming content tracker for new message
    streamingReceivedRef.current = false;

    const extraContent: Record<string, React.ReactNode> = {};
    if (imagePreview) {
      extraContent.beforeMainContent = React.createElement('img', {
        src: imagePreview.previewUrl,
        alt: imagePreview.fileName,
        className: 'chatbot-inline-image',
        style: {
          maxWidth: '300px',
          maxHeight: '300px',
          width: 'auto',
          height: 'auto',
          objectFit: 'contain' as const,
          borderRadius: 'var(--pf-t--global--border--radius--medium)',
          display: 'block',
          marginBottom: 'var(--pf-t--global--spacer--sm)',
        },
      });
    }
    let audioPreviewUrl = audioFile ? audioFileUrlRef.current.get(audioFile) : undefined;
    if (audioFile && !audioPreviewUrl) {
      audioPreviewUrl = URL.createObjectURL(audioFile);
      audioFileUrlRef.current.set(audioFile, audioPreviewUrl);
    }
    if (audioFile && audioPreviewUrl) {
      const audioTile = React.createElement(AudioAttachmentTile, {
        fileName: audioFile.name,
        src: audioPreviewUrl,
        testId: 'sent-audio-tile',
        playerTestId: 'sent-audio-player',
      });
      extraContent.beforeMainContent = extraContent.beforeMainContent
        ? React.createElement(React.Fragment, null, extraContent.beforeMainContent, audioTile)
        : audioTile;
    }
    const userMessage: ChatbotMessageProps = {
      id: getId(),
      role: 'user',
      content: displayMessage ?? message,
      name: username || 'User',
      avatar: userAvatar,
      timestamp: new Date().toLocaleString(),
      ...(documentAttachments.length > 0 && { documentAttachments }),
      ...(documentAttachments.length > 0 && {
        attachments: documentAttachments.map(({ file_id, filename }) => ({
          id: file_id,
          name: filename,
        })),
      }),
      ...(Object.keys(extraContent).length > 0 && { extraContent }),
    };

    // Track blob URL for cleanup on unmount/clearConversation
    if (imagePreview) {
      imagePreviewRef.current.set(userMessage.id!, imagePreview);
    }

    // Build multimodal input when a vision file_id is provided
    let input: string | InputContentPart[] = message;
    if (fileId) {
      const parts: InputContentPart[] = [];
      if (message.trim()) {
        parts.push({ type: 'input_text', text: message });
      }
      parts.push({ type: 'input_image', file_id: fileId });
      input = parts;
      multimodalContentRef.current.set(userMessage.id!, parts);
    }
    if (audioFile && !fileId) {
      multimodalContentRef.current.set(userMessage.id!, input);
    }

    setMessages((prev) => [...prev, userMessage]);
    setIsMessageSendButtonDisabled(true);
    setIsLoading(true);

    // For streaming, we'll track if we have content separately
    if (isStreamingEnabled) {
      setIsStreamingWithoutContent(true);
    }

    let botMessageId: string | undefined;

    try {
      // Create placeholder bot message FIRST (before any validation that could throw)
      // This ensures error handling can update the message consistently
      botMessageId = getId();
      const requestStartTime = Date.now();
      const placeholderBotMessage: ChatbotMessageProps = {
        id: botMessageId,
        role: 'bot',
        content: '',
        name: modelDisplayName,
        isLoading: true,
        isToolCallStreamComplete: false,
        timestamp: new Date().toLocaleString(),
        metrics: { latency_ms: 0 },
      };
      setMessages((prevMessages) => [...prevMessages, placeholderBotMessage]);

      if (!modelId) {
        throw new Error(ERROR_MESSAGES.NO_MODEL_OR_SOURCE);
      }

      const selectedMcpServers = getSelectedServersForAPICallback();

      // Get guardrail config based on user configuration
      const guardrailConfig = buildGuardrailConfig();

      // Find the selected model to get its model_source_type
      // Strip provider prefix from LlamaStack model ID (e.g., "endpoint-1/gpt-4o" → "gpt-4o")
      const { id: baseModelId } = splitLlamaModelId(modelId);
      const selectedModel = aiModels.find((model) => model.model_id === baseModelId);

      const responsesPayload: CreateResponseRequest = {
        input,
        model: modelId,
        ...(isRagEnabled &&
          currentVectorStoreId && {
            vector_store_ids: [currentVectorStoreId],
          }),
        chat_context: messages
          .filter(
            (msg) =>
              (msg.content || multimodalContentRef.current.has(msg.id!)) &&
              !msg.errorClassification &&
              msg.id !== retryMessageId,
          )
          .map((msg) => {
            const content = multimodalContentRef.current.get(msg.id!) || msg.content || '';
            const attachmentText = msg.documentAttachments
              ?.map((attachment) => attachment.text)
              .filter(Boolean)
              .join('\n\n');
            const contentWithAttachmentText = attachmentText
              ? Array.isArray(content)
                ? [...content, { type: 'input_text' as const, text: attachmentText }]
                : typeof content === 'string'
                  ? [content, attachmentText].filter(Boolean).join('\n\n')
                  : content
              : content;

            return {
              role:
                msg.role === ChatMessageRole.USER
                  ? ChatMessageRole.USER
                  : ChatMessageRole.ASSISTANT,
              content: contentWithAttachmentText,
            };
          })
          .filter((msg) => msg.content),
        instructions: systemInstruction,
        stream: isStreamingEnabled,
        temperature,
        ...(selectedMcpServers.length > 0 && { mcp_servers: selectedMcpServers }),
        ...(guardrailConfig && { guardrail_config: guardrailConfig }),
        ...(selectedModel?.model_source_type && {
          model_source_type: selectedModel.model_source_type,
        }),
        ...(subscription && { subscription }),
        ...(documentAttachments.length > 0 && {
          attachments: documentAttachments.map(({ file_id, filename, text }) => ({
            file_id,
            filename,
            text,
          })),
        }),
      };

      const hasImage = !!fileId;
      const hasAudio = hasAudioInCurrentMessage ?? false;
      const modality: Modality = (() => {
        if (hasImage && hasAudio) {
          return 'imageaudio';
        }
        if (hasImage) {
          return 'image';
        }
        if (hasAudio) {
          return 'audio';
        }
        return 'text';
      })();

      const { profileApplied } = useChatbotConfigStore.getState();
      trackEvent('Playground Query Submitted', {
        configID: configIndex ?? 0,
        compareMode: isCompareMode ?? false,
        compareID: compareID || '',
        modelName: modelDisplayName,
        guardrailOn: isGuardrailEnabled ?? false,
        isRag: isRagEnabled,
        countofMCP: selectedMcpServers.length,
        isStreaming: isStreamingEnabled,
        promptSource: useChatbotConfigStore.getState().getPromptSourceType(configId),
        promptVersion: promptVersion ?? 0,
        promptName: promptName ?? '',
        ragSource: isRagEnabled ? (knowledgeMode === 'inline' ? 'upload' : 'vectorstore') : '',
        selectedCollectionId: isRagEnabled ? (currentVectorStoreId ?? '') : '',
        hasImage,
        hasAudio,
        modality,
        hasDocumentAttachments: documentAttachments.length > 0,
        documentAttachmentCount: documentAttachments.length,
        documentFileTypes: documentAttachments.map((attachment) =>
          getDocumentTrackingFileType(attachment.filename),
        ),
        externalProviderRouted: selectedModel?.model_source_type === 'custom_endpoint',
        // The current Playground does not warn or truncate document text before submission.
        contextWindowWarningShown: false,
        contentTruncated: false,
        hasLoadedAgent: profileApplied,
        agentSavedState: profileApplied
          ? isProfileDirty
            ? 'unsaved_changes'
            : 'saved'
          : 'temporary_session',
        tracingEnabled: !!isTracingEnabled,
      });

      if (!apiAvailable) {
        throw new Error('API is not available');
      }

      // Create abort controller for this request (works for both streaming and non-streaming)
      abortControllerRef.current = new AbortController();

      const requestHeaders: Record<string, string> = {
        ...tenantOptions.headers,
        ...(isTracingEnabled && { 'X-Session-ID': sessionIdRef.current }),
      };

      if (isStreamingEnabled) {
        // Handle streaming response with line-by-line display like ChatGPT
        const completeLines: string[] = [];
        let currentPartialLine = '';
        let isInReasoningPhase = false;

        // Progressive metrics tracking (updates per SSE event)
        let firstTokenTime: number | undefined;
        let streamedResponseBytes = 0;

        // Separate accumulators for reasoning content (streamed inside collapsible)
        const reasoningLines: string[] = [];
        let reasoningPartialLine = '';
        let finalReasoningText = '';

        const updateReasoningDisplay = () => {
          const reasoningDisplay =
            reasoningLines.join('\n') +
            (reasoningPartialLine
              ? (reasoningLines.length > 0 ? '\n' : '') + reasoningPartialLine
              : '');

          setMessages((prevMessages) =>
            prevMessages.map((msg) =>
              msg.id === botMessageId
                ? {
                    ...msg,
                    content: '',
                    isLoading: false,
                    extraContent: {
                      ...msg.extraContent,
                      beforeMainContent: React.createElement(StreamingThinkingSection, {
                        reasoningText: reasoningDisplay,
                        isComplete: false,
                      }),
                    },
                  }
                : msg,
            ),
          );
        };

        const updateMessage = (showPartialLine = true, hasContent = false) => {
          // Combine complete lines with current partial line for display
          const displayContent =
            completeLines.join('\n') +
            (showPartialLine && currentPartialLine
              ? (completeLines.length > 0 ? '\n' : '') + currentPartialLine
              : '');

          const thinkingExtra = finalReasoningText
            ? {
                extraContent: {
                  beforeMainContent: React.createElement(StreamingThinkingSection, {
                    reasoningText: finalReasoningText,
                    isComplete: true,
                  }),
                },
              }
            : {};

          const progressiveMetrics: ResponseMetrics = {
            latency_ms: Date.now() - requestStartTime,
            ...(firstTokenTime && {
              time_to_first_token_ms: firstTokenTime - requestStartTime,
            }),
            response_size_bytes: streamedResponseBytes,
          };

          setMessages((prevMessages) =>
            prevMessages.map((msg) =>
              msg.id === botMessageId
                ? {
                    ...msg,
                    content: displayContent,
                    isLoading: !hasContent,
                    isTextStreaming: hasContent,
                    ...thinkingExtra,
                    metrics: progressiveMetrics,
                  }
                : msg,
            ),
          );
        };

        const streamingResponse = await api.createResponse(responsesPayload, {
          abortSignal: abortControllerRef.current.signal,
          headers: requestHeaders,
          onStreamData: (chunk: string, clearPrevious?: boolean, isReasoning?: boolean) => {
            if (clearPrevious) {
              completeLines.length = 0;
              currentPartialLine = '';
            }

            // Handle reasoning tokens: stream live inside the collapsible
            if (isReasoning) {
              isInReasoningPhase = true;

              if (chunk && isStreamingWithoutContent) {
                setIsStreamingWithoutContent(false);
              }

              reasoningPartialLine += chunk;
              const lines = reasoningPartialLine.split('\n');
              if (lines.length > 1) {
                reasoningLines.push(...lines.slice(0, -1));
                reasoningPartialLine = lines[lines.length - 1];
                updateReasoningDisplay();
              } else if (!isStoppingStreamRef.current) {
                if (timeoutRef.current) {
                  clearTimeout(timeoutRef.current);
                }
                timeoutRef.current = setTimeout(() => updateReasoningDisplay(), 50);
              }
              return;
            }

            // First answer token: save reasoning, auto-collapse thinking section
            if (isInReasoningPhase) {
              isInReasoningPhase = false;
              finalReasoningText =
                reasoningLines.join('\n') +
                (reasoningPartialLine
                  ? (reasoningLines.length > 0 ? '\n' : '') + reasoningPartialLine
                  : '');
              completeLines.length = 0;
              currentPartialLine = '';
            }

            // Track if we have any content
            const hasAnyContent =
              completeLines.length > 0 || currentPartialLine.length > 0 || chunk.length > 0;

            // Record first answer token time for TTFT
            if (chunk && !firstTokenTime) {
              firstTokenTime = Date.now();
            }

            // Accumulate response payload size
            streamedResponseBytes += new TextEncoder().encode(chunk).length;

            // On first non-empty chunk, hide loading dots
            if (chunk && isStreamingWithoutContent) {
              setIsStreamingWithoutContent(false);
            }

            // Add chunk to current partial line
            currentPartialLine += chunk;

            // Mark that we've received streaming content (any non-empty chunk counts)
            if (chunk) {
              streamingReceivedRef.current = true;
            }

            // Check if we have complete lines (ending with newline characters)
            const lines = currentPartialLine.split('\n');

            if (lines.length > 1) {
              // We have at least one complete line
              // Add all complete lines except the last one (which might be partial)
              completeLines.push(...lines.slice(0, -1));
              currentPartialLine = lines[lines.length - 1]; // Keep the last line as partial

              // Update immediately when we have a new complete line
              updateMessage(true, hasAnyContent);
            } else {
              // No complete lines yet, just update the partial line
              // Clear previous timeout and set a new one for smooth partial line updates
              if (timeoutRef.current) {
                clearTimeout(timeoutRef.current);
              }

              // Update UI every 50ms for smooth streaming effect on partial lines
              // Only schedule update if not stopping
              if (!isStoppingStreamRef.current) {
                timeoutRef.current = setTimeout(() => updateMessage(true, hasAnyContent), 50);
              }
            }
          },
          onToolCall: (event) => updateToolCalls(botMessageId!, event),
        });

        // Final update with processed content (file citations replaced with filenames)
        if (timeoutRef.current) {
          clearTimeout(timeoutRef.current);
        }

        // Finalize message in a single update to avoid flicker
        const thinkingCollapsible =
          typeof streamingResponse.reasoningContent === 'string' &&
          streamingResponse.reasoningContent
            ? createThinkingCollapsible(streamingResponse.reasoningContent)
            : undefined;

        setMessages((prevMessages) =>
          prevMessages.map((msg) =>
            msg.id === botMessageId
              ? {
                  ...msg,
                  content: streamingResponse.content,
                  isLoading: false,
                  isTextStreaming: false,
                  isToolCallStreamComplete: true,
                  ...(thinkingCollapsible && {
                    extraContent: { ...msg.extraContent, beforeMainContent: thinkingCollapsible },
                  }),
                  ...(streamingResponse.annotations && {
                    annotations: streamingResponse.annotations,
                  }),
                  ...(streamingResponse.citationMap && {
                    citationMap: streamingResponse.citationMap,
                  }),
                  ...(streamingResponse.metrics && {
                    metrics: { ...msg.metrics, ...streamingResponse.metrics },
                  }),
                  ...(streamingResponse.fileSearchData && {
                    fileSearchData: streamingResponse.fileSearchData,
                  }),
                }
              : msg,
          ),
        );

        if (streamingResponse.metrics) {
          setLastResponseMetrics(streamingResponse.metrics);
        }
      } else {
        // Handle non-streaming response
        const response = await api.createResponse(responsesPayload, {
          abortSignal: abortControllerRef.current.signal,
          headers: requestHeaders,
        });

        const thinkingCollapsible =
          typeof response.reasoningContent === 'string' && response.reasoningContent
            ? createThinkingCollapsible(response.reasoningContent)
            : undefined;

        // Update the placeholder message with the full response
        setMessages((prevMessages) =>
          prevMessages.map((msg) =>
            msg.id === botMessageId
              ? {
                  ...msg,
                  content: response.content || 'No response received',
                  name: modelDisplayName,
                  timestamp: new Date().toLocaleString(),
                  isLoading: false,
                  ...(thinkingCollapsible && {
                    extraContent: { beforeMainContent: thinkingCollapsible },
                  }),
                  ...(response.annotations && { annotations: response.annotations }),
                  ...(response.citationMap && { citationMap: response.citationMap }),
                  ...(response.metrics && { metrics: response.metrics }),
                  ...(response.fileSearchData && { fileSearchData: response.fileSearchData }),
                  ...(response.toolCalls && { toolCalls: response.toolCalls }),
                  isToolCallStreamComplete: true,
                }
              : msg,
          ),
        );

        // Update last response metrics for pane header display
        if (response.metrics) {
          setLastResponseMetrics(response.metrics);
        }
      }
    } catch (error) {
      // If we're clearing the conversation, silently ignore all errors
      // Messages are already reset to initial state
      if (isClearingRef.current) {
        return;
      }

      // BFF returns structured ApiError - if not, create a generic one
      const apiError: ApiError = isApiError(error)
        ? error
        : {
            error: {
              component: 'bff',
              code: 'unknown',
              message:
                error instanceof Error
                  ? error.message
                  : 'Sorry, I encountered an error while processing your request. Please try again.',
              retriable: false,
            },
          };

      if (documentAttachments.length > 0 && isDocumentContextWindowExceeded(apiError)) {
        setMessages((previous) =>
          previous
            .filter((entry) => entry.id !== botMessageId)
            .map((entry) =>
              entry.id === userMessage.id
                ? { ...entry, attachmentWarning: 'context-exceeded' }
                : entry,
            ),
        );
        return;
      }

      // Check if this is an abort error (from user stopping or clearing)
      const isAbortError =
        error instanceof Error &&
        (error.name === 'AbortError' ||
          error.message.includes('aborted') ||
          error.message === 'Response stopped by user');

      // Handle guardrail violations with custom messages
      const errorMessage = (() => {
        if (apiError.error.code === GUARDRAIL_ERROR_CODES.INPUT_VIOLATION) {
          return GUARDRAIL_MESSAGES.INPUT_VIOLATION;
        }
        if (apiError.error.code === GUARDRAIL_ERROR_CODES.OUTPUT_VIOLATION) {
          return GUARDRAIL_MESSAGES.OUTPUT_VIOLATION;
        }
        return apiError.error.message;
      })();

      try {
        if (apiError.error.code === GUARDRAIL_ERROR_CODES.INPUT_VIOLATION) {
          trackEvent('Guardrail Activated', { violationDetected: true });
          trackEvent(PLAYGROUND_AGENT_EVENTS.CHAT_BLOCKED, {
            agentID: useChatbotConfigStore.getState().loadedProfileId ?? '',
            blockType: 'input',
          });
        } else if (apiError.error.code === GUARDRAIL_ERROR_CODES.OUTPUT_VIOLATION) {
          trackEvent(PLAYGROUND_AGENT_EVENTS.CHAT_BLOCKED, {
            agentID: useChatbotConfigStore.getState().loadedProfileId ?? '',
            blockType: 'output',
          });
        }
      } catch {
        // Tracking failures must not bypass guardrail handling.
      }

      // Check if this was a user-initiated stop (stop button, not clear conversation)
      const wasUserStopped =
        isStoppingStreamRef.current &&
        (isAbortError || errorMessage === 'Response stopped by user');

      // Handle user-stopped messages (not errors, just user action)
      if (wasUserStopped && botMessageId) {
        if (isStreamingEnabled) {
          // For streaming, append "You stopped this message" to existing content
          setMessages((prevMessages) =>
            prevMessages.map((msg) => {
              if (msg.id === botMessageId) {
                const stoppedContent = msg.content
                  ? `${msg.content}\n\n*You stopped this message*`
                  : '*You stopped this message*';
                return {
                  ...msg,
                  content: stoppedContent,
                  isLoading: false,
                  isTextStreaming: false,
                  isToolCallStreamComplete: true,
                };
              }
              return msg;
            }),
          );
        } else {
          // For non-streaming, add stop message as new message
          const botStopMessage: MessageProps = {
            id: getId(),
            role: 'bot',
            content: '*You stopped this message*',
            name: modelDisplayName,
            timestamp: new Date().toLocaleString(),
          };
          setMessages((prevMessages) => [...prevMessages, botStopMessage]);
        }
        return; // Exit early - this is not an error to classify
      }

      // Use ref to track streaming content (avoids stale messages snapshot)
      const hadPartialContent = streamingReceivedRef.current;

      // Classify the error for UI rendering - error is already in ApiError format
      const errorClassification = classifyError(apiError, {
        modelName: modelDisplayName,
        wasStreamStarted: isStreamingEnabled,
        wasResponseGenerated: hadPartialContent,
        // TODO: Add maxTokens from model config when available
        // TODO: Add toolName if error is from MCP tool call
      });

      const handleRetry = () => {
        if (!botMessageId) {
          return;
        }

        setMessages((prevMessages) => prevMessages.filter((msg) => msg.id !== botMessageId));

        setTimeout(() => {
          if (!isClearingRef.current && handleMessageSendRef.current) {
            handleMessageSendRef.current(
              message,
              compareID,
              fileId,
              imagePreview,
              audioFile,
              displayMessage,
              userMessage.id,
            );
          }
        }, 0);
      };

      if (isStreamingEnabled && botMessageId) {
        // For streaming errors, update existing bot message with error classification
        setMessages((prevMessages) =>
          prevMessages.map((msg) => {
            if (msg.id === botMessageId) {
              // Determine if this is a streaming interruption (had some content)
              const hadContent = msg.content && msg.content.length > 0;

              const updatedMessage = hadContent
                ? {
                    ...msg,
                    content: `${msg.content}...`, // Append ellipsis to signal cutoff
                    isLoading: false,
                    errorClassification,
                    onRetryError: errorClassification.isRetriable ? handleRetry : undefined,
                  }
                : {
                    ...msg,
                    content: '', // Clear loading dots
                    isLoading: false,
                    errorClassification,
                    onRetryError: errorClassification.isRetriable ? handleRetry : undefined,
                  };

              return updatedMessage;
            }
            return msg;
          }),
        );
      } else if (botMessageId) {
        // For non-streaming, update the placeholder bot message with error classification
        setMessages((prevMessages) =>
          prevMessages.map((msg) =>
            msg.id === botMessageId
              ? {
                  ...msg,
                  content: '', // No content, error alert will be shown
                  isLoading: false,
                  errorClassification,
                  onRetryError: errorClassification.isRetriable ? handleRetry : undefined,
                }
              : msg,
          ),
        );
      }
    } finally {
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current);
        timeoutRef.current = null;
      }
      setIsMessageSendButtonDisabled(false);
      setIsLoading(false);
      setIsStreamingWithoutContent(false);
      isStoppingStreamRef.current = false;
      abortControllerRef.current = null;
    }
  };

  // Keep ref in sync so handleRetry can call the latest version
  handleMessageSendRef.current = handleMessageSend;

  React.useEffect(
    () => () => {
      imagePreviewRef.current.forEach(({ previewUrl }) => {
        try {
          URL.revokeObjectURL(previewUrl);
        } catch {
          // URL.revokeObjectURL may be unavailable in test environments
        }
      });
      if (typeof URL.revokeObjectURL === 'function') {
        audioFileUrlRef.current.forEach((previewUrl) => URL.revokeObjectURL(previewUrl));
      }
      audioFileUrlRef.current.clear();
    },
    [],
  );

  return {
    messages,
    isMessageSendButtonDisabled,
    isLoading,
    isStreamingWithoutContent,
    handleMessageSend,
    handleStopStreaming,
    clearConversation,
    scrollToBottomRef,
    lastResponseMetrics,
    modelDisplayName,
  };
};

export default useChatbotMessages;
