import React, { createContext, useContext, useMemo, type FC, type PropsWithChildren } from 'react';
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
import { useAppBootstrap, type AppBootstrap, type BootstrapState } from './useAppBootstrap';

export const BootstrapStateContext = createContext<BootstrapState | null>(null);
type DiscoveryRetry = Pick<AppBootstrap, 'retryDiscovery' | 'retryingDiscovery'>;
const DiscoveryRetryContext = createContext<DiscoveryRetry>({
  retryDiscovery: () => undefined,
  retryingDiscovery: false,
});

export const useBootstrapState = (): BootstrapState => {
  const state = useContext(BootstrapStateContext);
  if (!state) {
    throw new Error('useBootstrapState must be used below the app bootstrap provider.');
  }
  return state;
};

export const useDiscoveryRetry = (): DiscoveryRetry => useContext(DiscoveryRetryContext);

/**
 * Wait for the server to resolve the namespace before mounting dashboard consumers.
 */
const AppBootstrapProvider: FC<PropsWithChildren> = ({ children }) => {
  const { state, error, reload, retryDiscovery, retryingDiscovery } = useAppBootstrap();
  const discoveryRetry = useMemo(
    () => ({ retryDiscovery, retryingDiscovery }),
    [retryDiscovery, retryingDiscovery],
  );

  if (error) {
    const message = error.message.trim();
    const errorSentence = message && !/[.!?]$/.test(message) ? `${message}.` : message;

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
    <DiscoveryRetryContext.Provider value={discoveryRetry}>
      <BootstrapStateContext.Provider value={state}>
        <DashboardNamespaceContext.Provider value={state.namespace}>
          {children}
        </DashboardNamespaceContext.Provider>
      </BootstrapStateContext.Provider>
    </DiscoveryRetryContext.Provider>
  );
};

export default AppBootstrapProvider;
