import React from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import {
  Breadcrumb,
  BreadcrumbItem,
  Button,
  Content,
  Dropdown,
  DropdownList,
  Divider,
  EmptyState,
  EmptyStateBody,
  EmptyStateFooter,
  EmptyStateVariant,
  Flex,
  FlexItem,
  Label,
  MenuToggle,
} from '@patternfly/react-core';
import { EllipsisVIcon, SearchIcon } from '@patternfly/react-icons';
import ApplicationsPage from '~/app/components/ApplicationsPage';
import { useCollectionDetail } from '~/app/hooks/useCollectionDetail';
import { useAssets } from '~/app/hooks/useAssets';
import { useLabels } from '~/app/hooks/useLabels';
import { browseUrl } from '~/app/utilities/routes';
import {
  canManageRegistryResources,
  registryAccessBlockReason,
  registryPermissionTooltip,
  useDataRegistryAccess,
} from '~/app/utilities/access';
import { GuardedDropdownItem } from '~/app/components/AccessAction';
import RegistryAccessAlert from '~/app/components/RegistryAccessAlert';
import DeleteCollectionModal from '~/app/components/DeleteCollectionModal';
import ManageCollectionsModal from '~/app/components/ManageCollectionsModal';
import ManageLabelsModal from '~/app/components/ManageLabelsModal';
import RegisterDataModal from '~/app/components/RegisterDataModal';
import type { CollectionInfo } from '~/app/hooks/useCollections';
import { useDataRegistryTrackEvent } from '~/app/hooks/useDataRegistryTrackEvent';
import { DATA_REGISTRY_EVENT_NAMES } from '~/app/utilities/tracking';
import {
  DEFAULT_COLLECTION_DELETE_MESSAGE,
  DEFAULT_COLLECTION_NAME,
  NON_EMPTY_COLLECTION_DELETE_MESSAGE,
} from '~/app/utilities/collectionConstants';
import CollectionDetailView from './CollectionDetailView';

const CollectionDetailPage: React.FC = () => {
  const { project, collection } = useParams<{
    project: string;
    collection: string;
  }>();
  const navigate = useNavigate();
  const trackEvent = useDataRegistryTrackEvent();

  const [collectionDetail, loaded, loadError, refresh] = useCollectionDetail(project, collection);
  const [assets, assetsLoaded, , assetsRefresh, collectionNames] = useAssets(project || '');
  const [labels, , , labelsRefresh] = useLabels(project || '');
  const [isActionsOpen, setIsActionsOpen] = React.useState(false);
  const [isDeleteModalOpen, setIsDeleteModalOpen] = React.useState(false);
  const [isManageCollectionsOpen, setIsManageCollectionsOpen] = React.useState(false);
  const [isManageLabelsOpen, setIsManageLabelsOpen] = React.useState(false);
  const [isRegisterDataOpen, setIsRegisterDataOpen] = React.useState(false);
  const [returnToRegisterData, setReturnToRegisterData] = React.useState(false);

  const access = useDataRegistryAccess(project);
  const registerReason = registryAccessBlockReason(
    access,
    access.create,
    registryPermissionTooltip('register', 'this data asset'),
  );
  const manageCollectionsReason = registryAccessBlockReason(
    access,
    canManageRegistryResources(access),
    registryPermissionTooltip('manage', 'collections'),
  );
  const deleteAccessReason = registryAccessBlockReason(
    access,
    access.delete,
    registryPermissionTooltip('delete', 'this collection'),
  );

  const handleRefresh = React.useCallback(async () => {
    await Promise.all([refresh(), assetsRefresh(), labelsRefresh()]);
  }, [assetsRefresh, labelsRefresh, refresh]);

  const handleCollectionsModalClose = React.useCallback(async () => {
    setIsManageCollectionsOpen(false);
    if (returnToRegisterData) {
      await assetsRefresh();
      setReturnToRegisterData(false);
      setIsRegisterDataOpen(true);
    }
  }, [assetsRefresh, returnToRegisterData]);

  const handleLabelsModalClose = React.useCallback(() => {
    setIsManageLabelsOpen(false);
    if (returnToRegisterData) {
      setReturnToRegisterData(false);
      setIsRegisterDataOpen(true);
    }
  }, [returnToRegisterData]);

  const handleDeleted = React.useCallback(() => {
    navigate(browseUrl(project));
  }, [project, navigate]);

  const displayName = collection || 'Loading...';
  const hasAssets = (collectionDetail?.assets.length ?? 0) > 0;
  const isDefaultCollection = collection === DEFAULT_COLLECTION_NAME;
  const isDeleteDisabled = hasAssets || isDefaultCollection;

  // Convert CollectionDetail to CollectionInfo for the DeleteCollectionModal
  const collectionInfo: CollectionInfo | null = collectionDetail
    ? {
        name: collectionDetail.name,
        description: collectionDetail.description,
        assetNames: collectionDetail.assets.map((a) => a.name),
        tableCount: collectionDetail.structuredCount,
        volumeCount: collectionDetail.unstructuredCount,
      }
    : null;

  const breadcrumb = (
    <Breadcrumb>
      <BreadcrumbItem
        render={({ className }) => (
          <Link className={className} to={browseUrl(project)}>
            Data Registry – {project || ''}
          </Link>
        )}
      />
      <BreadcrumbItem isActive>{displayName}</BreadcrumbItem>
    </Breadcrumb>
  );

  const headerAction = (
    <>
      <Dropdown
        isOpen={isActionsOpen}
        onSelect={() => setIsActionsOpen(false)}
        onOpenChange={setIsActionsOpen}
        toggle={(toggleRef) => (
          <MenuToggle
            ref={toggleRef}
            variant="plain"
            onClick={() => setIsActionsOpen((prev) => !prev)}
            isExpanded={isActionsOpen}
            aria-label="Actions"
            data-testid="collection-actions-toggle"
          >
            <EllipsisVIcon />
          </MenuToggle>
        )}
        popperProps={{ position: 'right' }}
      >
        <DropdownList>
          <GuardedDropdownItem
            onSelect={() => {
              if (registerReason) {
                return;
              }
              if (project) {
                trackEvent({
                  eventName: DATA_REGISTRY_EVENT_NAMES.registrationStarted,
                  properties: { project },
                });
              }
              setReturnToRegisterData(false);
              setIsRegisterDataOpen(true);
            }}
            reason={registerReason}
            testId="collection-action-register-data"
          >
            Register data
          </GuardedDropdownItem>
          <GuardedDropdownItem
            onSelect={() => {
              if (manageCollectionsReason) {
                return;
              }
              setReturnToRegisterData(false);
              setIsManageCollectionsOpen(true);
            }}
            reason={manageCollectionsReason}
            testId="collection-action-manage-collections"
          >
            Manage collections
          </GuardedDropdownItem>
          <Divider component="li" />
          <GuardedDropdownItem
            onSelect={() => {
              if (deleteAccessReason || isDeleteDisabled) {
                return;
              }
              setIsDeleteModalOpen(true);
            }}
            reason={
              deleteAccessReason ??
              (isDefaultCollection
                ? DEFAULT_COLLECTION_DELETE_MESSAGE
                : hasAssets
                  ? NON_EMPTY_COLLECTION_DELETE_MESSAGE
                  : undefined)
            }
            isDanger
            testId="collection-action-delete"
          >
            Delete collection
          </GuardedDropdownItem>
        </DropdownList>
      </Dropdown>
      {isDeleteModalOpen && project && collectionInfo ? (
        <DeleteCollectionModal
          isOpen={isDeleteModalOpen}
          project={project}
          collection={collectionInfo}
          access={access}
          onDeleted={handleDeleted}
          onClose={() => setIsDeleteModalOpen(false)}
        />
      ) : null}
      {isManageCollectionsOpen && project ? (
        <ManageCollectionsModal
          isOpen={isManageCollectionsOpen}
          project={project}
          access={access}
          onRefresh={handleRefresh}
          onClose={handleCollectionsModalClose}
        />
      ) : null}
      {project && collection ? (
        <RegisterDataModal
          key={project}
          isOpen={isRegisterDataOpen}
          project={project}
          access={access}
          collections={collectionNames}
          hasExistingDchConnectionReferences={
            assetsLoaded && assets.some((asset) => asset.rawAsset?.connection_ref?.type === 'dch')
          }
          hasExistingRhaiConnectionReferences={
            assetsLoaded &&
            assets.some((asset) => asset.rawAsset?.connection_ref?.type === 'secret')
          }
          onCreated={handleRefresh}
          onManageCollections={() => {
            setIsRegisterDataOpen(false);
            setReturnToRegisterData(true);
            setIsManageCollectionsOpen(true);
          }}
          onManageLabels={() => {
            setIsRegisterDataOpen(false);
            setReturnToRegisterData(true);
            setIsManageLabelsOpen(true);
          }}
          onClose={() => {
            setIsRegisterDataOpen(false);
            setReturnToRegisterData(false);
          }}
        />
      ) : null}
      {project ? (
        <ManageLabelsModal
          isOpen={isManageLabelsOpen}
          onClose={handleLabelsModalClose}
          project={project}
          labels={labels}
          assets={assets}
          access={access}
          onRefresh={handleRefresh}
        />
      ) : null}
    </>
  );

  const title = (
    <Flex spaceItems={{ default: 'spaceItemsSm' }} alignItems={{ default: 'alignItemsCenter' }}>
      <FlexItem>{displayName}</FlexItem>
      <FlexItem>
        <Label isCompact data-testid="collection-type-badge">
          Collection
        </Label>
      </FlexItem>
    </Flex>
  );

  const description = collectionDetail?.description ? (
    <Content component="p" data-testid="collection-description">
      {collectionDetail.description}
    </Content>
  ) : null;

  return (
    <ApplicationsPage
      title={title}
      description={description}
      breadcrumb={breadcrumb}
      headerAction={headerAction}
      loaded={loaded}
      loadError={loadError}
      onRetry={refresh}
      empty={loaded && !collectionDetail}
      emptyStatePage={
        <EmptyState
          headingLevel="h2"
          icon={SearchIcon}
          titleText="Collection not found"
          variant={EmptyStateVariant.full}
          data-testid="collection-not-found-empty-state"
        >
          <EmptyStateBody>
            The collection you are looking for does not exist or you do not have permission to view
            it.
          </EmptyStateBody>
          <EmptyStateFooter>
            <Button
              variant="primary"
              component={(props) => <Link {...props} to={browseUrl(project)} />}
            >
              Return to data browse
            </Button>
          </EmptyStateFooter>
        </EmptyState>
      }
      provideChildrenPadding
    >
      {collectionDetail ? (
        <>
          <RegistryAccessAlert access={access} />
          <CollectionDetailView
            collection={collectionDetail}
            project={project}
            onRegisterData={() => {
              if (registerReason) {
                return;
              }
              if (project) {
                trackEvent({
                  eventName: DATA_REGISTRY_EVENT_NAMES.registrationStarted,
                  properties: { project },
                });
              }
              setReturnToRegisterData(false);
              setIsRegisterDataOpen(true);
            }}
            registerDataReason={registerReason}
          />
        </>
      ) : null}
    </ApplicationsPage>
  );
};

export default CollectionDetailPage;
