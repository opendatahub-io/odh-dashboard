import { useTrackEvent } from '@odh-dashboard/analytics/react';
import * as React from 'react';
import { errorCategory } from '@odh-dashboard/internal/concepts/analyticsTracking/errorTrackingUtils';
import { TrackingOutcome } from '@odh-dashboard/analytics/types';
import { uploadMediaFile, transcribeAudio } from '~/app/services/llamaStackService';
import { AUDIO_TRANSCRIPTION_TIMEOUT_MS } from '~/app/Chatbot/const';
import { useMaaSTenant } from '~/app/context/MaaSTenantContext';
import { API_URL_PREFIX } from '~/app/utilities';
import { classifyError } from '~/app/utilities/errorClassifier';
import { ClassifiedError, isApiError } from '~/app/types';
import { PLAYGROUND_MULTIMODAL_EVENTS } from '~/app/tracking/playgroundMultimodalTrackingConstants';

export type AudioTranscriptionPhase =
  | 'idle'
  // Keep the file pending while the user chooses a transcription model.
  | 'waiting-for-model'
  | 'uploading'
  | 'transcribing'
  | 'ready'
  | 'error';

export interface AudioTranscriptionState {
  phase: AudioTranscriptionPhase;
  file: File | null;
  previewFile?: File | null;
  fileName: string;
  uploadProgress: number;
  error: ClassifiedError | null;
  transcribedText: string;
}

const INITIAL_STATE: AudioTranscriptionState = {
  phase: 'idle',
  file: null,
  previewFile: null,
  fileName: '',
  uploadProgress: 0,
  error: null,
  transcribedText: '',
};

interface UseAudioTranscriptionReturn {
  state: AudioTranscriptionState;
  startUpload: (
    file: File,
    asrModelId: string,
    namespace: string,
    subscription?: string,
    configIndex?: number,
  ) => void;
  resumeUpload: (
    asrModelId: string,
    namespace: string,
    subscription?: string,
    configIndex?: number,
  ) => void;
  abort: () => void;
  reset: () => void;
  discard: () => void;
}

export const useAudioTranscription = (): UseAudioTranscriptionReturn => {
  const trackEvent = useTrackEvent();
  const { requestOptions: tenantOptions } = useMaaSTenant();
  const [state, setState] = React.useState<AudioTranscriptionState>(INITIAL_STATE);

  const abortControllerRef = React.useRef<AbortController | null>(null);
  const xhrRef = React.useRef<XMLHttpRequest | null>(null);
  const uploadGenRef = React.useRef(0);
  const timeoutRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingFileRef = React.useRef<File | null>(null);

  const cleanup = React.useCallback(() => {
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    if (xhrRef.current) {
      xhrRef.current.abort();
      xhrRef.current = null;
    }
  }, []);

  React.useEffect(() => cleanup, [cleanup]);

  const abort = React.useCallback(() => {
    cleanup();
    pendingFileRef.current = null;
    uploadGenRef.current += 1;
    setState(INITIAL_STATE);
  }, [cleanup]);

  const reset = React.useCallback(() => {
    pendingFileRef.current = null;
    setState(INITIAL_STATE);
  }, []);

  const discard = React.useCallback(() => {
    pendingFileRef.current = null;
    setState(INITIAL_STATE);
  }, []);

  const startUpload = React.useCallback(
    (
      file: File,
      asrModelId: string,
      namespace: string,
      subscription?: string,
      configIndex?: number,
    ) => {
      cleanup();
      uploadGenRef.current += 1;
      const gen = uploadGenRef.current;

      if (!asrModelId) {
        pendingFileRef.current = file;
        setState({
          phase: 'waiting-for-model',
          file: null,
          previewFile: file,
          fileName: file.name,
          uploadProgress: 0,
          error: null,
          transcribedText: '',
        });
        return;
      }
      pendingFileRef.current = null;

      const controller = new AbortController();
      abortControllerRef.current = controller;

      setState({
        phase: 'uploading',
        file: null,
        previewFile: file,
        fileName: file.name,
        uploadProgress: 0,
        error: null,
        transcribedText: '',
      });

      const url = `${API_URL_PREFIX}/api/v1/lsd/files/media?namespace=${encodeURIComponent(namespace)}`;
      const { promise, xhr } = uploadMediaFile(url, file, 'audio', (percent) => {
        if (uploadGenRef.current === gen) {
          setState((prev) => ({ ...prev, uploadProgress: percent }));
        }
      });
      xhrRef.current = xhr;

      const transcribeStartTimeRef = { current: 0 };

      promise
        .then((response) => {
          if (uploadGenRef.current !== gen) {
            return;
          }
          xhrRef.current = null;

          trackEvent(PLAYGROUND_MULTIMODAL_EVENTS.AUDIO_UPLOAD_COMPLETED, {
            outcome: TrackingOutcome.submit,
            success: true,
            fileType: file.type || 'unknown',
            fileSizeBytes: file.size,
          });

          setState((prev) => ({ ...prev, phase: 'transcribing', uploadProgress: 100 }));
          transcribeStartTimeRef.current = Date.now();

          trackEvent(PLAYGROUND_MULTIMODAL_EVENTS.AUDIO_TRANSCRIPTION_STARTED, {
            configID: configIndex ?? 0,
            modelName: asrModelId,
          });

          timeoutRef.current = setTimeout(() => {
            if (uploadGenRef.current === gen) {
              controller.abort();
              setState((prev) => ({
                ...prev,
                phase: 'error',
                error: {
                  pattern: 'full-failure',
                  variant: 'danger',
                  title: 'Transcription timed out',
                  description:
                    'The transcription took too long. The audio file may be too large or the model is overloaded.',
                  details: {
                    component: 'Audio Transcription',
                    errorCode: 'timeout',
                    rawMessage: 'Client-side timeout exceeded',
                  },
                  isRetriable: true,
                },
              }));
            }
          }, AUDIO_TRANSCRIPTION_TIMEOUT_MS);

          const transcribeUrl = `${API_URL_PREFIX}/api/v1/lsd/audio/transcriptions?namespace=${encodeURIComponent(namespace)}`;
          return transcribeAudio(
            transcribeUrl,
            response.data.id,
            asrModelId,
            controller.signal,
            subscription,
            tenantOptions.headers,
          );
        })
        .then((result) => {
          if (uploadGenRef.current !== gen || !result) {
            return;
          }
          if (timeoutRef.current) {
            clearTimeout(timeoutRef.current);
            timeoutRef.current = null;
          }

          if (!result.text || !result.text.trim()) {
            setState((prev) => ({
              ...prev,
              phase: 'error',
              error: {
                pattern: 'full-failure',
                variant: 'danger',
                title: 'No speech detected',
                description: `No speech was found in ${file.name}. Try a clearer recording.`,
                details: {
                  component: 'Audio Transcription',
                  errorCode: 'no_speech',
                  rawMessage: 'Empty transcription result',
                },
                isRetriable: false,
              },
            }));
            trackEvent(PLAYGROUND_MULTIMODAL_EVENTS.AUDIO_TRANSCRIPTION_COMPLETED, {
              outcome: TrackingOutcome.submit,
              success: false,
              modelName: asrModelId,
              durationMs: Date.now() - transcribeStartTimeRef.current,
              error: 'No speech detected',
            });
            return;
          }

          setState((prev) => ({
            ...prev,
            phase: 'ready',
            file,
            transcribedText: result.text,
          }));
          trackEvent(PLAYGROUND_MULTIMODAL_EVENTS.AUDIO_TRANSCRIPTION_COMPLETED, {
            outcome: TrackingOutcome.submit,
            success: true,
            modelName: asrModelId,
            durationMs: Date.now() - transcribeStartTimeRef.current,
          });
        })
        .catch((error: unknown) => {
          if (uploadGenRef.current !== gen) {
            return;
          }
          if (timeoutRef.current) {
            clearTimeout(timeoutRef.current);
            timeoutRef.current = null;
          }

          if (error instanceof Error && error.name === 'AbortError') {
            return;
          }
          if (error instanceof Error && error.message === 'Upload aborted') {
            return;
          }

          if (transcribeStartTimeRef.current > 0) {
            trackEvent(PLAYGROUND_MULTIMODAL_EVENTS.AUDIO_TRANSCRIPTION_COMPLETED, {
              outcome: TrackingOutcome.submit,
              success: false,
              modelName: asrModelId,
              durationMs: Date.now() - transcribeStartTimeRef.current,
              error: errorCategory(error),
            });
          } else {
            trackEvent(PLAYGROUND_MULTIMODAL_EVENTS.AUDIO_UPLOAD_COMPLETED, {
              outcome: TrackingOutcome.submit,
              success: false,
              fileType: file.type || 'unknown',
              fileSizeBytes: file.size,
              error: errorCategory(error),
            });
          }

          let classified: ClassifiedError;
          if (isApiError(error)) {
            classified = classifyError(error);
          } else {
            const rawMessage =
              error instanceof Error ? error.message : 'An unexpected error occurred.';
            classified = {
              pattern: 'full-failure',
              variant: 'danger',
              title: 'Audio transcription failed',
              description: rawMessage,
              details: {
                component: 'Audio Transcription',
                errorCode: 'UNKNOWN',
                rawMessage,
              },
              isRetriable: false,
            };
          }

          setState((prev) => ({
            ...prev,
            phase: 'error',
            error: classified,
          }));
        });
    },
    [cleanup, tenantOptions, trackEvent],
  );

  const resumeUpload = React.useCallback(
    (asrModelId: string, namespace: string, subscription?: string, configIndex?: number) => {
      if (pendingFileRef.current) {
        startUpload(pendingFileRef.current, asrModelId, namespace, subscription, configIndex);
      }
    },
    [startUpload],
  );

  return React.useMemo(
    () => ({ state, startUpload, resumeUpload, abort, reset, discard }),
    [state, startUpload, resumeUpload, abort, reset, discard],
  );
};
