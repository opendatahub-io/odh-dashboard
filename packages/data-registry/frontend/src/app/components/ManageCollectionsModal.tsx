import React from 'react';
import {
  Modal,
  ModalHeader,
  ModalBody,
  ModalFooter,
  Button,
  Alert,
  SearchInput,
  Stack,
  StackItem,
  Toolbar,
  ToolbarContent,
  ToolbarItem,
  Tooltip,
  TextInput,
  FormHelperText,
  HelperText,
  HelperTextItem,
} from '@patternfly/react-core';
import { CheckIcon, TimesIcon, TrashIcon } from '@patternfly/react-icons';
import { Table, Thead, Tr, Th, Tbody, Td } from '@patternfly/react-table';
import { Link } from 'react-router-dom';
import { useSettings } from 'mod-arch-core';
import { createCollection, is403Error, isConflictError } from '~/app/api/dataRegistry';
import { GuardedButton } from '~/app/components/AccessAction';
import {
  registryAccessBlockReason,
  registryPermissionDeniedMessage,
  registryPermissionTooltip,
  type RegistryAccess,
} from '~/app/utilities/access';
import { useAssets } from '~/app/hooks/useAssets';
import { useCollections, type CollectionInfo } from '~/app/hooks/useCollections';
import { collectionDetailUrl } from '~/app/utilities/routes';
import {
  DEFAULT_COLLECTION_DELETE_MESSAGE,
  DEFAULT_COLLECTION_NAME,
  NON_EMPTY_COLLECTION_DELETE_MESSAGE,
} from '~/app/utilities/collectionConstants';
import DeleteCollectionModal from './DeleteCollectionModal';
import './ManageCollectionsModal.scss';

const COLLECTION_SEARCH_PLACEHOLDER = 'Filter by name or description';
const COLLECTION_NAME_REGEX = /^[a-z0-9][a-z0-9-]*[a-z0-9]$|^[a-z0-9]$/;
type ManageCollectionsModalProps = {
  isOpen: boolean;
  onClose: () => void;
  project: string;
  access: RegistryAccess;
  onRefresh: () => void | Promise<void>;
};

const ManageCollectionsModal: React.FC<ManageCollectionsModalProps> = ({
  isOpen,
  onClose,
  project,
  access,
  onRefresh,
}) => {
  const createReason = registryAccessBlockReason(
    access,
    access.create,
    registryPermissionTooltip('create', 'a collection'),
  );
  const deleteReason = registryAccessBlockReason(
    access,
    access.delete,
    registryPermissionTooltip('delete', 'this collection'),
  );
  const { userSettings } = useSettings();
  const userId = typeof userSettings?.userId === 'string' ? userSettings.userId : '';
  const isUserIdentityUnavailable = !userId.trim();
  const [assets, , assetsError, assetsRefresh, collectionNames] = useAssets(project);
  const [collections, , collectionsError, collectionsRefresh] = useCollections(
    project,
    assets,
    collectionNames,
  );

  const handleRefresh = React.useCallback(async () => {
    await Promise.all([assetsRefresh(), collectionsRefresh(), onRefresh()]);
  }, [assetsRefresh, collectionsRefresh, onRefresh]);
  const [filterText, setFilterText] = React.useState('');
  const [isCreating, setIsCreating] = React.useState(false);
  const [newCollectionName, setNewCollectionName] = React.useState('');
  const [newCollectionDescription, setNewCollectionDescription] = React.useState('');
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [actionError, setActionError] = React.useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = React.useState<CollectionInfo | null>(null);

  const nameValidationError = React.useMemo(() => {
    const trimmed = newCollectionName.trim();
    if (!trimmed) {
      return '';
    }
    if (trimmed.length > 63) {
      return 'Name must be 63 characters or fewer.';
    }
    if (!COLLECTION_NAME_REGEX.test(trimmed)) {
      return 'Name must contain only lowercase letters, numbers, and hyphens.';
    }
    return '';
  }, [newCollectionName]);

  const resetCreateForm = () => {
    setIsCreating(false);
    setNewCollectionName('');
    setNewCollectionDescription('');
    setActionError(null);
  };

  const handleClose = () => {
    setFilterText('');
    resetCreateForm();
    onClose();
  };

  const handleEscapePress = () => {
    if (isCreating) {
      if (!isSubmitting) {
        resetCreateForm();
      }
      return;
    }
    handleClose();
  };

  const handleCreateCollection = async () => {
    const trimmedName = newCollectionName.trim();
    if (!trimmedName || !userId.trim() || nameValidationError || createReason) {
      return;
    }
    setIsSubmitting(true);
    setActionError(null);
    try {
      await createCollection(project, {
        namespace: [trimmedName],
        properties: {
          ...(newCollectionDescription.trim()
            ? { description: newCollectionDescription.trim() }
            : {}),
          owner: userId,
          // eslint-disable-next-line camelcase
          created_at: new Date().toISOString(),
          // eslint-disable-next-line camelcase
          created_by: userId,
        },
      });
    } catch (err) {
      if (isConflictError(err)) {
        setActionError(`Collection "${trimmedName}" already exists.`);
      } else if (is403Error(err)) {
        setActionError(registryPermissionDeniedMessage('create', 'a collection'));
        access.refresh();
      } else {
        setActionError(err instanceof Error ? err.message : 'Failed to create collection');
      }
      setIsSubmitting(false);
      return;
    }

    resetCreateForm();
    try {
      await handleRefresh();
    } catch (err) {
      setActionError(
        err instanceof Error
          ? `Collection created, but the collection list could not be refreshed: ${err.message}`
          : 'Collection created, but the collection list could not be refreshed.',
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const filteredCollections = React.useMemo(
    () =>
      filterText
        ? collections.filter((c) => {
            const lower = filterText.toLowerCase();
            return (
              c.name.toLowerCase().includes(lower) || c.description.toLowerCase().includes(lower)
            );
          })
        : collections,
    [collections, filterText],
  );

  return (
    <>
      <Modal
        isOpen={isOpen && deleteTarget === null}
        onClose={handleClose}
        onEscapePress={handleEscapePress}
        variant="large"
        data-testid="manage-collections-modal"
      >
        <ModalHeader
          title="Manage collections"
          description="View and manage this project's collections. Collections are groups that you can use to organize your data assets."
        />
        <ModalBody>
          <Stack hasGutter>
            {assetsError || collectionsError ? (
              <StackItem>
                <Alert variant="danger" isInline title="Error loading data">
                  {(assetsError || collectionsError)?.message || 'Failed to load collections data.'}
                </Alert>
              </StackItem>
            ) : null}
            {actionError ? (
              <StackItem>
                <Alert
                  variant="danger"
                  isInline
                  title={actionError}
                  data-testid="manage-collections-action-error"
                />
              </StackItem>
            ) : null}
            <StackItem>
              <Alert
                variant="info"
                isInline
                title="Remove all associated assets to delete a collection."
              />
            </StackItem>
            <StackItem>
              <Toolbar>
                <ToolbarContent>
                  <ToolbarItem>
                    <Tooltip content={COLLECTION_SEARCH_PLACEHOLDER} position="bottom">
                      <SearchInput
                        placeholder={COLLECTION_SEARCH_PLACEHOLDER}
                        value={filterText}
                        onChange={(_event, value) => setFilterText(value)}
                        onClear={() => setFilterText('')}
                        data-testid="collection-filter"
                        className="odh-data-registry-manage-collections__search"
                      />
                    </Tooltip>
                  </ToolbarItem>
                  <ToolbarItem>
                    <GuardedButton
                      variant="primary"
                      onClick={() => {
                        if (createReason) {
                          return;
                        }
                        setIsCreating(true);
                        setActionError(null);
                      }}
                      reason={createReason}
                      isDisabled={isCreating}
                      data-testid="create-collection-button"
                    >
                      Create collection
                    </GuardedButton>
                  </ToolbarItem>
                </ToolbarContent>
              </Toolbar>
            </StackItem>
            {isCreating && isUserIdentityUnavailable ? (
              <StackItem>
                <Alert
                  variant="warning"
                  isInline
                  title="Unable to determine the current user"
                  data-testid="collection-identity-unavailable"
                >
                  Refresh the page and try again before creating a collection.
                </Alert>
              </StackItem>
            ) : null}
          </Stack>
          <Table aria-label="Collections" data-testid="collections-table">
            <Thead>
              <Tr>
                <Th>Name</Th>
                <Th>Description</Th>
                <Th>Data assets</Th>
                <Th screenReaderText="Actions" />
              </Tr>
            </Thead>
            <Tbody>
              {isCreating ? (
                <Tr data-testid="create-collection-row">
                  <Td dataLabel="Name">
                    <TextInput
                      value={newCollectionName}
                      onChange={(_event, value) => setNewCollectionName(value)}
                      placeholder="Name"
                      aria-label="New collection name"
                      validated={nameValidationError ? 'error' : 'default'}
                      isDisabled={isSubmitting}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !createReason) {
                          void handleCreateCollection();
                        }
                      }}
                      data-testid="new-collection-name-input"
                      autoFocus
                    />
                    {nameValidationError ? (
                      <FormHelperText>
                        <HelperText>
                          <HelperTextItem variant="error">{nameValidationError}</HelperTextItem>
                        </HelperText>
                      </FormHelperText>
                    ) : null}
                  </Td>
                  <Td dataLabel="Description">
                    <TextInput
                      value={newCollectionDescription}
                      onChange={(_event, value) => setNewCollectionDescription(value)}
                      placeholder="Description"
                      aria-label="New collection description"
                      isDisabled={isSubmitting}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !createReason) {
                          void handleCreateCollection();
                        }
                      }}
                      data-testid="new-collection-description-input"
                    />
                  </Td>
                  <Td dataLabel="Assets">–</Td>
                  <Td isActionCell modifier="nowrap">
                    <GuardedButton
                      variant="plain"
                      aria-label="Confirm create collection"
                      onClick={() => {
                        void handleCreateCollection();
                      }}
                      reason={createReason}
                      isDisabled={
                        isSubmitting ||
                        !newCollectionName.trim() ||
                        !userId.trim() ||
                        !!nameValidationError
                      }
                      data-testid="confirm-create-collection"
                    >
                      <CheckIcon />
                    </GuardedButton>
                    <Button
                      variant="plain"
                      aria-label="Cancel create collection"
                      onClick={resetCreateForm}
                      isDisabled={isSubmitting}
                      data-testid="cancel-create-collection"
                    >
                      <TimesIcon />
                    </Button>
                  </Td>
                </Tr>
              ) : null}
              {filteredCollections.map((collection) => (
                <Tr key={collection.name} data-testid="collection-row">
                  <Td dataLabel="Name">
                    <Link
                      to={collectionDetailUrl(project, collection.name)}
                      onClick={() => {
                        setFilterText('');
                        onClose();
                      }}
                    >
                      {collection.name}
                    </Link>
                  </Td>
                  <Td dataLabel="Description">{collection.description}</Td>
                  <Td dataLabel="Assets">
                    {collection.assetNames.length > 0 ? collection.assetNames.join(', ') : '–'}
                  </Td>
                  <Td isActionCell>
                    <GuardedButton
                      variant="plain"
                      aria-label={`Delete ${collection.name}`}
                      reason={
                        deleteReason ??
                        (collection.name === DEFAULT_COLLECTION_NAME
                          ? DEFAULT_COLLECTION_DELETE_MESSAGE
                          : collection.assetNames.length > 0
                            ? NON_EMPTY_COLLECTION_DELETE_MESSAGE
                            : undefined)
                      }
                      onClick={() => {
                        if (
                          deleteReason ||
                          collection.name === DEFAULT_COLLECTION_NAME ||
                          collection.assetNames.length > 0
                        ) {
                          return;
                        }
                        setDeleteTarget(collection);
                      }}
                      data-testid={`collection-delete-${collection.name}`}
                    >
                      <TrashIcon />
                    </GuardedButton>
                  </Td>
                </Tr>
              ))}
            </Tbody>
          </Table>
        </ModalBody>
        <ModalFooter>
          <Button
            variant="secondary"
            onClick={handleClose}
            data-testid="manage-collections-close-button"
          >
            Close
          </Button>
        </ModalFooter>
      </Modal>

      <DeleteCollectionModal
        isOpen={isOpen && deleteTarget !== null}
        onClose={() => setDeleteTarget(null)}
        project={project}
        collection={deleteTarget}
        access={access}
        onDeleted={handleRefresh}
      />
    </>
  );
};

export default ManageCollectionsModal;
