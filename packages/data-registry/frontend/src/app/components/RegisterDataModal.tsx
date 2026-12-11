/* eslint-disable camelcase */
import React from 'react';
import DashboardModalFooter from '@odh-dashboard/ui-core/components/DashboardModalFooter';
import {
  Modal,
  ModalHeader,
  ModalBody,
  ModalFooter,
  Form,
  Alert,
  Content,
} from '@patternfly/react-core';
import { useForm, FormProvider } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import type {
  ConnectionWizardAvailability,
  DchConnection,
} from '@odh-dashboard/data-connect-hub/types';
import {
  createVolume,
  createGenericTable,
  createLabel,
  is403Error,
  isConflictError,
} from '~/app/api/dataRegistry';
import {
  CreateVolumeRequest,
  CreateGenericTableRequest,
  ConnectionModel,
  ConnectionRef,
} from '~/app/types';
import { useConnections } from '~/app/hooks/useConnections';
import { confirmConnection, getConnectionKey } from '~/app/utilities/connectionUtils';
import { isStructuredFormat, isUnstructuredFormat } from '~/app/utilities/formatUtils';
import { useDataRegistryTrackEvent } from '~/app/hooks/useDataRegistryTrackEvent';
import { DATA_REGISTRY_EVENT_NAMES, getRegistrationErrorCategory } from '~/app/utilities/tracking';
import {
  registerDataSchema,
  registerDataDefaults,
  RegisterDataFormData,
} from '~/app/schemas/registerData.schema';
import {
  registryAccessBlockReason,
  registryPermissionDeniedMessage,
  registryPermissionTooltip,
  type RegistryAccess,
} from '~/app/utilities/access';
import RegistrySubmitNotice from '~/app/components/RegistrySubmitNotice';
import DataLocationSection from './register-data/DataLocationSection';
import DchConnectionCreator from './register-data/DchConnectionCreator';
import PropertiesSection from './register-data/PropertiesSection';
import SchemaSection from './register-data/SchemaSection';
import {
  RegistrationAssetFormatSection,
  RegistrationIdentitySection,
  RegistrationOrganizationSection,
} from './register-data/RegistrationAssetSections';
import styles from './register-data/RegistrationForm.module.scss';

type RegisterDataModalProps = {
  isOpen: boolean;
  onClose: () => void;
  project: string;
  collections: string[];
  access: RegistryAccess;
  onCreated: () => void;
  onManageCollections: () => void;
  onManageLabels?: () => void;
  hasExistingDchConnectionReferences?: boolean;
  hasExistingRhaiConnectionReferences?: boolean;
};

type SharedCreateAssetRequest = Omit<CreateVolumeRequest, 'format'> & { format: string };

type CreatedDchConnection = {
  namespace: string;
  connection: ConnectionModel;
};

type ConnectionWizardUnavailableReason = Extract<
  ConnectionWizardAvailability,
  { status: 'unavailable' }
>['reason'];

const getValidLabels = (labels: string[]): string[] => [
  ...new Set(labels.map((label) => label.trim()).filter(Boolean)),
];

const includeCreatedConnection = (
  connections: ConnectionModel[],
  createdConnection?: ConnectionModel,
): ConnectionModel[] => {
  if (
    !createdConnection ||
    connections.some(
      (connection) => getConnectionKey(connection) === getConnectionKey(createdConnection),
    )
  ) {
    return connections;
  }
  return [...connections, createdConnection];
};

const buildSharedAssetRequest = (
  data: RegisterDataFormData,
  connectionRef?: ConnectionRef,
): SharedCreateAssetRequest => {
  const request: SharedCreateAssetRequest = {
    name: data.name.trim(),
    display_name: data.displayName.trim(),
    format: data.format,
  };
  if (data.description) {
    request.description = data.description;
  }
  if (data.path && data.path !== '/') {
    request.storage_location = data.path;
  }
  if (connectionRef) {
    request.connection_ref = connectionRef;
  }
  const labels = getValidLabels(data.labels);
  if (labels.length > 0) {
    request.labels = labels;
  }
  const properties: Record<string, string> = {};
  if (data.purpose) {
    request.purpose = data.purpose;
  }
  if (data.license) {
    request.license = data.license;
  }
  if (data.maturity) {
    request.maturity = data.maturity;
  }
  if (data.domain) {
    request.domain = data.domain;
  }
  if (data.piiStatus) {
    request.pii = data.piiStatus;
  }
  data.customProperties.forEach((prop) => {
    if (prop.key && prop.value) {
      properties[prop.key] = prop.value;
    }
  });
  if (Object.keys(properties).length > 0) {
    request.properties = properties;
  }
  return request;
};

const buildVolumeRequest = (
  data: RegisterDataFormData,
  connectionRef?: ConnectionRef,
): CreateVolumeRequest => {
  const format = isUnstructuredFormat(data.format) ? data.format : 'other';
  return { ...buildSharedAssetRequest(data, connectionRef), format };
};

const buildTableRequest = (
  data: RegisterDataFormData,
  connectionRef?: ConnectionRef,
): CreateGenericTableRequest => {
  const request: CreateGenericTableRequest = {
    ...buildSharedAssetRequest(data, connectionRef),
    format: isStructuredFormat(data.format) ? data.format : 'other',
  };

  const filteredFields = data.schemaFields
    .filter((col) => col.name && col.type)
    .map((col) => ({
      name: col.name,
      type: col.type,
      ...(col.description ? { description: col.description } : {}),
      nullable: col.nullable,
    }));
  if (filteredFields.length > 0) {
    request.schema_fields = filteredFields;
  }
  return request;
};

const RegisterDataModal: React.FC<RegisterDataModalProps> = ({
  isOpen,
  onClose,
  project,
  collections,
  access,
  onCreated,
  onManageCollections,
  onManageLabels,
  hasExistingDchConnectionReferences = false,
  hasExistingRhaiConnectionReferences = false,
}) => {
  const [
    connections,
    connectionsLoaded,
    connectionsError,
    refreshConnections,
    connectionWarnings,
    fetchedConnectionDisplayData,
  ] = useConnections(project, isOpen);
  const [isDchConnectionWizardOpen, setIsDchConnectionWizardOpen] = React.useState(false);
  const [isDchConnectionWizardUnavailable, setIsDchConnectionWizardUnavailable] =
    React.useState(false);
  const [dchConnectionWizardUnavailableReason, setDchConnectionWizardUnavailableReason] =
    React.useState<ConnectionWizardUnavailableReason>();
  const dchConnectionWizardSequenceRef = React.useRef(0);
  const activeDchConnectionWizardRef = React.useRef<number>();
  const [dchConnectionWizardInstance, setDchConnectionWizardInstance] = React.useState(0);
  const isDchFallback = connectionWarnings.some((warning) => warning.code === 'DCH_FALLBACK');
  const [createdDchConnection, setCreatedDchConnection] = React.useState<CreatedDchConnection>();
  const currentCreatedDchConnection =
    createdDchConnection?.namespace === project ? createdDchConnection.connection : undefined;
  const selectableConnections = includeCreatedConnection(connections, currentCreatedDchConnection);
  const connectionDisplayData = includeCreatedConnection(
    fetchedConnectionDisplayData ?? connections,
    currentCreatedDchConnection,
  );
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [error, setError] = React.useState('');
  const [createdLabelNames, setCreatedLabelNames] = React.useState<string[]>([]);
  const [isEditingResourceName, setIsEditingResourceName] = React.useState(false);
  const trackEvent = useDataRegistryTrackEvent();
  const registerReason = registryAccessBlockReason(
    access,
    access.create,
    registryPermissionTooltip('register', 'this data asset'),
  );

  const form = useForm<RegisterDataFormData>({
    resolver: zodResolver(registerDataSchema),
    defaultValues: registerDataDefaults,
    mode: 'onBlur',
  });

  const resetAndClose = React.useCallback(() => {
    form.reset(registerDataDefaults);
    activeDchConnectionWizardRef.current = undefined;
    setIsDchConnectionWizardOpen(false);
    setIsDchConnectionWizardUnavailable(false);
    setDchConnectionWizardUnavailableReason(undefined);
    setCreatedDchConnection(undefined);
    setIsEditingResourceName(false);
    setIsSubmitting(false);
    setError('');
    onClose();
  }, [form, onClose]);

  const handleOpenDchConnectionWizard = React.useCallback(() => {
    const instance = ++dchConnectionWizardSequenceRef.current;
    activeDchConnectionWizardRef.current = instance;
    setDchConnectionWizardInstance(instance);
    setIsDchConnectionWizardUnavailable(false);
    setDchConnectionWizardUnavailableReason(undefined);
    setIsDchConnectionWizardOpen(true);
  }, []);

  const handleCloseDchConnectionWizard = React.useCallback((instance: number) => {
    if (activeDchConnectionWizardRef.current !== instance) {
      return;
    }
    activeDchConnectionWizardRef.current = undefined;
    setIsDchConnectionWizardOpen(false);
  }, []);

  const handleDchConnectionWizardAvailabilityChange = React.useCallback(
    (instance: number, availability: ConnectionWizardAvailability) => {
      if (activeDchConnectionWizardRef.current !== instance) {
        return;
      }
      if (availability.status === 'unavailable') {
        activeDchConnectionWizardRef.current = undefined;
        setIsDchConnectionWizardOpen(false);
        setIsDchConnectionWizardUnavailable(true);
        setDchConnectionWizardUnavailableReason(availability.reason);
      }
    },
    [],
  );

  const handleDchConnectionCreated = React.useCallback(
    (instance: number, connection: DchConnection, namespace: string) => {
      if (activeDchConnectionWizardRef.current !== instance || namespace !== project) {
        return;
      }
      const createdConnection: ConnectionModel = {
        type: 'dch',
        id: connection.metadata.id,
        name: connection.resource.name,
      };
      setCreatedDchConnection({ namespace, connection: createdConnection });
      form.setValue('connection', getConnectionKey(createdConnection), {
        shouldDirty: true,
        shouldValidate: true,
      });
      void refreshConnections().catch(() => undefined);
    },
    [form, project, refreshConnections],
  );

  const handleClose = React.useCallback(() => {
    if (isSubmitting) {
      return;
    }
    trackEvent({
      eventName: DATA_REGISTRY_EVENT_NAMES.registrationCanceled,
      properties: { cancelMethod: 'close_x', project },
    });
    resetAndClose();
  }, [isSubmitting, project, resetAndClose, trackEvent]);

  const handleCancel = React.useCallback(() => {
    if (isSubmitting) {
      return;
    }
    trackEvent({
      eventName: DATA_REGISTRY_EVENT_NAMES.registrationCanceled,
      properties: { cancelMethod: 'cancel_button', project },
    });
    resetAndClose();
  }, [isSubmitting, project, resetAndClose, trackEvent]);

  const handleSubmit = React.useCallback(
    async (data: RegisterDataFormData) => {
      if (registerReason) {
        return;
      }
      setIsSubmitting(true);
      setError('');
      const labels = getValidLabels(data.labels);
      const labelsToCreate = [
        ...new Set(
          createdLabelNames.map((label) => label.trim()).filter((label) => labels.includes(label)),
        ),
      ];
      let failedStep: 'connection' | 'label' | 'asset' = 'connection';
      try {
        const connectionRef = data.connection
          ? await confirmConnection(data.connection, refreshConnections)
          : undefined;
        failedStep = 'label';
        if (labelsToCreate.length > 0) {
          await Promise.all(
            labelsToCreate.map((label) =>
              createLabel(project, { name: label }).catch((err) => {
                if (isConflictError(err)) {
                  return;
                }
                throw err;
              }),
            ),
          );
        }
        failedStep = 'asset';
        if (data.assetType === 'unstructured') {
          await createVolume(project, data.collection, buildVolumeRequest(data, connectionRef));
        } else {
          await createGenericTable(
            project,
            data.collection,
            buildTableRequest(data, connectionRef),
          );
        }
      } catch (err) {
        trackEvent({
          eventName: DATA_REGISTRY_EVENT_NAMES.registered,
          properties: {
            success: false,
            assetType: data.assetType,
            format: data.format,
            hasConnection: Boolean(data.connection),
            hasCollection: Boolean(data.collection),
            labelCount: labels.length,
            project,
            error: getRegistrationErrorCategory(err),
          },
        });
        if (is403Error(err) && failedStep === 'label') {
          setError(registryPermissionDeniedMessage('create', 'a label'));
          access.refresh();
        } else if (is403Error(err) && failedStep === 'asset') {
          setError(registryPermissionDeniedMessage('register', 'this data asset'));
          access.refresh();
        } else {
          setError(err instanceof Error ? err.message : 'Failed to register data asset');
        }
        setIsSubmitting(false);
        return;
      }

      trackEvent({
        eventName: DATA_REGISTRY_EVENT_NAMES.registered,
        properties: {
          success: true,
          assetType: data.assetType,
          format: data.format,
          hasConnection: Boolean(data.connection),
          hasCollection: Boolean(data.collection),
          labelCount: labels.length,
          project,
        },
      });
      try {
        form.reset(registerDataDefaults);
        activeDchConnectionWizardRef.current = undefined;
        setIsDchConnectionWizardOpen(false);
        setIsDchConnectionWizardUnavailable(false);
        setDchConnectionWizardUnavailableReason(undefined);
        setCreatedDchConnection(undefined);
        setIsEditingResourceName(false);
        onCreated();
        onClose();
      } finally {
        setIsSubmitting(false);
      }
    },
    [
      access,
      createdLabelNames,
      project,
      form,
      onCreated,
      onClose,
      refreshConnections,
      registerReason,
      trackEvent,
    ],
  );

  const assetType = form.watch('assetType');

  return (
    <Modal
      isOpen={isOpen}
      onClose={isSubmitting || isDchConnectionWizardOpen ? undefined : handleClose}
      variant="medium"
      data-testid="register-data-modal"
    >
      <ModalHeader title="Create data asset" />
      <ModalBody>
        <Content component="p">
          A data asset is a metadata record that helps users discover and understand external data.
          It stores information like location, format, and schema, but not the data itself.
        </Content>
        {error ? (
          <Alert variant="danger" isInline title="Error registering data asset">
            {error}
          </Alert>
        ) : null}
        <FormProvider {...form}>
          <Form className={styles.registrationForm}>
            <RegistrationIdentitySection
              project={project}
              isEditingResourceName={isEditingResourceName}
              onEditingResourceNameChange={setIsEditingResourceName}
            />
            <DataLocationSection
              project={project}
              connections={selectableConnections}
              connectionDisplayData={connectionDisplayData}
              connectionAction={
                <DchConnectionCreator
                  key={dchConnectionWizardInstance}
                  namespace={project}
                  isOpen={isDchConnectionWizardOpen}
                  isDisabled={isSubmitting}
                  isUnavailable={isDchConnectionWizardUnavailable || isDchFallback}
                  isFallback={isDchFallback}
                  unavailableReason={dchConnectionWizardUnavailableReason}
                  onOpen={handleOpenDchConnectionWizard}
                  onRetry={handleOpenDchConnectionWizard}
                  onClose={() => handleCloseDchConnectionWizard(dchConnectionWizardInstance)}
                  onCreated={(connection, namespace) =>
                    handleDchConnectionCreated(dchConnectionWizardInstance, connection, namespace)
                  }
                  onAvailabilityChange={(availability) =>
                    handleDchConnectionWizardAvailabilityChange(
                      dchConnectionWizardInstance,
                      availability,
                    )
                  }
                />
              }
              connectionsLoaded={connectionsLoaded}
              connectionsError={connectionsError}
              connectionWarnings={connectionWarnings}
              showDchFallbackWarning={hasExistingDchConnectionReferences}
              showRhaiLookupWarning={hasExistingRhaiConnectionReferences}
              isConnectionDisabled={isSubmitting}
            />
            <RegistrationAssetFormatSection project={project} />
            {assetType === 'structured' ? <SchemaSection /> : null}
            <RegistrationOrganizationSection
              project={project}
              collections={collections}
              access={access}
              onCreatedLabelsChange={setCreatedLabelNames}
              onManageCollections={onManageCollections}
              onManageLabels={onManageLabels}
            />
            <PropertiesSection />
          </Form>
        </FormProvider>
        <RegistrySubmitNotice access={access} reason={isSubmitting ? undefined : registerReason} />
      </ModalBody>
      <ModalFooter>
        <DashboardModalFooter
          submitLabel="Register"
          onSubmit={form.handleSubmit(handleSubmit, (errors) => {
            if (errors.name) {
              setIsEditingResourceName(true);
            }
          })}
          onCancel={handleCancel}
          isSubmitDisabled={isSubmitting || Boolean(registerReason)}
          isSubmitLoading={isSubmitting}
          isCancelDisabled={isSubmitting}
          submitButtonTestId="register-data-submit"
        />
      </ModalFooter>
    </Modal>
  );
};

export default RegisterDataModal;
