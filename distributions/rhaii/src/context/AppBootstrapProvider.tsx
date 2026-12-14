import React, { createContext, useContext, type FC, type PropsWithChildren } from 'react';
import {
  Bullseye,
  Button,
  EmptyState,
  EmptyStateBody,
  EmptyStateFooter,
  Spinner,
} from '@patternfly/react-core';
import { ExclamationCircleIcon } from '@patternfly/react-icons/dist/esm/icons/exclamation-circle-icon';
import { DashboardNamespaceContext } from './DashboardNamespaceContext';
import type { BootstrapStatus } from './fetchBootstrapStatus';
import { useAppBootstrap } from './useAppBootstrap';

const BootstrapStateContext = createContext<BootstrapStatus | null>(null);
const SENTENCE_END_PUNCTUATION = /[.!?]$/;

export const useBootstrapState = (): BootstrapStatus => {
  const state = useContext(BootstrapStateContext);
  if (!state) {
    throw new Error('useBootstrapState must be used below the app bootstrap provider.');
  }
  return state;
};

/**
 * Wait for the server to resolve the namespace before mounting dashboard consumers.
 */
const AppBootstrapProvider: FC<PropsWithChildren> = ({ children }) => {
  const { state, error, reload } = useAppBootstrap();

  if (error) {
    const message = error.message.trim();
    const errorSentence =
      message && !SENTENCE_END_PUNCTUATION.test(message) ? `${message}.` : message;

    return (
      <Bullseye>
        <EmptyState
          data-testid="bootstrap-error"
          headingLevel="h1"
          icon={ExclamationCircleIcon}
          titleText="Unable to start the dashboard"
        >
          <EmptyStateBody>
            {errorSentence} Verify the deployment configuration, sign in again, and retry. If the
            problem persists, contact your administrator.
          </EmptyStateBody>
          <EmptyStateFooter>
            <Button variant="primary" onClick={reload}>
              Retry
            </Button>
          </EmptyStateFooter>
        </EmptyState>
      </Bullseye>
    );
  }

  if (!state) {
    return (
      <Bullseye>
        <Spinner aria-label="Starting the dashboard" />
      </Bullseye>
    );
  }

  return (
    <BootstrapStateContext.Provider value={state}>
      <DashboardNamespaceContext.Provider value={state.namespace}>
        {children}
      </DashboardNamespaceContext.Provider>
    </BootstrapStateContext.Provider>
  );
};

export default AppBootstrapProvider;
