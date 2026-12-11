import { Bullseye, PageSection, Spinner } from '@patternfly/react-core';
import React from 'react';
import PageLoadErrorState from '~/app/components/PageLoadErrorState';
import { useApiKeysPageLoad } from '~/app/hooks/useApiKeysPageLoad';
import { APIKey } from '~/app/types/api-key';
import {
  ApiKeyAccessModalInitiatedFrom,
  ApiKeyCreateInitiatedFrom,
  ApiKeyRevokeInitiatedFrom,
} from '~/app/types/event-tracking';
import CreateApiKeyModal from './CreateApiKeyModal';
import AccessDetailsModal from './AccessDetailsModal';
import EmptyApiKeysPage from './EmptyApiKeysPage';
import ApiKeysTable from './allKeys/ApiKeysTable';
import RevokeApiKeyModal from './RevokeApiKeyModal';
import ApiKeysToolbar from './allKeys/ApiKeysToolbar';

const ApiKeysTab: React.FC = () => {
  const [isModalOpen, setIsModalOpen] = React.useState(false);
  const [revokeApiKey, setRevokeApiKey] = React.useState<APIKey | undefined>(undefined);
  const [accessDetailsApiKey, setAccessDetailsApiKey] = React.useState<APIKey | undefined>(
    undefined,
  );

  const pageState = useApiKeysPageLoad();

  const {
    adminControlsEnabled,
    subscriptions,
    response,
    hasAnyApiKeys,
    loaded,
    loadError,
    refreshAll,
    filterData,
    isKeyInactive,
    localUsername,
    setLocalUsername,
    page,
    perPage,
    sortField,
    sortDirection,
    isFetching,
    onUsernameChange,
    onStatusToggle,
    onStatusClear,
    onSubscriptionChange,
    onSort,
    onSetPage,
    onPerPageSelect,
    onClearFilters,
    statusSubscriptionDetails,
    accessibleSubscriptionDetails,
    maxExpirationDays,
    apiKeyConfigError,
  } = pageState;

  const subscriptionOptions = React.useMemo(
    () =>
      subscriptions.map((sub) => ({
        name: sub.subscription_id_header,
        displayName: sub.display_name ?? sub.subscription_id_header,
      })),
    [subscriptions],
  );

  const apiKeys = response.data;
  const hasMore = response.has_more;

  const activeApiKeys = apiKeys.filter((apiKey) => apiKey.status === 'active');

  if (loadError) {
    return <PageLoadErrorState error={loadError} title="Error loading API keys" />;
  }

  if (!loaded) {
    return (
      <PageSection isFilled>
        <Bullseye>
          <Spinner />
        </Bullseye>
      </PageSection>
    );
  }

  if (!hasAnyApiKeys) {
    return (
      <>
        {isModalOpen && (
          <CreateApiKeyModal
            initiatedFrom={ApiKeyCreateInitiatedFrom.API_KEYS_TOOLBAR}
            maxExpirationDays={maxExpirationDays}
            apiKeyConfigError={apiKeyConfigError}
            onClose={() => {
              setIsModalOpen(false);
              refreshAll();
            }}
          />
        )}
        <EmptyApiKeysPage onCreateApiKey={() => setIsModalOpen(true)} />
      </>
    );
  }

  return (
    <>
      {isModalOpen && (
        <CreateApiKeyModal
          initiatedFrom={ApiKeyCreateInitiatedFrom.API_KEYS_TOOLBAR}
          maxExpirationDays={maxExpirationDays}
          apiKeyConfigError={apiKeyConfigError}
          onClose={() => {
            setIsModalOpen(false);
            refreshAll();
          }}
        />
      )}
      <PageSection isFilled>
        <ApiKeysTable
          onRevokeApiKey={setRevokeApiKey}
          onViewAccessDetails={setAccessDetailsApiKey}
          apiKeys={apiKeys}
          subscriptionDetails={statusSubscriptionDetails}
          accessibleSubscriptionDetails={accessibleSubscriptionDetails}
          isKeyInactive={isKeyInactive}
          hasMore={hasMore}
          page={page}
          perPage={perPage}
          sortField={sortField}
          sortDirection={sortDirection}
          onSetPage={onSetPage}
          onPerPageSelect={onPerPageSelect}
          onSort={onSort}
          onClearFilters={onClearFilters}
          isFetching={isFetching}
          isMaasAdmin={adminControlsEnabled}
          toolbarContent={
            <ApiKeysToolbar
              isMaasAdmin={adminControlsEnabled}
              setIsModalOpen={setIsModalOpen}
              filterData={filterData}
              localUsername={localUsername}
              setLocalUsername={setLocalUsername}
              onUsernameChange={onUsernameChange}
              onStatusToggle={onStatusToggle}
              onStatusClear={onStatusClear}
              subscriptions={subscriptionOptions}
              onSubscriptionChange={onSubscriptionChange}
              activeApiKeys={activeApiKeys}
              refresh={refreshAll}
            />
          }
        />
      </PageSection>
      {accessDetailsApiKey && (
        <AccessDetailsModal
          apiKey={accessDetailsApiKey}
          initiatedFrom={ApiKeyAccessModalInitiatedFrom.ACCESS_COLUMN}
          onClose={() => setAccessDetailsApiKey(undefined)}
        />
      )}
      {revokeApiKey && revokeApiKey.name && (
        <RevokeApiKeyModal
          apiKey={revokeApiKey}
          initiatedFrom={ApiKeyRevokeInitiatedFrom.API_KEYS_TABLE}
          onClose={(revoked) => {
            setRevokeApiKey(undefined);
            if (revoked) {
              refreshAll();
            }
          }}
        />
      )}
    </>
  );
};

export default ApiKeysTab;
