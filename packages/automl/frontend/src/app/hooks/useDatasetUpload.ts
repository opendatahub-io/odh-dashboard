import { useCallback, useLayoutEffect, useMemo, useRef } from 'react';
import type { MutableRefObject, SyntheticEvent } from 'react';
import type { DropEvent, FileRejection } from 'react-dropzone';
import { useS3FileUploadMutation } from '@odh-dashboard/autox-core/ui/hooks';
import { useNotification } from '~/app/hooks/useNotification';
import {
  AUTOML_TRAINING_UPLOAD_MAX_BYTES,
  AUTOML_TRAINING_UPLOAD_TOO_LARGE_DETAIL,
  getTrainingDataDropRejectedNotification,
  isAllowedTrainingDataUploadFile,
  resolveSingleFileDropOutcome,
} from '~/app/utilities/automlTrainingDataFile';

type DatasetUploadOptions = {
  namespace?: string;
  secretName: string;
  bucket: string;
  isActive?: boolean;
  requestSequenceRef: MutableRefObject<number>;
  onStart: () => void;
  onSuccess: (key: string) => void;
  onUploadingChange: (isUploading: boolean) => void;
};

export default function useDatasetUpload({
  namespace,
  secretName,
  bucket,
  isActive = true,
  requestSequenceRef,
  onStart,
  onSuccess,
  onUploadingChange,
}: DatasetUploadOptions): {
  uploadFile: (file?: File) => Promise<void>;
  captureSelection: (event: SyntheticEvent) => void;
  processDrop: (acceptedFiles: File[], fileRejections: FileRejection[], event: DropEvent) => void;
} {
  const selectionSequenceRef = useRef(0);
  const dropSelectionsRef = useRef(new WeakMap<object, number>());
  const captureSelection = useCallback((event: SyntheticEvent) => {
    // Capture ordering before Dropzone starts asynchronous file extraction.
    dropSelectionsRef.current.set(event.nativeEvent, ++selectionSequenceRef.current);
  }, []);
  const sequence = requestSequenceRef;
  const connection = useMemo(
    () => ({ namespace, secretName, bucket, isActive }),
    [namespace, secretName, bucket, isActive],
  );
  const activeConnectionRef = useRef<typeof connection>();
  const uploadControllerRef = useRef<AbortController>();
  useLayoutEffect(() => {
    activeConnectionRef.current = connection;
    return () => {
      activeConnectionRef.current = undefined;
      uploadControllerRef.current?.abort();
    };
  }, [connection]);
  const notification = useNotification();
  const { mutateAsync: uploadFileToS3 } = useS3FileUploadMutation('');
  const uploadFile = useCallback(
    async (file?: File) => {
      selectionSequenceRef.current += 1;
      // Dropzone may finish extracting files after the connection or split mode has changed.
      if (
        !file ||
        !namespace ||
        !connection.isActive ||
        activeConnectionRef.current !== connection
      ) {
        return;
      }
      if (file.size > AUTOML_TRAINING_UPLOAD_MAX_BYTES) {
        notification.error('File too large', AUTOML_TRAINING_UPLOAD_TOO_LARGE_DETAIL);
        return;
      }
      if (!isAllowedTrainingDataUploadFile(file)) {
        notification.error('Invalid file type', 'File type must be CSV.');
        return;
      }
      const requestId = ++sequence.current;
      uploadControllerRef.current?.abort();
      const controller = new AbortController();
      uploadControllerRef.current = controller;
      const isCurrentRequest = () =>
        requestId === sequence.current && activeConnectionRef.current === connection;
      onStart();
      onUploadingChange(true);
      try {
        const result = await uploadFileToS3({
          namespace,
          secretName,
          bucket,
          key: file.name,
          // Windows may label CSV files as Excel; the BFF expects CSV metadata.
          file:
            file.type === 'application/vnd.ms-excel'
              ? new File([file], file.name, { type: 'text/csv', lastModified: file.lastModified })
              : file,
          signal: controller.signal,
        });
        if (isCurrentRequest()) {
          onSuccess(result.key);
        }
      } catch (error) {
        if (isCurrentRequest()) {
          const message = error instanceof Error ? error.message : String(error);
          notification.error(
            'Failed to upload file',
            message.toLowerCase().includes('unique filename')
              ? 'A file with this name already exists and no unique name could be generated. Please rename your file or delete existing files with similar names.'
              : message,
          );
        }
      } finally {
        if (isCurrentRequest()) {
          onUploadingChange(false);
        }
      }
    },
    [
      namespace,
      secretName,
      bucket,
      connection,
      sequence,
      onStart,
      onSuccess,
      onUploadingChange,
      notification,
      uploadFileToS3,
    ],
  );

  const processDrop = useCallback(
    (acceptedFiles: File[], fileRejections: FileRejection[], event: DropEvent) => {
      const sourceEvent = 'nativeEvent' in event ? event.nativeEvent : event;
      if (dropSelectionsRef.current.get(sourceEvent) !== selectionSequenceRef.current) {
        return;
      }
      const outcome = resolveSingleFileDropOutcome(acceptedFiles, fileRejections);
      if (outcome.kind === 'reject') {
        if (!namespace || !connection.isActive || activeConnectionRef.current !== connection) {
          return;
        }
        const payload = getTrainingDataDropRejectedNotification(outcome.fileRejections);
        if (payload) {
          notification.error(payload.title, payload.description);
        }
      } else if (outcome.kind === 'upload') {
        void uploadFile(outcome.file);
      }
    },
    [connection, namespace, notification, uploadFile],
  );

  return { uploadFile, processDrop, captureSelection };
}
