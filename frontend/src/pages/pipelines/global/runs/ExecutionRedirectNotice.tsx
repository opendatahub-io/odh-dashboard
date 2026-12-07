import * as React from 'react';
import { Alert, AlertActionCloseButton } from '@patternfly/react-core';
import { useSearchParams } from 'react-router-dom';

export const useHasExecutionRedirectNotice = (): boolean => {
  const [searchParams] = useSearchParams();
  const marker = searchParams.get('executionRedirect');
  return marker === 'list' || marker === 'detail';
};

const ExecutionRedirectNotice: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const marker = searchParams.get('executionRedirect');
  if (marker !== 'list' && marker !== 'detail') {
    return null;
  }

  const dismiss = () => {
    const next = new URLSearchParams(searchParams);
    next.delete('executionRedirect');
    setSearchParams(next, { replace: true });
  };

  return (
    <Alert
      variant="info"
      isInline
      title="Execution browsing has moved to Runs"
      data-testid="execution-redirect-notice"
      actionClose={
        <AlertActionCloseButton onClose={dismiss} aria-label="Dismiss execution notice" />
      }
    >
      Open a run and select a task in its graph to see task details.
      {marker === 'detail' && ' An old execution ID cannot select a task automatically.'}
    </Alert>
  );
};

export default ExecutionRedirectNotice;
