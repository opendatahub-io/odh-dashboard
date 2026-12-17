/* eslint-disable camelcase */
import React from 'react';
import DashboardModalFooter from '@odh-dashboard/ui-core/components/DashboardModalFooter';
import { Alert, Form, Modal, ModalBody, ModalFooter, ModalHeader } from '@patternfly/react-core';
import { useForm, FormProvider } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import type {
  ConnectionWizardAvailability,
  DchConnection,
} from '@odh-dashboard/data-connect-hub/types';
import {
  AssetResponse,
  ConnectionModel,
  LICENSE_VALUES,
  MATURITY_VALUES,
  PII_STATUS_VALUES,
} from '~/app/types';
import {
  is403Error,
  isConflictError,
  createLabel,
  updateGenericTable,
  updateVolume,
} from '~/app/api/dataRegistry';
import { useConnections } from '~/app/hooks/useConnections';
import { confirmConnection, getConnectionKey } from '~/app/utilities/connectionUtils';
import { editAssetSchema, EditAssetFormData } from '~/app/schemas/editAsset.schema';
import { isStructuredFormat, isUnstructuredFormat } from '~/app/utilities/formatUtils';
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

type EditAssetModalProps = {
  isOpen?: boolean;
  asset: AssetResponse;
  assetKind: 'table' | 'volume';
  project: string;
  collection: string;
  name: string;
  access: RegistryAccess;
  onClose: () => void;
  onSaved: () => void;
  onManageCollections?: () => void;
  onManageLabels?: () => void;
  hasExistingDchConnectionReferences?: boolean;
};

type CreatedDchConnection = {
  namespace: string;
  connection: ConnectionModel;
};

type ConnectionWizardUnavailableReason = Extract<
  ConnectionWizardAvailability,
  { status: 'unavailable' }
>['reason'];

const WELL_KNOWN_PROPERTIES = new Set(['purpose', 'license', 'maturity', 'domain', 'pii']);

const getEnumPropertyValue = <T extends string>(
  value: string | undefined,
  values: readonly T[],
): T | '' => values.find((option) => option === value) ?? '';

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

const buildFormDefaults = (
  props: Pick<EditAssetModalProps, 'asset' | 'assetKind' | 'collection'>,
  idStart: number,
): EditAssetFormData => {
  const { asset, assetKind, collection } = props;
  const properties = asset.properties ?? {};
  const customProperties = Object.entries(properties)
    .filter(([key]) => !WELL_KNOWN_PROPERTIES.has(key))
    .map(([key, value], index) => ({ id: idStart + index + 1, key, value }));

  return {
    assetType: assetKind === 'table' ? 'structured' : 'unstructured',
    displayName: asset.display_name || asset.name,
    name: asset.name,
    description: asset.description ?? '',
    format: asset.format,
    collection,
    labels: getValidLabels(asset.labels ?? []),
    connection: asset.connection_ref ? getConnectionKey(asset.connection_ref) : '',
    path: asset.storage_location ?? '',
    purpose: properties.purpose || '',
    license: getEnumPropertyValue(properties.license, LICENSE_VALUES),
    maturity: getEnumPropertyValue(properties.maturity, MATURITY_VALUES),
    domain: properties.domain || '',
    piiStatus: getEnumPropertyValue(properties.pii, PII_STATUS_VALUES),
    customProperties,
    schemaFields:
      assetKind === 'table'
        ? (asset.columns ?? []).map((column, index) => ({
            id: idStart + customProperties.length + index + 1,
            name: column.name,
            type: column.type,
            description: column.description ?? '',
            nullable: column.nullable ?? false,
          }))
        : [],
  };
};

const EditAssetModal: React.FC<EditAssetModalProps> = ({
  isOpen = true,
  asset,
  assetKind,
  project,
  collection,
  name,
  access,
  onClose,
  onSaved,
  onManageCollections,
  onManageLabels,
  hasExistingDchConnectionReferences,
}) => {
  const isTable = assetKind === 'table';
  const [
    connections,
    connectionsLoaded,
    connectionsError,
    refreshConnections,
    connectionWarnings,
    fetchedConnectionDisplayData,
  ] = useConnections(project);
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
  const originalConnectionKey = asset.connection_ref ? getConnectionKey(asset.connection_ref) : '';
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [error, setError] = React.useState('');
  const [createdLabelNames, setCreatedLabelNames] = React.useState<string[]>([]);
  const saveReason = registryAccessBlockReason(
    access,
    access.patch,
    registryPermissionTooltip('edit', 'this data asset'),
  );
  const idRef = React.useRef(0);
  const assetKey = `${project}:${collection}:${name}:${assetKind}`;

  const defaults = React.useMemo(() => {
    const result = buildFormDefaults({ asset, assetKind, collection }, idRef.current);
    idRef.current += result.customProperties.length + result.schemaFields.length;
    return result;
  }, [asset, assetKind, collection]);

  const assetLabels = React.useMemo(() => getValidLabels(asset.labels ?? []), [asset.labels]);
  const originalLabels = assetLabels;

  const form = useForm<EditAssetFormData>({
    resolver: zodResolver(editAssetSchema),
    defaultValues: defaults,
    mode: 'onBlur',
  });

  const previousAssetKey = React.useRef<string>();
  React.useEffect(() => {
    if (previousAssetKey.current !== assetKey) {
      previousAssetKey.current = assetKey;
      activeDchConnectionWizardRef.current = undefined;
      setIsDchConnectionWizardOpen(false);
      setIsDchConnectionWizardUnavailable(false);
      setDchConnectionWizardUnavailableReason(undefined);
      setCreatedDchConnection(undefined);
      form.reset(defaults);
    }
  }, [assetKey, defaults, form]);

  React.useEffect(() => {
    if (!form.getFieldState('labels').isDirty) {
      form.setValue('labels', assetLabels, { shouldDirty: false });
    }
  }, [assetLabels, form]);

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
    activeDchConnectionWizardRef.current = undefined;
    setIsDchConnectionWizardOpen(false);
    setIsDchConnectionWizardUnavailable(false);
    setDchConnectionWizardUnavailableReason(undefined);
    setCreatedDchConnection(undefined);
    onClose();
  }, [onClose]);

  const handleSubmit = React.useCallback(
    async (data: EditAssetFormData) => {
      if (saveReason) {
        return;
      }
      setIsSubmitting(true);
      setError('');

      const labels = getValidLabels(data.labels);
      const labelsToCreate = [
        ...new Set(
          createdLabelNames
            .map((label) => label.trim())
            .filter((label) => labels.includes(label) && !originalLabels.includes(label)),
        ),
      ];
      const addLabels = labels.filter((label) => !originalLabels.includes(label));
      const removeLabels = originalLabels.filter((label) => !labels.includes(label));
      const customProperties: Record<string, string> = {};
      data.customProperties.forEach((property) => {
        if (property.key && property.value) {
          customProperties[property.key] = property.value;
        }
      });
      const incompleteCustomPropertyKeys = new Set(
        data.customProperties
          .filter((property) => property.key && !property.value)
          .map((property) => property.key),
      );
      const originalCustomPropertyKeys = Object.keys(asset.properties ?? {}).filter(
        (key) => !WELL_KNOWN_PROPERTIES.has(key),
      );
      const removeProperties = originalCustomPropertyKeys.filter(
        (key) =>
          !Object.prototype.hasOwnProperty.call(customProperties, key) &&
          !incompleteCustomPropertyKeys.has(key),
      );

      let failedStep: 'connection' | 'label' | 'asset' = 'connection';
      try {
        const connectionUpdate =
          data.connection !== originalConnectionKey
            ? {
                connection_ref: data.connection
                  ? await confirmConnection(data.connection, refreshConnections)
                  : null,
              }
            : {};

        const commonUpdate = {
          ...(data.displayName !== defaults.displayName
            ? { display_name: data.displayName.trim() }
            : {}),
          description: data.description,
          storage_location: data.path || null,
          ...connectionUpdate,
          ...(data.purpose !== defaults.purpose ? { purpose: data.purpose || null } : {}),
          ...(data.license !== defaults.license ? { license: data.license || null } : {}),
          ...(data.maturity !== defaults.maturity ? { maturity: data.maturity || null } : {}),
          ...(data.domain !== defaults.domain ? { domain: data.domain || null } : {}),
          ...(data.piiStatus !== defaults.piiStatus ? { pii: data.piiStatus || null } : {}),
          ...(addLabels.length > 0 ? { add_labels: addLabels } : {}),
          ...(removeLabels.length > 0 ? { remove_labels: removeLabels } : {}),
          ...(removeProperties.length > 0 ? { remove_properties: removeProperties } : {}),
          properties: customProperties,
        };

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
        if (isTable) {
          await updateGenericTable(project, collection, name, {
            ...commonUpdate,
            ...(isStructuredFormat(data.format) ? { format: data.format } : {}),
            schema_fields: data.schemaFields.map((column) => ({
              name: column.name,
              type: column.type,
              description: column.description || undefined,
              nullable: column.nullable,
            })),
          });
        } else {
          await updateVolume(project, collection, name, {
            ...commonUpdate,
            ...(isUnstructuredFormat(data.format) ? { format: data.format } : {}),
          });
        }
        activeDchConnectionWizardRef.current = undefined;
        setIsDchConnectionWizardOpen(false);
        onSaved();
      } catch (err) {
        if (is403Error(err) && failedStep === 'label') {
          setError(registryPermissionDeniedMessage('create', 'a label'));
          access.refresh();
        } else if (is403Error(err) && failedStep === 'asset') {
          setError(registryPermissionDeniedMessage('edit', 'this data asset'));
          access.refresh();
        } else {
          setError(err instanceof Error ? err.message : 'Failed to save changes');
        }
      } finally {
        setIsSubmitting(false);
      }
    },
    [
      access,
      collection,
      createdLabelNames,
      defaults,
      isTable,
      name,
      onSaved,
      originalLabels,
      originalConnectionKey,
      project,
      asset.properties,
      refreshConnections,
      saveReason,
    ],
  );

  return (
    <Modal
      isOpen={isOpen}
      onClose={isSubmitting || isDchConnectionWizardOpen ? undefined : handleClose}
      variant="medium"
      data-testid="edit-asset-modal"
    >
      <ModalHeader title={`Edit "${asset.display_name || asset.name}"`} />
      <ModalBody>
        {error ? (
          <Alert
            variant="danger"
            isInline
            title="Error saving changes"
            data-testid="edit-asset-error"
          >
            {error}
          </Alert>
        ) : null}
        <FormProvider {...form}>
          <Form className={styles.registrationForm}>
            <RegistrationIdentitySection isEditMode />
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
              showDchFallbackWarning={
                hasExistingDchConnectionReferences || asset.connection_ref?.type === 'dch'
              }
              showRhaiLookupWarning={asset.connection_ref?.type === 'secret'}
              currentConnection={asset.connection_ref}
              isConnectionDisabled={isSubmitting}
            />
            <RegistrationAssetFormatSection isEditMode />
            {isTable ? <SchemaSection /> : null}
            <RegistrationOrganizationSection
              project={project}
              access={access}
              isEditMode
              onCreatedLabelsChange={setCreatedLabelNames}
              onManageCollections={onManageCollections}
              onManageLabels={onManageLabels}
            />
            <PropertiesSection />
          </Form>
        </FormProvider>
        <RegistrySubmitNotice access={access} reason={isSubmitting ? undefined : saveReason} />
      </ModalBody>
      <ModalFooter>
        <DashboardModalFooter
          submitLabel="Save"
          onSubmit={form.handleSubmit(handleSubmit)}
          onCancel={handleClose}
          isSubmitDisabled={isSubmitting || Boolean(saveReason)}
          isSubmitLoading={isSubmitting}
          isCancelDisabled={isSubmitting}
          submitButtonTestId="edit-asset-save"
          cancelButtonTestId="edit-asset-cancel"
        />
      </ModalFooter>
    </Modal>
  );
};

export default EditAssetModal;
