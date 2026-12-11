import React from 'react';
import DashboardModalFooter from '@odh-dashboard/ui-core/components/DashboardModalFooter';
import {
  Alert,
  Form,
  FormGroup,
  FormSelect,
  FormSelectOption,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  Stack,
  StackItem,
  TextInput,
} from '@patternfly/react-core';
import { isConflictError, isMissingRouteError, moveAsset } from '~/app/api/dataRegistry';

type MoveAssetModalProps = {
  isOpen: boolean;
  project: string;
  assetDisplayName: string;
  assetResourceName: string;
  sourceCollection: string;
  collections: string[];
  onClose: () => void;
  onMoved: (destinationCollection: string) => void;
};

const MoveAssetModal: React.FC<MoveAssetModalProps> = ({
  isOpen,
  project,
  assetDisplayName,
  assetResourceName,
  sourceCollection,
  collections,
  onClose,
  onMoved,
}) => {
  const [destination, setDestination] = React.useState('');
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [error, setError] = React.useState('');

  const destinations = React.useMemo(
    () => collections.filter((name) => name && name !== sourceCollection),
    [collections, sourceCollection],
  );

  React.useEffect(() => {
    if (isOpen) {
      setDestination('');
      setError('');
      setIsSubmitting(false);
    }
  }, [isOpen, assetDisplayName, assetResourceName, sourceCollection]);

  const handleClose = () => {
    if (!isSubmitting) {
      onClose();
    }
  };

  const handleMove = async () => {
    if (!destination) {
      return;
    }
    setIsSubmitting(true);
    setError('');
    try {
      await moveAsset(project, sourceCollection, assetResourceName, destination);
      onMoved(destination);
    } catch (err) {
      if (isConflictError(err)) {
        setError(
          `An asset with the resource name "${assetResourceName}" already exists in "${destination}". The asset was not moved.`,
        );
      } else if (isMissingRouteError(err)) {
        setError('This registry does not support moving assets yet. Nothing was changed.');
      } else {
        setError(err instanceof Error ? err.message : 'Failed to move asset');
      }
      setIsSubmitting(false);
    }
  };

  return (
    <Modal isOpen={isOpen} onClose={handleClose} variant="small" data-testid="move-asset-modal">
      <ModalHeader
        title={`Move ${assetDisplayName}`}
        description={`Moving this asset removes it from ${sourceCollection} and adds it to the destination collection. Its properties, connection, schema, and history are preserved.`}
      />
      <ModalBody>
        <Stack hasGutter>
          {error ? (
            <StackItem>
              <Alert variant="danger" isInline title="Move failed">
                {error}
              </Alert>
            </StackItem>
          ) : null}
          {destinations.length === 0 ? (
            <StackItem>
              <Alert variant="warning" isInline title="No other collection">
                Create another collection before moving this asset.
              </Alert>
            </StackItem>
          ) : (
            <StackItem>
              <Form>
                <FormGroup label="Current collection">
                  <TextInput
                    value={sourceCollection}
                    aria-label="Current collection"
                    readOnly
                    data-testid="move-asset-current-collection"
                  />
                </FormGroup>
                <FormGroup label="Destination collection" isRequired>
                  <FormSelect
                    value={destination}
                    onChange={(_event, value) => setDestination(value)}
                    aria-label="Destination collection"
                    isDisabled={isSubmitting}
                    data-testid="move-asset-destination"
                  >
                    <FormSelectOption label="Select a collection" value="" isDisabled />
                    {destinations.map((name) => (
                      <FormSelectOption key={name} value={name} label={name} />
                    ))}
                  </FormSelect>
                </FormGroup>
              </Form>
            </StackItem>
          )}
        </Stack>
      </ModalBody>
      <ModalFooter>
        <DashboardModalFooter
          submitLabel="Move"
          onSubmit={handleMove}
          onCancel={handleClose}
          isSubmitDisabled={!destination || isSubmitting || destinations.length === 0}
          isSubmitLoading={isSubmitting}
          submitButtonTestId="confirm-move-button"
        />
      </ModalFooter>
    </Modal>
  );
};

export default MoveAssetModal;
