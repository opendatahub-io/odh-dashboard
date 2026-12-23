import { renderHook, act, waitFor } from '@testing-library/react';
import { T2_TENANT_OPTIONS, T2TenantProvider } from '~/__tests__/unit/testUtils/T2TenantProvider';
import { createTrackingWrapper } from '~/__tests__/unit/testUtils/TrackingProvider';
import { useAudioTranscription } from '~/app/Chatbot/hooks/useAudioTranscription';
import { uploadMediaFile, transcribeAudio } from '~/app/services/llamaStackService';
import { PLAYGROUND_MULTIMODAL_EVENTS } from '~/app/tracking/playgroundMultimodalTrackingConstants';

const trackEvent = jest.fn();

jest.mock('~/app/services/llamaStackService', () => ({
  uploadMediaFile: jest.fn(),
  transcribeAudio: jest.fn(),
}));

const mockFireMisc = jest.mocked(trackEvent);
const mockFireForm = jest.mocked(trackEvent);

const mockUploadMediaFile = uploadMediaFile as jest.MockedFunction<typeof uploadMediaFile>;
const mockTranscribeAudio = transcribeAudio as jest.MockedFunction<typeof transcribeAudio>;

const createMockFile = (name = 'test.wav'): File =>
  new File(['audio-data'], name, { type: 'audio/wav' });

describe('useAudioTranscription', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('should initialize with idle state', () => {
    const { result } = renderHook(() => useAudioTranscription(), {
      wrapper: createTrackingWrapper(trackEvent),
    });

    expect(result.current.state.phase).toBe('idle');
    expect(result.current.state.file).toBeNull();
    expect(result.current.state.previewFile).toBeNull();
    expect(result.current.state.fileName).toBe('');
    expect(result.current.state.error).toBeNull();
    expect(result.current.state.transcribedText).toBe('');
  });

  it('should transition to uploading on startUpload', () => {
    const xhrMock = { abort: jest.fn() } as unknown as XMLHttpRequest;
    mockUploadMediaFile.mockReturnValue({
      promise: new Promise(() => {
        /* never resolves */
      }),
      xhr: xhrMock,
    });

    const { result } = renderHook(() => useAudioTranscription(), {
      wrapper: createTrackingWrapper(trackEvent),
    });
    const file = createMockFile();

    act(() => {
      result.current.startUpload(file, 'whisper-model', 'test-ns');
    });

    expect(result.current.state.phase).toBe('uploading');
    expect(result.current.state.file).toBeNull();
    expect(result.current.state.previewFile).toBe(file);
    expect(result.current.state.fileName).toBe('test.wav');
    expect(mockUploadMediaFile).toHaveBeenCalledWith(
      expect.stringContaining('namespace=test-ns'),
      file,
      'audio',
      expect.any(Function),
    );
  });

  it('keeps an audio file pending until a model is selected', () => {
    mockUploadMediaFile.mockReturnValue({
      promise: new Promise(() => {
        /* Keep the upload in progress. */
      }),
      xhr: { abort: jest.fn() } as unknown as XMLHttpRequest,
    });
    const { result } = renderHook(() => useAudioTranscription(), {
      wrapper: createTrackingWrapper(trackEvent),
    });
    const file = createMockFile();

    act(() => result.current.startUpload(file, '', 'test-ns'));
    expect(result.current.state.phase).toBe('waiting-for-model');
    expect(result.current.state.file).toBeNull();
    expect(result.current.state.previewFile).toBe(file);
    expect(result.current.state.fileName).toBe('test.wav');
    expect(mockUploadMediaFile).not.toHaveBeenCalled();

    act(() => result.current.resumeUpload('untagged-model', 'test-ns'));
    expect(result.current.state.phase).toBe('uploading');
    expect(result.current.state.previewFile).toBe(file);
    expect(mockUploadMediaFile).toHaveBeenCalledWith(
      expect.stringContaining('namespace=test-ns'),
      file,
      'audio',
      expect.any(Function),
    );
  });

  it('uploads only the latest pending audio file after a model is selected', () => {
    mockUploadMediaFile.mockReturnValue({
      promise: new Promise(() => {
        /* Keep the upload in progress. */
      }),
      xhr: { abort: jest.fn() } as unknown as XMLHttpRequest,
    });
    const { result } = renderHook(() => useAudioTranscription(), {
      wrapper: createTrackingWrapper(trackEvent),
    });
    const latestFile = createMockFile('latest.wav');

    act(() => result.current.startUpload(createMockFile('first.wav'), '', 'test-ns'));
    act(() => result.current.startUpload(latestFile, '', 'test-ns'));
    expect(result.current.state.fileName).toBe('latest.wav');

    act(() => result.current.resumeUpload('whisper-model', 'test-ns'));
    expect(mockUploadMediaFile).toHaveBeenCalledTimes(1);
    expect(mockUploadMediaFile).toHaveBeenCalledWith(
      expect.stringContaining('namespace=test-ns'),
      latestFile,
      'audio',
      expect.any(Function),
    );
  });

  it('discards an audio file waiting for a model', () => {
    const { result } = renderHook(() => useAudioTranscription(), {
      wrapper: createTrackingWrapper(trackEvent),
    });
    act(() => result.current.startUpload(createMockFile(), '', 'test-ns'));
    act(() => result.current.abort());
    act(() => result.current.resumeUpload('untagged-model', 'test-ns'));
    expect(result.current.state.phase).toBe('idle');
    expect(mockUploadMediaFile).not.toHaveBeenCalled();
  });

  it('should transition to transcribing after upload success', async () => {
    const xhrMock = { abort: jest.fn() } as unknown as XMLHttpRequest;
    mockUploadMediaFile.mockReturnValue({
      promise: Promise.resolve({ data: { id: 'file-123' } }),
      xhr: xhrMock,
    });
    mockTranscribeAudio.mockReturnValue(
      new Promise(() => {
        /* never resolves */
      }),
    );

    const { result } = renderHook(() => useAudioTranscription(), {
      wrapper: createTrackingWrapper(trackEvent),
    });
    const file = createMockFile();

    act(() => {
      result.current.startUpload(file, 'whisper-model', 'test-ns');
    });

    await waitFor(() => {
      expect(result.current.state.phase).toBe('transcribing');
    });

    expect(mockTranscribeAudio).toHaveBeenCalledWith(
      expect.stringContaining('namespace=test-ns'),
      'file-123',
      'whisper-model',
      expect.any(AbortSignal),
      undefined,
      undefined,
    );

    expect(mockFireForm).toHaveBeenCalledWith(
      PLAYGROUND_MULTIMODAL_EVENTS.AUDIO_UPLOAD_COMPLETED,
      expect.objectContaining({ success: true, fileType: 'audio/wav' }),
    );
    expect(mockFireMisc).toHaveBeenCalledWith(
      PLAYGROUND_MULTIMODAL_EVENTS.AUDIO_TRANSCRIPTION_STARTED,
      expect.objectContaining({ modelName: 'whisper-model' }),
    );
  });

  it('should forward subscription to transcribeAudio when provided', async () => {
    const xhrMock = { abort: jest.fn() } as unknown as XMLHttpRequest;
    mockUploadMediaFile.mockReturnValue({
      promise: Promise.resolve({ data: { id: 'file-123' } }),
      xhr: xhrMock,
    });
    mockTranscribeAudio.mockResolvedValue({ text: 'With subscription' });

    const { result } = renderHook(() => useAudioTranscription(), {
      wrapper: createTrackingWrapper(trackEvent),
    });
    const file = createMockFile();

    act(() => {
      result.current.startUpload(file, 'whisper-model', 'test-ns', 'my-subscription');
    });

    await waitFor(() => {
      expect(result.current.state.phase).toBe('ready');
    });

    expect(mockTranscribeAudio).toHaveBeenCalledWith(
      expect.stringContaining('namespace=test-ns'),
      'file-123',
      'whisper-model',
      expect.any(AbortSignal),
      'my-subscription',
      undefined,
    );
  });

  it('should send the MaaS tenant header with the transcription', async () => {
    const xhrMock = { abort: jest.fn() } as unknown as XMLHttpRequest;
    mockUploadMediaFile.mockReturnValue({
      promise: Promise.resolve({ data: { id: 'file-123' } }),
      xhr: xhrMock,
    });
    mockTranscribeAudio.mockResolvedValue({ text: 'With tenant' });

    const { result } = renderHook(() => useAudioTranscription(), {
      wrapper: createTrackingWrapper(trackEvent, T2TenantProvider),
    });
    act(() => {
      result.current.startUpload(createMockFile(), 'whisper-model', 'test-ns');
    });

    await waitFor(() => {
      expect(result.current.state.phase).toBe('ready');
    });
    expect(mockTranscribeAudio.mock.calls[0][5]).toEqual(T2_TENANT_OPTIONS.headers);
  });

  it('should transition to ready after successful transcription', async () => {
    const xhrMock = { abort: jest.fn() } as unknown as XMLHttpRequest;
    mockUploadMediaFile.mockReturnValue({
      promise: Promise.resolve({ data: { id: 'file-123' } }),
      xhr: xhrMock,
    });
    mockTranscribeAudio.mockResolvedValue({ text: 'Hello world' });

    const { result } = renderHook(() => useAudioTranscription(), {
      wrapper: createTrackingWrapper(trackEvent),
    });
    const file = createMockFile();

    act(() => {
      result.current.startUpload(file, 'whisper-model', 'test-ns');
    });

    await waitFor(() => {
      expect(result.current.state.phase).toBe('ready');
    });

    expect(result.current.state.transcribedText).toBe('Hello world');
    expect(result.current.state.file).toBe(file);
    expect(mockFireForm).toHaveBeenCalledWith(
      PLAYGROUND_MULTIMODAL_EVENTS.AUDIO_TRANSCRIPTION_COMPLETED,
      expect.objectContaining({ success: true, modelName: 'whisper-model' }),
    );
  });

  it('should transition to error on upload failure', async () => {
    const xhrMock = { abort: jest.fn() } as unknown as XMLHttpRequest;
    mockUploadMediaFile.mockReturnValue({
      promise: Promise.reject(new Error('Network error during upload')),
      xhr: xhrMock,
    });

    const { result } = renderHook(() => useAudioTranscription(), {
      wrapper: createTrackingWrapper(trackEvent),
    });
    const file = createMockFile();

    act(() => {
      result.current.startUpload(file, 'whisper-model', 'test-ns');
    });

    await waitFor(() => {
      expect(result.current.state.phase).toBe('error');
    });

    expect(result.current.state.error).not.toBeNull();
    expect(result.current.state.file).toBeNull();
    expect(result.current.state.previewFile).toBe(file);
    expect(result.current.state.error?.title).toBe('Audio transcription failed');
    expect(result.current.state.error?.description).toBe('Network error during upload');
    expect(result.current.state.error?.variant).toBe('danger');
    expect(mockFireForm).toHaveBeenCalledWith(
      PLAYGROUND_MULTIMODAL_EVENTS.AUDIO_UPLOAD_COMPLETED,
      expect.objectContaining({ success: false, error: 'unknown_error' }),
    );
  });

  it('should transition to error on transcription failure', async () => {
    const xhrMock = { abort: jest.fn() } as unknown as XMLHttpRequest;
    mockUploadMediaFile.mockReturnValue({
      promise: Promise.resolve({ data: { id: 'file-123' } }),
      xhr: xhrMock,
    });
    mockTranscribeAudio.mockRejectedValue(new Error('ASR model unavailable'));

    const { result } = renderHook(() => useAudioTranscription(), {
      wrapper: createTrackingWrapper(trackEvent),
    });
    const file = createMockFile();

    act(() => {
      result.current.startUpload(file, 'whisper-model', 'test-ns');
    });

    await waitFor(() => {
      expect(result.current.state.phase).toBe('error');
    });

    expect(result.current.state.error).not.toBeNull();
    expect(result.current.state.error?.title).toBe('Audio transcription failed');
    expect(result.current.state.error?.description).toBe('ASR model unavailable');
    expect(mockFireForm).toHaveBeenCalledWith(
      PLAYGROUND_MULTIMODAL_EVENTS.AUDIO_TRANSCRIPTION_COMPLETED,
      expect.objectContaining({ success: false, error: 'unknown_error' }),
    );
  });

  it('should handle structured ApiError from transcription', async () => {
    const xhrMock = { abort: jest.fn() } as unknown as XMLHttpRequest;
    mockUploadMediaFile.mockReturnValue({
      promise: Promise.resolve({ data: { id: 'file-123' } }),
      xhr: xhrMock,
    });
    const apiError = {
      error: {
        component: 'asr' as const,
        code: 'no_speech',
        message: 'No speech detected — try a clearer recording',
        retriable: false,
      },
    };
    mockTranscribeAudio.mockRejectedValue(apiError);

    const { result } = renderHook(() => useAudioTranscription(), {
      wrapper: createTrackingWrapper(trackEvent),
    });
    const file = createMockFile('interview.wav');

    act(() => {
      result.current.startUpload(file, 'whisper-model', 'test-ns');
    });

    await waitFor(() => {
      expect(result.current.state.phase).toBe('error');
    });

    expect(result.current.state.error).not.toBeNull();
    expect(result.current.state.error?.title).toBe('No speech detected');
    expect(result.current.state.error?.description).toContain('No speech was found');
    expect(result.current.state.error?.isRetriable).toBe(false);
  });

  it('should handle empty transcription result', async () => {
    const xhrMock = { abort: jest.fn() } as unknown as XMLHttpRequest;
    mockUploadMediaFile.mockReturnValue({
      promise: Promise.resolve({ data: { id: 'file-123' } }),
      xhr: xhrMock,
    });
    mockTranscribeAudio.mockResolvedValue({ text: '   ' });

    const { result } = renderHook(() => useAudioTranscription(), {
      wrapper: createTrackingWrapper(trackEvent),
    });
    const file = createMockFile('silence.wav');

    act(() => {
      result.current.startUpload(file, 'whisper-model', 'test-ns');
    });

    await waitFor(() => {
      expect(result.current.state.phase).toBe('error');
    });

    expect(result.current.state.error).not.toBeNull();
    expect(result.current.state.error?.title).toBe('No speech detected');
    expect(result.current.state.error?.description).toContain('silence.wav');
    expect(result.current.state.previewFile).toBe(file);
    expect(mockFireForm).toHaveBeenCalledWith(
      PLAYGROUND_MULTIMODAL_EVENTS.AUDIO_TRANSCRIPTION_COMPLETED,
      expect.objectContaining({ success: false, error: 'No speech detected' }),
    );
  });

  it('should pass configIndex to AUDIO_TRANSCRIPTION_STARTED event', async () => {
    const xhrMock = { abort: jest.fn() } as unknown as XMLHttpRequest;
    mockUploadMediaFile.mockReturnValue({
      promise: Promise.resolve({ data: { id: 'file-123' } }),
      xhr: xhrMock,
    });
    mockTranscribeAudio.mockReturnValue(
      // eslint-disable-next-line @typescript-eslint/no-empty-function
      new Promise(() => {}),
    );

    const { result } = renderHook(() => useAudioTranscription(), {
      wrapper: createTrackingWrapper(trackEvent),
    });

    act(() => {
      result.current.startUpload(createMockFile(), 'whisper-model', 'test-ns', undefined, 2);
    });

    await waitFor(() => {
      expect(result.current.state.phase).toBe('transcribing');
    });

    expect(mockFireMisc).toHaveBeenCalledWith(
      PLAYGROUND_MULTIMODAL_EVENTS.AUDIO_TRANSCRIPTION_STARTED,
      expect.objectContaining({ configID: 2, modelName: 'whisper-model' }),
    );
  });

  it('should timeout after AUDIO_TRANSCRIPTION_TIMEOUT_MS', async () => {
    const xhrMock = { abort: jest.fn() } as unknown as XMLHttpRequest;
    mockUploadMediaFile.mockReturnValue({
      promise: Promise.resolve({ data: { id: 'file-123' } }),
      xhr: xhrMock,
    });
    mockTranscribeAudio.mockReturnValue(
      new Promise(() => {
        /* never resolves */
      }),
    );

    const { result } = renderHook(() => useAudioTranscription(), {
      wrapper: createTrackingWrapper(trackEvent),
    });
    const file = createMockFile();

    act(() => {
      result.current.startUpload(file, 'whisper-model', 'test-ns');
    });

    await waitFor(() => {
      expect(result.current.state.phase).toBe('transcribing');
    });

    act(() => {
      jest.advanceTimersByTime(105_000);
    });

    expect(result.current.state.phase).toBe('error');
    expect(result.current.state.error).not.toBeNull();
    expect(result.current.state.previewFile).toBe(file);
    expect(result.current.state.error?.title).toBe('Transcription timed out');
    expect(result.current.state.error?.isRetriable).toBe(true);
  });

  it('should abort on explicit abort call', async () => {
    const xhrMock = { abort: jest.fn() } as unknown as XMLHttpRequest;
    mockUploadMediaFile.mockReturnValue({
      promise: new Promise(() => {
        /* never resolves */
      }),
      xhr: xhrMock,
    });

    const { result } = renderHook(() => useAudioTranscription(), {
      wrapper: createTrackingWrapper(trackEvent),
    });
    const file = createMockFile();

    act(() => {
      result.current.startUpload(file, 'whisper-model', 'test-ns');
    });

    expect(result.current.state.phase).toBe('uploading');

    act(() => {
      result.current.abort();
    });

    expect(result.current.state.phase).toBe('idle');
    expect(result.current.state.file).toBeNull();
    expect(xhrMock.abort).toHaveBeenCalled();
  });

  it('should reset state', async () => {
    const xhrMock = { abort: jest.fn() } as unknown as XMLHttpRequest;
    mockUploadMediaFile.mockReturnValue({
      promise: Promise.resolve({ data: { id: 'file-123' } }),
      xhr: xhrMock,
    });
    mockTranscribeAudio.mockResolvedValue({ text: 'Hello' });

    const { result } = renderHook(() => useAudioTranscription(), {
      wrapper: createTrackingWrapper(trackEvent),
    });
    const file = createMockFile();

    act(() => {
      result.current.startUpload(file, 'whisper-model', 'test-ns');
    });

    await waitFor(() => {
      expect(result.current.state.phase).toBe('ready');
    });

    act(() => {
      result.current.reset();
    });

    expect(result.current.state.phase).toBe('idle');
    expect(result.current.state.file).toBeNull();
    expect(result.current.state.transcribedText).toBe('');
  });

  it('should discard transcription and reset to idle', async () => {
    const xhrMock = { abort: jest.fn() } as unknown as XMLHttpRequest;
    mockUploadMediaFile.mockReturnValue({
      promise: Promise.resolve({ data: { id: 'file-123' } }),
      xhr: xhrMock,
    });
    mockTranscribeAudio.mockResolvedValue({ text: 'Hello' });

    const { result } = renderHook(() => useAudioTranscription(), {
      wrapper: createTrackingWrapper(trackEvent),
    });
    const file = createMockFile();

    act(() => {
      result.current.startUpload(file, 'whisper-model', 'test-ns');
    });

    await waitFor(() => {
      expect(result.current.state.phase).toBe('ready');
    });

    act(() => {
      result.current.discard();
    });

    expect(result.current.state.phase).toBe('idle');
    expect(result.current.state.file).toBeNull();
    expect(result.current.state.transcribedText).toBe('');
  });

  it('should ignore stale upload responses when a new upload starts', async () => {
    const xhrMock1 = { abort: jest.fn() } as unknown as XMLHttpRequest;
    const xhrMock2 = { abort: jest.fn() } as unknown as XMLHttpRequest;

    let resolveFirst: (value: { data: { id: string } }) => void;
    const firstUploadPromise = new Promise<{ data: { id: string } }>((resolve) => {
      resolveFirst = resolve;
    });

    mockUploadMediaFile
      .mockReturnValueOnce({ promise: firstUploadPromise, xhr: xhrMock1 })
      .mockReturnValueOnce({
        promise: Promise.resolve({ data: { id: 'file-456' } }),
        xhr: xhrMock2,
      });
    mockTranscribeAudio.mockResolvedValue({ text: 'Second recording' });

    const { result } = renderHook(() => useAudioTranscription(), {
      wrapper: createTrackingWrapper(trackEvent),
    });

    act(() => {
      result.current.startUpload(createMockFile('first.wav'), 'model', 'ns');
    });

    act(() => {
      result.current.startUpload(createMockFile('second.wav'), 'model', 'ns');
    });

    expect(xhrMock1.abort).toHaveBeenCalled();

    await waitFor(() => {
      expect(result.current.state.phase).toBe('ready');
    });

    expect(result.current.state.transcribedText).toBe('Second recording');

    // Late resolution of first upload should not affect state
    resolveFirst!({ data: { id: 'file-old' } });
    await waitFor(() => {
      expect(result.current.state.transcribedText).toBe('Second recording');
    });
  });

  it('should not transition to error on upload abort', async () => {
    const xhrMock = { abort: jest.fn() } as unknown as XMLHttpRequest;
    mockUploadMediaFile.mockReturnValue({
      promise: Promise.reject(new Error('Upload aborted')),
      xhr: xhrMock,
    });

    const { result } = renderHook(() => useAudioTranscription(), {
      wrapper: createTrackingWrapper(trackEvent),
    });
    const file = createMockFile();

    act(() => {
      result.current.startUpload(file, 'whisper-model', 'test-ns');
    });

    // Should stay in uploading briefly, then cleanup silently
    await waitFor(() => {
      expect(result.current.state.phase).not.toBe('error');
    });
  });

  it('should track upload progress', () => {
    let progressCallback: ((percent: number) => void) | undefined;
    const xhrMock = { abort: jest.fn() } as unknown as XMLHttpRequest;
    mockUploadMediaFile.mockImplementation((_url, _file, _type, onProgress) => {
      progressCallback = onProgress;
      return {
        promise: new Promise(() => {
          /* never resolves */
        }),
        xhr: xhrMock,
      };
    });

    const { result } = renderHook(() => useAudioTranscription(), {
      wrapper: createTrackingWrapper(trackEvent),
    });
    const file = createMockFile();

    act(() => {
      result.current.startUpload(file, 'whisper-model', 'test-ns');
    });

    act(() => {
      progressCallback?.(50);
    });

    expect(result.current.state.uploadProgress).toBe(50);
  });

  it('should cleanup on unmount', () => {
    const xhrMock = { abort: jest.fn() } as unknown as XMLHttpRequest;
    mockUploadMediaFile.mockReturnValue({
      promise: new Promise(() => {
        /* never resolves */
      }),
      xhr: xhrMock,
    });

    const { result, unmount } = renderHook(() => useAudioTranscription(), {
      wrapper: createTrackingWrapper(trackEvent),
    });
    const file = createMockFile();

    act(() => {
      result.current.startUpload(file, 'whisper-model', 'test-ns');
    });

    unmount();
    expect(xhrMock.abort).toHaveBeenCalled();
  });
});
