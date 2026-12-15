import React from 'react';
import {
  Modal,
  ModalHeader,
  ModalBody,
  ModalFooter,
  Button,
  Alert,
  EmptyState,
  EmptyStateActions,
  EmptyStateBody,
  EmptyStateFooter,
  EmptyStateVariant,
  SearchInput,
  Toolbar,
  ToolbarContent,
  ToolbarItem,
  TextInput,
  Label,
  Flex,
  FlexItem,
} from '@patternfly/react-core';
import {
  CheckIcon,
  PlusCircleIcon,
  SearchIcon,
  TimesIcon,
  TrashIcon,
} from '@patternfly/react-icons';
import { Table, Thead, Tr, Th, Tbody, Td } from '@patternfly/react-table';
import { createLabel, deleteLabel, is403Error, isConflictError } from '~/app/api/dataRegistry';
import { RegistryAsset } from '~/app/hooks/useAssets';
import { GuardedButton } from '~/app/components/AccessAction';
import {
  registryAccessBlockReason,
  registryPermissionDeniedMessage,
  registryPermissionTooltip,
  type RegistryAccess,
} from '~/app/utilities/access';

type ManageLabelsModalProps = {
  isOpen: boolean;
  onClose: () => void;
  project: string;
  labels: string[];
  assets: RegistryAsset[];
  access: RegistryAccess;
  onRefresh: () => void;
};

type LabelWithAssets = {
  name: string;
  assetNames: string[];
};

const ManageLabelsModal: React.FC<ManageLabelsModalProps> = ({
  isOpen,
  onClose,
  project,
  labels,
  assets,
  access,
  onRefresh,
}) => {
  const createReason = registryAccessBlockReason(
    access,
    access.create,
    registryPermissionTooltip('create', 'a label'),
  );
  const deleteReason = registryAccessBlockReason(
    access,
    access.delete,
    registryPermissionTooltip('delete', 'this label'),
  );
  const [filterText, setFilterText] = React.useState('');
  const [isCreating, setIsCreating] = React.useState(false);
  const [newLabelName, setNewLabelName] = React.useState('');
  const [actionError, setActionError] = React.useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [deletingLabel, setDeletingLabel] = React.useState<string | null>(null);

  const labelsWithAssets = React.useMemo<LabelWithAssets[]>(
    () =>
      labels.map((label) => ({
        name: label,
        assetNames: assets.filter((a) => a.labels.includes(label)).map((a) => a.name),
      })),
    [labels, assets],
  );

  const filteredLabels = React.useMemo(
    () =>
      filterText
        ? labelsWithAssets.filter((l) => l.name.toLowerCase().includes(filterText.toLowerCase()))
        : labelsWithAssets,
    [labelsWithAssets, filterText],
  );

  const hasLabels = labels.length > 0;
  const showCreationEmptyState = !hasLabels && !isCreating;

  const handleStartCreate = () => {
    if (createReason) {
      return;
    }
    if (!hasLabels) {
      setFilterText('');
    }
    setIsCreating(true);
    setActionError(null);
  };

  const handleCreateLabel = async () => {
    const trimmed = newLabelName.trim();
    if (!trimmed || createReason) {
      return;
    }
    setIsSubmitting(true);
    setActionError(null);
    try {
      await createLabel(project, { name: trimmed });
      setNewLabelName('');
      setIsCreating(false);
      onRefresh();
    } catch (err) {
      if (isConflictError(err)) {
        setActionError(`Label "${trimmed}" already exists.`);
      } else if (is403Error(err)) {
        setActionError(registryPermissionDeniedMessage('create', 'a label'));
        access.refresh();
      } else {
        setActionError(err instanceof Error ? err.message : 'Failed to create label');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDeleteLabel = async (label: string) => {
    if (deleteReason) {
      return;
    }
    setActionError(null);
    setDeletingLabel(label);
    try {
      await deleteLabel(project, label);
      onRefresh();
    } catch (err) {
      if (is403Error(err)) {
        setActionError(registryPermissionDeniedMessage('delete', 'this label'));
        access.refresh();
      } else {
        setActionError(err instanceof Error ? err.message : 'Failed to delete label');
      }
    } finally {
      setDeletingLabel(null);
    }
  };

  const handleClose = () => {
    setFilterText('');
    setIsCreating(false);
    setNewLabelName('');
    setActionError(null);
    onClose();
  };

  return (
    <Modal isOpen={isOpen} onClose={handleClose} variant="large" data-testid="manage-labels-modal">
      <ModalHeader
        title="Manage labels"
        description="View and manage this project’s labels. Optionally use labels to organize and filter your data assets."
      />
      <ModalBody>
        {actionError ? (
          <Alert
            variant="danger"
            isInline
            isPlain
            title={actionError}
            data-testid="manage-labels-error"
          />
        ) : null}
        {showCreationEmptyState ? (
          <EmptyState
            headingLevel="h2"
            icon={PlusCircleIcon}
            titleText="No labels yet"
            variant={EmptyStateVariant.lg}
            data-testid="labels-empty-state"
          >
            <EmptyStateBody>Create a label to organize and filter your data assets.</EmptyStateBody>
            <EmptyStateFooter>
              <EmptyStateActions>
                <GuardedButton
                  variant="primary"
                  onClick={handleStartCreate}
                  reason={createReason}
                  data-testid="create-label-button"
                >
                  Create label
                </GuardedButton>
              </EmptyStateActions>
            </EmptyStateFooter>
          </EmptyState>
        ) : (
          <>
            {hasLabels ? (
              <Toolbar>
                <ToolbarContent>
                  <ToolbarItem>
                    <SearchInput
                      placeholder="Filter by label name"
                      value={filterText}
                      onChange={(_event, value) => setFilterText(value)}
                      onClear={() => setFilterText('')}
                      data-testid="label-filter"
                    />
                  </ToolbarItem>
                  <ToolbarItem>
                    <GuardedButton
                      variant="primary"
                      onClick={handleStartCreate}
                      reason={createReason}
                      isDisabled={isCreating}
                      data-testid="create-label-button"
                    >
                      Create label
                    </GuardedButton>
                  </ToolbarItem>
                </ToolbarContent>
              </Toolbar>
            ) : null}
            <Table aria-label="Labels" data-testid="labels-table">
              <Thead>
                <Tr>
                  <Th>Label</Th>
                  <Th>Data assets</Th>
                  <Th screenReaderText="Actions" />
                </Tr>
              </Thead>
              <Tbody>
                {isCreating ? (
                  <Tr data-testid="create-label-row">
                    <Td dataLabel="Label" colSpan={3}>
                      <Flex
                        alignItems={{ default: 'alignItemsCenter' }}
                        flexWrap={{ default: 'nowrap' }}
                      >
                        <FlexItem style={{ maxWidth: 'var(--pf-t--global--spacer--6xl)' }}>
                          <TextInput
                            value={newLabelName}
                            onChange={(_event, value) => setNewLabelName(value)}
                            placeholder="New label"
                            aria-label="New label name"
                            isDisabled={isSubmitting}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                if (!createReason) {
                                  void handleCreateLabel();
                                }
                              } else if (e.key === 'Escape') {
                                setIsCreating(false);
                                setNewLabelName('');
                                setActionError(null);
                              }
                            }}
                            data-testid="new-label-input"
                            autoFocus
                          />
                        </FlexItem>
                        <FlexItem grow={{ default: 'grow' }} />
                        <FlexItem>
                          <GuardedButton
                            variant="plain"
                            aria-label="Confirm create label"
                            onClick={() => {
                              void handleCreateLabel();
                            }}
                            reason={createReason}
                            isDisabled={isSubmitting || !newLabelName.trim()}
                            data-testid="confirm-create-label"
                          >
                            <CheckIcon />
                          </GuardedButton>
                        </FlexItem>
                        <FlexItem>
                          <Button
                            variant="plain"
                            aria-label="Cancel create label"
                            onClick={() => {
                              setIsCreating(false);
                              setNewLabelName('');
                              setActionError(null);
                            }}
                            isDisabled={isSubmitting}
                            data-testid="cancel-create-label"
                          >
                            <TimesIcon />
                          </Button>
                        </FlexItem>
                      </Flex>
                    </Td>
                  </Tr>
                ) : null}
                {!isCreating && filteredLabels.length === 0 ? (
                  <Tr data-testid="labels-no-results-row">
                    <Td colSpan={3}>
                      <EmptyState
                        headingLevel="h3"
                        icon={SearchIcon}
                        titleText="No results found"
                        variant={EmptyStateVariant.sm}
                        data-testid="labels-no-results-state"
                      >
                        <EmptyStateBody>Adjust your filters and try again.</EmptyStateBody>
                        <EmptyStateFooter>
                          <EmptyStateActions>
                            <Button
                              variant="link"
                              onClick={() => setFilterText('')}
                              data-testid="clear-label-filters"
                            >
                              Clear all filters
                            </Button>
                          </EmptyStateActions>
                        </EmptyStateFooter>
                      </EmptyState>
                    </Td>
                  </Tr>
                ) : null}
                {filteredLabels.map((labelInfo) => (
                  <Tr key={labelInfo.name} data-testid={`label-row-${labelInfo.name}`}>
                    <Td dataLabel="Label">
                      <Label isCompact variant="outline">
                        {labelInfo.name}
                      </Label>
                    </Td>
                    <Td dataLabel="Data assets">
                      {labelInfo.assetNames.length > 0 ? labelInfo.assetNames.join(', ') : '–'}
                    </Td>
                    <Td isActionCell>
                      <GuardedButton
                        variant="plain"
                        aria-label={`Delete label ${labelInfo.name}`}
                        onClick={() => {
                          void handleDeleteLabel(labelInfo.name);
                        }}
                        reason={deleteReason}
                        isDisabled={deletingLabel !== null}
                        data-testid={`delete-label-${labelInfo.name}`}
                      >
                        <TrashIcon />
                      </GuardedButton>
                    </Td>
                  </Tr>
                ))}
              </Tbody>
            </Table>
          </>
        )}
      </ModalBody>
      <ModalFooter>
        <Button variant="secondary" onClick={handleClose} data-testid="manage-labels-close-button">
          Close
        </Button>
      </ModalFooter>
    </Modal>
  );
};

export default ManageLabelsModal;
