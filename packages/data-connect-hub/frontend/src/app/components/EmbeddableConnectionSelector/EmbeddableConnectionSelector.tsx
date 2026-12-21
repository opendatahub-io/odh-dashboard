import React from 'react';
import { getInstance, init, loadRemote, registerRemotes } from '@module-federation/runtime';
import { Alert, Spinner } from '@patternfly/react-core';
import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import type { EmbeddableConnectionSelectorProps } from '@odh-dashboard/data-connect-hub/types';

const DATA_CONNECT_HUB_ENTRY = '/_mf/dataConnectHub/remoteEntry.js';
const REMOTE_MODULE = 'dataConnectHub/EmbeddableConnectionSelector';

let hasRegisteredRemote = false;

const ConnectionSelectorUnavailableFallback: React.FC = () => (
  <Alert
    variant="danger"
    isInline
    title="Connection selector unavailable"
    data-testid="connection-selector-unavailable"
  >
    The connection selector is not available in this environment.
  </Alert>
);

type RemoteConnectionSelectorErrorBoundaryProps = {
  isOpen: boolean;
  resetSession: number;
  unavailableFallback?: React.ReactNode;
  onAvailabilityChange?: EmbeddableConnectionSelectorProps['onAvailabilityChange'];
  children: React.ReactNode;
};

class RemoteConnectionSelectorErrorBoundary extends React.Component<
  RemoteConnectionSelectorErrorBoundaryProps,
  { hasError: boolean; resetSession: number }
> {
  state = { hasError: false, resetSession: 0 };

  static getDerivedStateFromProps(
    props: RemoteConnectionSelectorErrorBoundaryProps,
    state: { hasError: boolean; resetSession: number },
  ) {
    if (props.resetSession !== state.resetSession) {
      return { hasError: false, resetSession: props.resetSession };
    }
    return null;
  }

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch() {
    this.props.onAvailabilityChange?.({ status: 'unavailable', reason: 'remote' });
  }

  render() {
    if (this.state.hasError && !this.props.isOpen) {
      return null;
    }
    if (this.state.hasError) {
      return this.props.unavailableFallback ?? <ConnectionSelectorUnavailableFallback />;
    }
    return this.props.children;
  }
}

const registerDataConnectHubRemote = (): void => {
  if (hasRegisteredRemote) {
    return;
  }

  const remote = {
    name: 'dataConnectHub',
    entry: DATA_CONNECT_HUB_ENTRY,
  };

  if (getInstance()) {
    registerRemotes([remote], { force: true });
  } else {
    init({
      name: 'connectionSelectorConsumer',
      remotes: [remote],
    });
  }
  hasRegisteredRemote = true;
};

/**
 * Consumer-facing loader for the federated connection selector. Only the
 * availability-aware public facade is exposed by the DCH remote.
 */
const EmbeddableConnectionSelector: React.FC<EmbeddableConnectionSelectorProps> = ({
  isOpen = true,
  namespace,
  unavailableFallback,
  onAvailabilityChange,
  ...selectorProps
}) => {
  const areaAvailability = useIsAreaAvailable(SupportedArea.PLUGIN_DATA_CONNECT_HUB);
  const [remoteComponent, setRemoteComponent] =
    React.useState<React.ComponentType<EmbeddableConnectionSelectorProps> | null>(null);
  const [isRemoteLoading, setIsRemoteLoading] = React.useState(true);
  const [isRemoteUnavailable, setIsRemoteUnavailable] = React.useState(false);
  const [isFeatureUnavailable, setIsFeatureUnavailable] = React.useState(false);
  const [remoteRenderSession, setRemoteRenderSession] = React.useState(0);
  const onAvailabilityChangeRef = React.useRef(onAvailabilityChange);

  React.useEffect(() => {
    onAvailabilityChangeRef.current = onAvailabilityChange;
  }, [onAvailabilityChange]);

  React.useEffect(() => {
    if (!isOpen) {
      setIsRemoteLoading(true);
      setIsRemoteUnavailable(false);
      setIsFeatureUnavailable(false);
      return undefined;
    }

    let cancelled = false;
    onAvailabilityChangeRef.current?.({ status: 'checking' });
    setIsRemoteLoading(true);
    setIsRemoteUnavailable(false);
    setIsFeatureUnavailable(false);

    if (!areaAvailability.status) {
      setIsRemoteLoading(false);
      setIsFeatureUnavailable(true);
      onAvailabilityChangeRef.current?.({ status: 'unavailable', reason: 'feature-flag' });
      return undefined;
    }

    try {
      registerDataConnectHubRemote();
    } catch {
      setIsRemoteLoading(false);
      setIsRemoteUnavailable(true);
      onAvailabilityChangeRef.current?.({ status: 'unavailable', reason: 'remote' });
      return undefined;
    }

    loadRemote<{
      default: React.ComponentType<EmbeddableConnectionSelectorProps>;
    }>(REMOTE_MODULE)
      .then((module) => {
        if (cancelled) {
          return;
        }
        const component = module?.default ?? null;
        setRemoteComponent(() => component);
        if (component) {
          setRemoteRenderSession((session) => session + 1);
        }
        setIsRemoteLoading(false);
        setIsRemoteUnavailable(!component);
        if (!component) {
          onAvailabilityChangeRef.current?.({ status: 'unavailable', reason: 'remote' });
        }
      })
      .catch(() => {
        if (cancelled) {
          return;
        }
        setIsRemoteLoading(false);
        setIsRemoteUnavailable(true);
        onAvailabilityChangeRef.current?.({ status: 'unavailable', reason: 'remote' });
      });

    return () => {
      cancelled = true;
    };
  }, [areaAvailability.status, isOpen]);

  if (!isOpen && !remoteComponent) {
    return null;
  }

  if (isOpen && isRemoteLoading && !remoteComponent) {
    return (
      <Spinner aria-label="Loading connection selector" data-testid="connection-selector-loading" />
    );
  }

  if (isOpen && (isFeatureUnavailable || isRemoteUnavailable || !remoteComponent)) {
    return unavailableFallback ?? <ConnectionSelectorUnavailableFallback />;
  }

  if (!remoteComponent) {
    return null;
  }

  const Selector = remoteComponent;
  return (
    <RemoteConnectionSelectorErrorBoundary
      isOpen={isOpen}
      resetSession={remoteRenderSession}
      unavailableFallback={unavailableFallback}
      onAvailabilityChange={onAvailabilityChange}
    >
      <Selector
        isOpen={isOpen}
        namespace={namespace}
        unavailableFallback={unavailableFallback}
        onAvailabilityChange={onAvailabilityChange}
        {...selectorProps}
      />
    </RemoteConnectionSelectorErrorBoundary>
  );
};

export default EmbeddableConnectionSelector;
