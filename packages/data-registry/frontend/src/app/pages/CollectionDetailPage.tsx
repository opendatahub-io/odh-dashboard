import React from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import {
  Breadcrumb,
  BreadcrumbItem,
  Button,
  Content,
  Dropdown,
  DropdownList,
  DropdownItem,
  Divider,
  EmptyState,
  EmptyStateBody,
  EmptyStateFooter,
  EmptyStateVariant,
  Flex,
  FlexItem,
  Label,
  MenuToggle,
  Tooltip,
} from '@patternfly/react-core';
import { EllipsisVIcon, SearchIcon } from '@patternfly/react-icons';
import ApplicationsPage from '~/app/components/ApplicationsPage';
import { useCollectionDetail } from '~/app/hooks/useCollectionDetail';
import { useAssets } from '~/app/hooks/useAssets';
import { useCollections } from '~/app/hooks/useCollections';
import { useLabels } from '~/app/hooks/useLabels';
import { browseUrl, collectionDetailUrl } from '~/app/utilities/routes';
import { hasDataRegistryWriteAccess } from '~/app/utilities/access';
import DeleteCollectionModal from '~/app/components/DeleteCollectionModal';
import ManageCollectionsModal from '~/app/components/ManageCollectionsModal';
import RenameCollectionModal from '~/app/components/RenameCollectionModal';
import ManageLabelsModal from '~/app/components/ManageLabelsModal';
import RegisterDataModal from '~/app/components/RegisterDataModal';
import type { CollectionInfo } from '~/app/hooks/useCollections';
import { useDataRegistryTrackEvent } from '~/app/hooks/useDataRegistryTrackEvent';
import { DATA_REGISTRY_EVENT_NAMES } from '~/app/utilities/tracking';
import {
  COLLECTION_DELETE_WITH_ASSETS_MESSAGE,
  DEFAULT_COLLECTION_DELETE_MESSAGE,
  DEFAULT_COLLECTION_NAME,
  DEFAULT_COLLECTION_RENAME_MESSAGE,
} from '~/app/utilities/collectionConstants';
import CollectionDetailView from './CollectionDetailView';

const CollectionDetailPage: React.FC = () => {
  const { project, collection } = useParams<{
    project: string;
    collection: string;
  }>();
  const navigate = useNavigate();
  const trackEvent = useDataRegistryTrackEvent();
  const pendingCollectionRename = React.useRef<string | null>(null);

  const [collectionDetail, loaded, loadError, refresh] = useCollectionDetail(project, collection);
  const [assets, assetsLoaded, assetsError, assetsRefresh, collectionNames] = useAssets(
    project || '',
  );
  const [, , collectionsError] = useCollections(project || '', assets, collectionNames);
  const [labels, , , labelsRefresh] = useLabels(project || '');
  const [isActionsOpen, setIsActionsOpen] = React.useState(false);
  const [isDeleteModalOpen, setIsDeleteModalOpen] = React.useState(false);
  const [isRenameModalOpen, setIsRenameModalOpen] = React.useState(false);
  const [isManageCollectionsOpen, setIsManageCollectionsOpen] = React.useState(false);
  const [isManageLabelsOpen, setIsManageLabelsOpen] = React.useState(false);
  const [isRegisterDataOpen, setIsRegisterDataOpen] = React.useState(false);
  const [returnToRegisterData, setReturnToRegisterData] = React.useState(false);

  const hasWriteAccess = hasDataRegistryWriteAccess(assetsError, loadError, collectionsError);

  const handleRefresh = React.useCallback(async () => {
    await Promise.all([refresh(), assetsRefresh(), labelsRefresh()]);
  }, [assetsRefresh, labelsRefresh, refresh]);

  const handleCollectionsModalClose = React.useCallback(async () => {
    setIsManageCollectionsOpen(false);
    const nextName = pendingCollectionRename.current;
    pendingCollectionRename.current = null;
    if (returnToRegisterData) {
      await assetsRefresh();
      setReturnToRegisterData(false);
      setIsRegisterDataOpen(true);
    }
    if (nextName && project) {
      navigate(collectionDetailUrl(project, nextName));
    }
  }, [assetsRefresh, navigate, project, returnToRegisterData]);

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
  const isDeleteDisabled = isDefaultCollection;

  // Convert CollectionDetail to CollectionInfo for the DeleteCollectionModal
  const collectionInfo: CollectionInfo | null = collectionDetail
    ? {
        name: collectionDetail.name,
        description: collectionDetail.description,
        assetNames: collectionDetail.assets.map((asset) => asset.name),
        assets: collectionDetail.assets.map((asset) => ({
          name: asset.name,
          assetType: asset.assetType,
        })),
        tableCount: collectionDetail.assets.filter((asset) => asset.assetType === 'table').length,
        volumeCount: collectionDetail.assets.filter((asset) => asset.assetType === 'volume').length,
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
          <DropdownItem
            key="register-data"
            onClick={() => {
              if (project) {
                trackEvent({
                  eventName: DATA_REGISTRY_EVENT_NAMES.registrationStarted,
                  properties: { project },
                });
              }
              setReturnToRegisterData(false);
              setIsRegisterDataOpen(true);
            }}
            isDisabled={!hasWriteAccess}
            data-testid="collection-action-register-data"
          >
            Register data
          </DropdownItem>
          <DropdownItem
            key="manage-collections"
            onClick={() => {
              setReturnToRegisterData(false);
              setIsManageCollectionsOpen(true);
            }}
            isDisabled={!hasWriteAccess}
            data-testid="collection-action-manage-collections"
          >
            Manage collections
          </DropdownItem>
          <Tooltip
            content={
              !hasWriteAccess
                ? 'You do not have permission to modify data registry resources'
                : isDefaultCollection
                  ? DEFAULT_COLLECTION_RENAME_MESSAGE
                  : 'Rename this collection'
            }
          >
            <DropdownItem
              key="rename"
              onClick={() => {
                if (!isDefaultCollection && hasWriteAccess) {
                  setIsRenameModalOpen(true);
                }
              }}
              isAriaDisabled={isDefaultCollection}
              isDisabled={!hasWriteAccess}
              data-testid="collection-action-rename"
            >
              Rename collection
            </DropdownItem>
          </Tooltip>
          <Divider component="li" />
          <Tooltip
            content={
              !hasWriteAccess
                ? 'You do not have permission to modify data registry resources'
                : isDefaultCollection
                  ? DEFAULT_COLLECTION_DELETE_MESSAGE
                  : hasAssets
                    ? COLLECTION_DELETE_WITH_ASSETS_MESSAGE
                    : 'Delete this collection'
            }
          >
            <DropdownItem
              key="delete"
              onClick={() => {
                if (!isDeleteDisabled && hasWriteAccess) {
                  setIsDeleteModalOpen(true);
                }
              }}
              isAriaDisabled={isDeleteDisabled}
              isDisabled={!hasWriteAccess}
              isDanger
              data-testid="collection-action-delete"
            >
              Delete collection
            </DropdownItem>
          </Tooltip>
        </DropdownList>
      </Dropdown>
      {isDeleteModalOpen && project && collectionInfo ? (
        <DeleteCollectionModal
          isOpen={isDeleteModalOpen}
          project={project}
          collection={collectionInfo}
          onDeleted={handleDeleted}
          onClose={() => setIsDeleteModalOpen(false)}
        />
      ) : null}
      {isRenameModalOpen && project && collection ? (
        <RenameCollectionModal
          isOpen={isRenameModalOpen}
          project={project}
          collectionName={collection}
          onClose={() => setIsRenameModalOpen(false)}
          onRenamed={(_previousName, nextName) => {
            setIsRenameModalOpen(false);
            navigate(collectionDetailUrl(project, nextName));
          }}
        />
      ) : null}
      {isManageCollectionsOpen && project ? (
        <ManageCollectionsModal
          isOpen={isManageCollectionsOpen}
          project={project}
          onRefresh={handleRefresh}
          onCollectionRenamed={(previousName, nextName) => {
            if (previousName === collection) {
              pendingCollectionRename.current = nextName;
            }
          }}
          onClose={handleCollectionsModalClose}
        />
      ) : null}
      {project && collection ? (
        <RegisterDataModal
          key={project}
          isOpen={isRegisterDataOpen}
          project={project}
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
        <CollectionDetailView
          collection={collectionDetail}
          project={project}
          collections={collectionNames}
          hasWriteAccess={hasWriteAccess}
          onAssetMoved={handleRefresh}
          onRegisterData={() => {
            if (project) {
              trackEvent({
                eventName: DATA_REGISTRY_EVENT_NAMES.registrationStarted,
                properties: { project },
              });
            }
            setReturnToRegisterData(false);
            setIsRegisterDataOpen(true);
          }}
          isRegisterDataDisabled={!hasWriteAccess}
        />
      ) : null}
    </ApplicationsPage>
  );
};

export default CollectionDetailPage;
