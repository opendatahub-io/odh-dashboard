// Modules -------------------------------------------------------------------->

import React from 'react';
import { useTrackEvent } from '@odh-dashboard/analytics/react';
import {
  Breadcrumb,
  BreadcrumbItem,
  Flex,
  PageSection,
  Skeleton,
  Split,
  SplitItem,
} from '@patternfly/react-core';
import { Link, Navigate, useLocation, useParams, useSearchParams } from 'react-router-dom';
import ApplicationsPage from '~/app/components/ApplicationsPage';
import CreateConnectionButton from '~/app/components/CreateConnectionButton';
import { useConnectionType } from '~/app/hooks/useConnectionType';
import {
  ConnectionTypeIcon,
  ConnectionTypeLabel,
  ConnectionTypeValues,
} from '~/app/components/ConnectionType.tsx';
import { createConnection } from '~/app/api/dch.ts';
import CreateConnectionWizard from '~/app/components/CreateConnectionWizard/CreateConnectionWizard.tsx';
import {
  DATA_CONNECT_HUB_EVENT_NAMES,
  fireDataConnectHubTrackEvent,
} from '~/app/utilities/tracking';

// Types ---------------------------------------------------------------------->

// Globals -------------------------------------------------------------------->

// Private -------------------------------------------------------------------->

// Components ----------------------------------------------------------------->

type ConnectionTypeDetailsContentProps = {
  namespace: string;
};
const ConnectionTypeDetailsContent: React.FC<ConnectionTypeDetailsContentProps> = ({
  namespace,
}) => {
  const trackEvent = useTrackEvent();
  const { connectionTypeId = '' } = useParams<'connectionTypeId'>();
  const { search } = useLocation();
  const [connectionType, loaded, loadError] = useConnectionType(namespace, connectionTypeId);
  const [isConnectionWizardOpen, setIsConnectionWizardOpen] = React.useState<boolean>(false);
  const selectedConnectionTypeId = connectionType?.id;
  const initialFormData = React.useMemo(
    () =>
      selectedConnectionTypeId ? { data_connection_type_id: selectedConnectionTypeId } : undefined,
    [selectedConnectionTypeId],
  );

  const loadingSkeleton = <Skeleton screenreaderText="Loading connection type" />;

  let title = loadingSkeleton;
  let description = loadingSkeleton;

  if (connectionType) {
    title = (
      <Flex alignItems={{ default: 'alignItemsCenter' }}>
        <ConnectionTypeIcon
          connectionType={connectionType}
          iconProps={{
            size: 'xl',
            className: 'pf-v6-u-mr-md',
          }}
        />
        <span className="pf-v6-u-mr-md">{connectionType.resource.name}</span>
        <ConnectionTypeLabel connectionType={connectionType} />
      </Flex>
    );
    description = <>{connectionType.resource.description ?? ''}</>;
  }

  return (
    <ApplicationsPage
      title={title}
      description={description}
      breadcrumb={
        <Breadcrumb>
          <BreadcrumbItem>
            <Link to={{ pathname: '..', search }} relative="path">
              Connection types
            </Link>
          </BreadcrumbItem>
          <BreadcrumbItem isActive>
            {connectionType?.resource.name ?? loadingSkeleton}
          </BreadcrumbItem>
        </Breadcrumb>
      }
      headerAction={
        loaded && !loadError && connectionType ? (
          <Split hasGutter>
            <SplitItem>
              <CreateConnectionButton
                namespace={namespace}
                onCreate={() => {
                  fireDataConnectHubTrackEvent(trackEvent, {
                    eventName: DATA_CONNECT_HUB_EVENT_NAMES.addStarted,
                    properties: { project: namespace, source: 'connection_type_catalog' },
                  });
                  setIsConnectionWizardOpen(true);
                }}
                testId="connection-type-details-create-connection"
              />
            </SplitItem>
          </Split>
        ) : undefined
      }
      loaded={loaded}
      loadError={loadError}
      errorMessage="Unable to load connection type"
      empty={loaded && !connectionType}
      emptyMessage="Connection type not found"
    >
      <PageSection
        data-testid="connection-type-details"
        data-connection-type-id={connectionType?.metadata.id}
      >
        {connectionType && <ConnectionTypeValues connectionType={connectionType} />}
        {loaded && !loadError && connectionType && (
          <CreateConnectionWizard
            isOpen={isConnectionWizardOpen}
            namespace={namespace}
            onClose={() => setIsConnectionWizardOpen(false)}
            onCreate={(data, selectedNamespace) =>
              createConnection('')({}, selectedNamespace, data)
            }
            initialFormData={initialFormData}
          />
        )}
      </PageSection>
    </ApplicationsPage>
  );
};

const ConnectionTypeDetails: React.FC = () => {
  const { search } = useLocation();
  const [searchParams] = useSearchParams();
  const namespace = searchParams.get('project');

  if (namespace) {
    return <ConnectionTypeDetailsContent key={namespace} namespace={namespace} />;
  }

  return <Navigate to={{ pathname: '..', search }} relative="path" replace />;
};

// Public --------------------------------------------------------------------->

export default ConnectionTypeDetails;
