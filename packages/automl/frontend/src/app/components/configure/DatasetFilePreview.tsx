import React from 'react';
import { Button, Content, Flex, Spinner } from '@patternfly/react-core';
import { Tearsheet, TearsheetBody, TearsheetHeader } from '@patternfly/react-component-groups';
import { useS3GetFileSchemaQuery } from '~/app/hooks/useS3GetFileSchemaQuery';
import DatasetSampleTable from './DatasetSampleTable';
import DatasetSamplingError from './DatasetSamplingError';

export type DatasetFilePreviewProps = {
  namespace: string;
  secretName: string;
  bucket?: string;
  fileKey: string;
  onClose: () => void;
};

export default function DatasetFilePreview({
  namespace,
  secretName,
  bucket,
  fileKey,
  onClose,
}: DatasetFilePreviewProps): React.JSX.Element {
  const query = useS3GetFileSchemaQuery(namespace, secretName, bucket, fileKey, true);
  const hasSample = Boolean(query.sample?.columns.length && query.sample.sampleRows.length);
  let loadingMessage = 'Sampling file preview…';
  if (query.isPaused) {
    loadingMessage = 'Waiting for connection…';
  } else if (hasSample) {
    loadingMessage = 'Refreshing file preview…';
  }
  return (
    <Tearsheet
      isOpen
      stackLevel={1}
      modalProps={{ backdropClassName: 'automl-dataset-file-preview-backdrop' }}
      onClose={onClose}
      onEscapePress={(event) => {
        if (event.defaultPrevented) {
          return;
        }
        event.stopImmediatePropagation();
        onClose();
      }}
      // Parent and child share PatternFly's modal stack and screen-reader isolation target.
      appendTo={() => document.body}
      aria-label={`Preview ${fileKey}`}
    >
      <TearsheetHeader title={fileKey.split('/').pop() ?? fileKey} />
      <TearsheetBody>
        {hasSample && (query.isFetching || query.isPaused || query.error) && (
          <Content component="small">Showing previously sampled data.</Content>
        )}
        {hasSample && !query.error && (
          <Button
            variant="link"
            isInline
            isDisabled={query.isFetching || query.isPaused}
            onClick={() => {
              void query.refetch();
            }}
          >
            Refresh preview
          </Button>
        )}
        {(query.isPaused || query.isFetching) && (
          <Flex alignItems={{ default: 'alignItemsCenter' }} role="status">
            <Spinner size="sm" aria-label="Sampling file" />
            <span>{loadingMessage}</span>
          </Flex>
        )}
        {query.error && (
          <DatasetSamplingError
            error={query.error}
            isRetrying={query.isFetching}
            onRetry={() => {
              void query.refetch();
            }}
          />
        )}
        {query.sample && (hasSample || (!query.isFetching && !query.isPaused && !query.error)) && (
          <DatasetSampleTable
            sample={query.sample}
            label={`Preview of ${fileKey}`}
            initialPerPage={20}
            onRetry={() => {
              void query.refetch();
            }}
          />
        )}
      </TearsheetBody>
    </Tearsheet>
  );
}
