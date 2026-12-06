import React from 'react';
import { Alert, Button } from '@patternfly/react-core';

type DatasetSamplingErrorProps = {
  error?: Error | null;
  onRetry?: () => void;
  isRetrying?: boolean;
};

export default function DatasetSamplingError({
  error,
  onRetry,
  isRetrying = false,
}: DatasetSamplingErrorProps): React.JSX.Element {
  const code = error && 'code' in error ? error.code : undefined;
  const isSamplingLimitError = code === 'CSV_SAMPLE_LIMIT';
  const isCsvValidationError = code === 'CSV_VALIDATION' || isSamplingLimitError;
  if (isCsvValidationError) {
    return (
      <Alert
        variant="danger"
        isInline
        title="Unable to sample document data"
        data-testid="dataset-sampling-error"
      >
        {isSamplingLimitError
          ? 'The first 100 complete data rows must fit within the 1 MiB sampling limit. Reduce the size of those rows or select a different CSV file.'
          : 'Use a UTF-8 CSV file with a header and at least 100 data rows. Remove the file, correct the document, and select it again, or upload a different document.'}
      </Alert>
    );
  }
  return (
    <Alert
      variant="danger"
      isInline
      title="Unable to sample document data"
      data-testid="dataset-sampling-error"
      aria-busy={isRetrying}
    >
      An error occurred while sampling data from this document.{' '}
      {onRetry ? (
        <Button
          variant="link"
          isInline
          onClick={onRetry}
          isDisabled={isRetrying}
          isLoading={isRetrying}
          data-testid="dataset-sampling-retry"
        >
          Try again
        </Button>
      ) : (
        'Select the file again'
      )}
      {isRetrying && (
        <span role="status" aria-live="polite">
          Retrying sample…
        </span>
      )}
      , or upload a different document.
    </Alert>
  );
}
