import React from 'react';
import { Alert, Spinner } from '@patternfly/react-core';
import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import { useConnectionAccess } from '~/app/hooks/useConnectionAccess';
import ConnectionSelectorMenu from '~/app/components/EmbeddableConnectionSelector/ConnectionSelectorMenu';
import type { ConnectionSelectorAvailability, EmbeddableConnectionSelectorProps } from '~/types';

const DATA_CONNECT_HUB_BACKEND_HEALTH = '/data-connect-hub/healthcheck/backend';
const BACKEND_HEALTH_SUCCESS_STATUS = 204;

const checkBackendHealth = async (signal: AbortSignal): Promise<void> => {
  const response = await fetch(DATA_CONNECT_HUB_BACKEND_HEALTH, { signal });
  if (response.status !== BACKEND_HEALTH_SUCCESS_STATUS) {
    throw new Error(`Connection backend health check failed with status ${response.status}`);
  }
};

const ConnectionSelectorSession: React.FC<EmbeddableConnectionSelectorProps> = ({
  namespace,
  unavailableFallback,
  onAvailabilityChange,
  ...menuProps
}) => {
  const areaAvailability = useIsAreaAvailable(SupportedArea.PLUGIN_DATA_CONNECT_HUB);
  const { isAllowed, loaded } = useConnectionAccess(namespace, 'get');
  const [availability, setAvailability] = React.useState<ConnectionSelectorAvailability>({
    status: 'checking',
  });
  const onAvailabilityChangeRef = React.useRef(onAvailabilityChange);

  React.useEffect(() => {
    onAvailabilityChangeRef.current = onAvailabilityChange;
  }, [onAvailabilityChange]);

  React.useEffect(() => {
    const controller = new AbortController();
    const notify = (next: ConnectionSelectorAvailability) => {
      if (!controller.signal.aborted) {
        setAvailability(next);
        onAvailabilityChangeRef.current?.(next);
      }
    };

    notify({ status: 'checking' });
    if (!areaAvailability.status) {
      notify({ status: 'unavailable', reason: 'feature-flag' });
    } else if (namespace && loaded) {
      if (!isAllowed) {
        notify({ status: 'unavailable', reason: 'permissions' });
      } else {
        checkBackendHealth(controller.signal)
          .then(() => notify({ status: 'available' }))
          .catch(() => notify({ status: 'unavailable', reason: 'backend' }));
      }
    }

    return () => controller.abort();
  }, [areaAvailability.status, isAllowed, loaded, namespace]);

  if (!areaAvailability.status || (loaded && !isAllowed) || availability.status === 'unavailable') {
    return (
      unavailableFallback ?? (
        <Alert
          variant="danger"
          isInline
          title="Connection selector unavailable"
          data-testid="connection-selector-unavailable"
        >
          The connection selector is not available in this environment.
        </Alert>
      )
    );
  }

  if (!namespace) {
    return <Alert variant="info" isInline title="Select a project to view connections" />;
  }

  if (!loaded || availability.status === 'checking') {
    return <Spinner aria-label="Loading connection selector" />;
  }

  return <ConnectionSelectorMenu namespace={namespace} {...menuProps} />;
};

/** Public federated entry point, independent of the DCH application providers. */
const EmbeddableConnectionSelectorRemote: React.FC<EmbeddableConnectionSelectorProps> = (props) => (
  <ConnectionSelectorSession key={props.namespace} {...props} />
);

export default EmbeddableConnectionSelectorRemote;
