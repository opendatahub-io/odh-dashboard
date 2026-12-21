import React from 'react';
import { useTrackEvent } from '@odh-dashboard/analytics/react';
import { EmptyState, EmptyStateBody, PageSection, Spinner } from '@patternfly/react-core';
import { useLocation, useNavigate } from 'react-router-dom';
import UnauthorizedError from '@odh-dashboard/ui-core/components/UnauthorizedError';
import { isConnectionAccessForbidden } from '~/app/api/dch';
import ConnectionTypesGallery from '~/app/components/ConnectionTypesGallery/ConnectionTypesGallery';
import { useConnectionTypes } from '~/app/hooks/useConnectionTypes';
import type { ConnectionType } from '~/app/types';
import {
  DATA_CONNECT_HUB_EVENT_NAMES,
  fireDataConnectHubTrackEvent,
  isGlobalConnectionType,
} from '~/app/utilities/tracking';

type ConnectionTypesTabProps = { namespace: string };

const ConnectionTypesTab: React.FC<ConnectionTypesTabProps> = ({ namespace }) => {
  const trackEvent = useTrackEvent();
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  const [connectionTypes, typesLoaded, typesError] = useConnectionTypes(namespace);

  const handleConnectionTypeClick = React.useCallback(
    (connectionType: ConnectionType) => {
      fireDataConnectHubTrackEvent(trackEvent, {
        eventName: DATA_CONNECT_HUB_EVENT_NAMES.typeSelected,
        properties: {
          connectionTypeProvider: connectionType.resource.provider,
          isGlobalType: isGlobalConnectionType(connectionType),
          project: namespace,
        },
      });
      const detailsPath = `${pathname.replace(/\/$/, '')}/${encodeURIComponent(
        connectionType.metadata.id,
      )}${search}`;
      navigate(detailsPath);
    },
    [navigate, namespace, pathname, search, trackEvent],
  );

  const hasError = Boolean(typesError);
  const isUnauthorized = isConnectionAccessForbidden(typesError);
  const shouldRenderLoadingState = !typesLoaded && !hasError;
  const shouldRenderGallery = typesLoaded && !hasError;

  if (isUnauthorized) {
    return <UnauthorizedError accessDomain="connection types" />;
  }

  return (
    <PageSection isFilled>
      <p className="pf-v6-u-mb-md" data-testid="connection-types-description">
        Discover and configure pre-defined data connections available to your organization. Browse
        available catalogs to easily connect your projects to external storage, databases, and
        services.
      </p>
      {shouldRenderLoadingState && (
        <EmptyState headingLevel="h3" titleText="Loading data connection types">
          <Spinner aria-label="Loading data connection types" />
        </EmptyState>
      )}
      {hasError && (
        <EmptyState headingLevel="h3" titleText="Unable to load data connection types">
          <EmptyStateBody>{typesError?.message}</EmptyStateBody>
        </EmptyState>
      )}
      {shouldRenderGallery && (
        <ConnectionTypesGallery
          connectionTypes={connectionTypes}
          onConnectionTypeClick={handleConnectionTypeClick}
        />
      )}
    </PageSection>
  );
};

export default ConnectionTypesTab;
