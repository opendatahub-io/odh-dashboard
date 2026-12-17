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
import { CheckIcon, PencilAltIcon, TimesIcon, TrashIcon } from '@patternfly/react-icons';
import { Table, Thead, Tr, Th, Tbody, Td } from '@patternfly/react-table';
import { Link } from 'react-router-dom';
import { useSettings } from 'mod-arch-core';
import {
  createCollection,
  is403Error,
  isConflictError,
  isMissingRouteError,
  renameCollection,
  updateCollectionProperties,
} from '~/app/api/dataRegistry';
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
  COLLECTION_DELETE_WITH_ASSETS_MESSAGE,
  COLLECTION_EDIT_TOOLTIP,
  COLLECTION_RENAME_DESCRIPTION,
  DEFAULT_COLLECTION_DELETE_MESSAGE,
  DEFAULT_COLLECTION_NAME,
  DEFAULT_COLLECTION_RENAME_MESSAGE,
} from '~/app/utilities/collectionConstants';
import { collectionNameError, collectionRenameError } from '~/app/utilities/collectionUtils';
import DeleteCollectionModal from './DeleteCollectionModal';
import './ManageCollectionsModal.scss';

const COLLECTION_SEARCH_PLACEHOLDER = 'Filter by name or description';
type ManageCollectionsModalProps = {
  isOpen: boolean;
  onClose: () => void;
  project: string;
  access: RegistryAccess;
  onRefresh: () => void | Promise<void>;
  onCollectionRenamed?: (previousName: string, nextName: string) => void;
};

const ManageCollectionsModal: React.FC<ManageCollectionsModalProps> = ({
  isOpen,
  onClose,
  project,
  access,
  onRefresh,
  onCollectionRenamed,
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
  // Do not keep a project-scoped asset snapshot while the modal is hidden. Re-enabling the hooks
  // on every open fetches the current assets before collection counts and contents are derived.
  const activeProject = isOpen ? project : '';
  const [assets, , assetsError, assetsRefresh, collectionNames] = useAssets(activeProject);
  const [collections, , collectionsError, collectionsRefresh] = useCollections(
    activeProject,
    assets,
    collectionNames,
  );

  const refreshAssetsAfterMutation = React.useCallback(async () => {
    // Collection membership changes also change the inputs to useCollections. Let that hook fetch
    // details after the fresh asset list arrives instead of requesting details for stale names.
    await Promise.all([assetsRefresh(), onRefresh()]);
  }, [assetsRefresh, onRefresh]);
  const refreshCollectionDetails = React.useCallback(async () => {
    await Promise.all([collectionsRefresh(), onRefresh()]);
  }, [collectionsRefresh, onRefresh]);
  const [filterText, setFilterText] = React.useState('');
  const [isCreating, setIsCreating] = React.useState(false);
  const [newCollectionName, setNewCollectionName] = React.useState('');
  const [newCollectionDescription, setNewCollectionDescription] = React.useState('');
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [actionError, setActionError] = React.useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = React.useState<CollectionInfo | null>(null);
  const [editTarget, setEditTarget] = React.useState<CollectionInfo | null>(null);
  const [editOriginalName, setEditOriginalName] = React.useState('');
  const [editName, setEditName] = React.useState('');
  const [editDescription, setEditDescription] = React.useState('');
  const renameNotifiedFor = React.useRef<string | null>(null);

  const nameValidationError = React.useMemo(
    () => collectionNameError(newCollectionName),
    [newCollectionName],
  );
  const editNameValidationError = React.useMemo(() => {
    if (!editTarget) {
      return '';
    }
    if (editName.trim() === editTarget.name) {
      return collectionNameError(editName);
    }
    return collectionRenameError(editName, editTarget.name);
  }, [editName, editTarget]);

  const resetCreateForm = () => {
    setIsCreating(false);
    setNewCollectionName('');
    setNewCollectionDescription('');
    setActionError(null);
  };

  const resetEditForm = () => {
    setEditTarget(null);
    setEditOriginalName('');
    setEditName('');
    setEditDescription('');
    renameNotifiedFor.current = null;
  };

  const handleClose = () => {
    setFilterText('');
    resetCreateForm();
    resetEditForm();
    onClose();
  };

  const handleEscapePress = () => {
    if (isCreating) {
      if (!isSubmitting) {
        resetCreateForm();
      }
      return;
    }
    if (editTarget) {
      if (!isSubmitting) {
        resetEditForm();
      }
      return;
    }
    handleClose();
  };

  const startInlineEdit = (collection: CollectionInfo) => {
    resetCreateForm();
    setActionError(null);
    renameNotifiedFor.current = null;
    setEditTarget(collection);
    setEditOriginalName(collection.name);
    setEditName(collection.name);
    setEditDescription(collection.description);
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
      await refreshAssetsAfterMutation();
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

  const handleSaveEdit = async () => {
    if (!editTarget) {
      return;
    }
    const trimmedName = editName.trim();
    const trimmedDescription = editDescription.trim();
    const nameChanged = trimmedName !== editTarget.name;
    const descriptionChanged = trimmedDescription !== editTarget.description;
    if (!trimmedName || (!nameChanged && !descriptionChanged) || editNameValidationError) {
      return;
    }

    setIsSubmitting(true);
    setActionError(null);
    let currentName = editTarget.name;
    let renamedThisAttempt = false;

    if (nameChanged) {
      try {
        await renameCollection(project, editTarget.name, trimmedName);
        currentName = trimmedName;
        renamedThisAttempt = true;
        if (renameNotifiedFor.current !== trimmedName) {
          onCollectionRenamed?.(editTarget.name, trimmedName);
          renameNotifiedFor.current = trimmedName;
        }
        setEditTarget({ ...editTarget, name: trimmedName });
      } catch (err) {
        if (isConflictError(err)) {
          setActionError(`Collection "${trimmedName}" already exists. The name was not changed.`);
        } else if (isMissingRouteError(err)) {
          setActionError('This registry does not support this change yet. Nothing was changed.');
        } else {
          setActionError(err instanceof Error ? err.message : 'Failed to rename collection');
        }
        setIsSubmitting(false);
        return;
      }
    }

    if (descriptionChanged) {
      try {
        if (trimmedDescription) {
          await updateCollectionProperties(project, currentName, {
            updates: { description: trimmedDescription },
          });
        } else {
          await updateCollectionProperties(project, currentName, {
            removals: ['description'],
          });
        }
      } catch (err) {
        const renamed = renamedThisAttempt || Boolean(renameNotifiedFor.current);
        if (isMissingRouteError(err)) {
          setActionError(
            renamed
              ? `Collection renamed to ${currentName}, but its description was not saved.`
              : 'This registry does not support this change yet. Nothing was changed.',
          );
        } else {
          setActionError(
            renamed
              ? `Collection renamed to ${currentName}, but its description was not saved.`
              : err instanceof Error
                ? err.message
                : 'Failed to update collection',
          );
        }
        setIsSubmitting(false);
        return;
      }
    }

    resetEditForm();
    try {
      await (nameChanged ? refreshAssetsAfterMutation() : refreshCollectionDetails());
    } catch (err) {
      setActionError(
        err instanceof Error
          ? `Collection updated, but the collection list could not be refreshed: ${err.message}`
          : 'Collection updated, but the collection list could not be refreshed.',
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
                        resetEditForm();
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
              {filteredCollections.map((collection) => {
                const isEditing = editOriginalName === collection.name;
                const nameChanged = editName.trim() !== editTarget?.name;
                const descriptionChanged = editDescription.trim() !== editTarget?.description;
                return (
                  <Tr
                    key={collection.name}
                    data-testid="collection-row"
                    className={
                      isEditing ? 'odh-data-registry-manage-collections__edit-row' : undefined
                    }
                  >
                    <Td dataLabel="Name">
                      {isEditing ? (
                        <>
                          <TextInput
                            value={editName}
                            onChange={(_event, value) => setEditName(value)}
                            aria-label={`Edit ${collection.name} name`}
                            validated={editNameValidationError ? 'error' : 'default'}
                            isDisabled={isSubmitting}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                handleSaveEdit();
                              }
                            }}
                            data-testid={`edit-collection-name-${collection.name}`}
                            autoFocus
                          />
                          <FormHelperText>
                            <HelperText>
                              {editNameValidationError ? (
                                <HelperTextItem variant="error">
                                  {editNameValidationError}
                                </HelperTextItem>
                              ) : (
                                <HelperTextItem>{COLLECTION_RENAME_DESCRIPTION}</HelperTextItem>
                              )}
                            </HelperText>
                          </FormHelperText>
                        </>
                      ) : (
                        <Link
                          to={collectionDetailUrl(project, collection.name)}
                          onClick={() => {
                            setFilterText('');
                            onClose();
                          }}
                        >
                          {collection.name}
                        </Link>
                      )}
                    </Td>
                    <Td dataLabel="Description">
                      {isEditing ? (
                        <TextInput
                          value={editDescription}
                          onChange={(_event, value) => setEditDescription(value)}
                          placeholder="Add description"
                          aria-label={`Edit ${collection.name} description`}
                          isDisabled={isSubmitting}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              handleSaveEdit();
                            }
                          }}
                          data-testid={`edit-collection-description-${collection.name}`}
                        />
                      ) : (
                        collection.description
                      )}
                    </Td>
                    <Td dataLabel="Assets">
                      {collection.assetNames.length > 0 ? collection.assetNames.join(', ') : '–'}
                    </Td>
                    <Td isActionCell modifier="nowrap">
                      {isEditing ? (
                        <>
                          <Button
                            variant="plain"
                            aria-label={`Confirm edit ${collection.name}`}
                            onClick={handleSaveEdit}
                            isDisabled={
                              isSubmitting ||
                              !editName.trim() ||
                              (!nameChanged && !descriptionChanged) ||
                              !!editNameValidationError
                            }
                            data-testid={`confirm-edit-collection-${collection.name}`}
                          >
                            <CheckIcon />
                          </Button>
                          <Button
                            variant="plain"
                            aria-label={`Cancel edit ${collection.name}`}
                            onClick={resetEditForm}
                            isDisabled={isSubmitting}
                            data-testid={`cancel-edit-collection-${collection.name}`}
                          >
                            <TimesIcon />
                          </Button>
                        </>
                      ) : collection.name === DEFAULT_COLLECTION_NAME ? (
                        <Tooltip content={DEFAULT_COLLECTION_RENAME_MESSAGE}>
                          <span>
                            <Button
                              variant="plain"
                              isDisabled
                              aria-label={`Rename ${collection.name}`}
                              data-testid={`collection-rename-${collection.name}`}
                            >
                              <PencilAltIcon />
                            </Button>
                          </span>
                        </Tooltip>
                      ) : (
                        <Tooltip content={COLLECTION_EDIT_TOOLTIP}>
                          <Button
                            variant="plain"
                            aria-label={`Rename ${collection.name}`}
                            onClick={() => startInlineEdit(collection)}
                            data-testid={`collection-rename-${collection.name}`}
                          >
                            <PencilAltIcon />
                          </Button>
                        </Tooltip>
                      )}
                      {collection.name === DEFAULT_COLLECTION_NAME ? (
                        <Tooltip content={DEFAULT_COLLECTION_DELETE_MESSAGE}>
                          <span>
                            <Button
                              variant="plain"
                              isDisabled
                              aria-label={`Delete ${collection.name}`}
                              data-testid={`collection-delete-${collection.name}`}
                            >
                              <TrashIcon />
                            </Button>
                          </span>
                        </Tooltip>
                      ) : deleteReason ? (
                        <GuardedButton
                          variant="plain"
                          aria-label={`Delete ${collection.name}`}
                          reason={deleteReason}
                          onClick={() => undefined}
                          data-testid={`collection-delete-${collection.name}`}
                        >
                          <TrashIcon />
                        </GuardedButton>
                      ) : (
                        <Tooltip
                          content={
                            collection.tableCount + collection.volumeCount > 0
                              ? COLLECTION_DELETE_WITH_ASSETS_MESSAGE
                              : 'Delete this collection'
                          }
                        >
                          <Button
                            variant="plain"
                            aria-label={`Delete ${collection.name}`}
                            onClick={() => setDeleteTarget(collection)}
                            data-testid={`collection-delete-${collection.name}`}
                          >
                            <TrashIcon />
                          </Button>
                        </Tooltip>
                      )}
                    </Td>
                  </Tr>
                );
              })}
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
        onDeleted={refreshAssetsAfterMutation}
      />
    </>
  );
};

export default ManageCollectionsModal;
