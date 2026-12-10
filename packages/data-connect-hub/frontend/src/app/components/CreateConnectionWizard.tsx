import React from 'react';
import { useTrackEvent } from '@odh-dashboard/analytics/react';
import { Link } from 'react-router-dom';
import {
  ActionList,
  ActionListGroup,
  ActionListItem,
  Alert,
  Badge,
  Button,
  Content,
  ContentVariants,
  DescriptionList,
  DescriptionListDescription,
  DescriptionListGroup,
  DescriptionListTerm,
  Form,
  FormHelperText,
  FormGroup,
  Flex,
  FlexItem,
  Grid,
  GridItem,
  HelperText,
  HelperTextItem,
  Label,
  LabelGroup,
  MenuToggle,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  ModalVariant,
  Popover,
  Select,
  SelectList,
  SelectOption,
  Spinner,
  Stack,
  StackItem,
  TextArea,
  TextInput,
  Tooltip,
  Wizard,
  WizardFooterWrapper,
  WizardHeader,
  WizardStep,
  useWizardContext,
} from '@patternfly/react-core';
import { EyeIcon, EyeSlashIcon, MinusCircleIcon, PlusCircleIcon } from '@patternfly/react-icons';
import { Tearsheet } from '@patternfly/react-component-groups';
import DashboardModalFooter from '@odh-dashboard/ui-core/components/DashboardModalFooter';
import { TrackingOutcome } from '@odh-dashboard/analytics/types';
import { testCredentials } from '~/app/api/dch';
import ConnectionTypesGallery from '~/app/components/ConnectionTypesGallery';
import { ConnectionTypeInstance } from '~/app/components/ConnectionType';
import PasswordInput from '~/app/components/PasswordInput';
import { useConnectionTypes } from '~/app/hooks/useConnectionTypes';
import { useConnectionNameAvailability } from '~/app/hooks/useConnectionNameAvailability';
import { useNamespaces } from '~/app/hooks/useNamespaces';
import { useEmbeddedConnectionWizard } from '~/app/context/EmbeddedConnectionWizardContext';
import { useNotification } from '~/app/hooks/useNotification';
import { useCreateConnectionNamespaces } from '~/app/hooks/useCreateConnectionNamespaces';
import { useConnectionAccess } from '~/app/hooks/useConnectionAccess';
import { connectionDetailsRoute, projectHomeRoute } from '~/app/routes';
import { getConnectionAccessTooltip } from '~/app/utilities/connectionAccess';
import { getConnectionNameConflictMessage } from '~/app/utilities/connectionName';
import {
  SENSITIVE_CREDENTIAL_MASK,
  getCredentialEnumDisplayValue,
  getCredentialEnumValues,
  hasCredentialFieldValue,
  isEnumCredentialField,
  isSensitiveCredentialField,
  normalizeCredentialFieldValue,
  serializeCredentialEnumValues,
} from '~/app/utilities/credentials';
import type { ConnectionWizardCloseOutcome } from '~/types/embeddable-create-connection-wizard';
import type {
  ConnectionType,
  ConnectionTypeCredentialField,
  CreateConnectionRequest,
  Connection,
  NamespaceKind,
  UpdateConnectionRequest,
} from '~/app/types';
import {
  DATA_CONNECT_HUB_EVENT_NAMES,
  fireDataConnectHubTrackEvent,
  getCreateConnectionAbandonStep,
  getConnectionCreationErrorCategory,
  getConnectionTypeProvider,
  isGlobalConnectionType,
  type DataConnectHubCancelMethod,
} from '~/app/utilities/tracking';
import './CreateConnectionWizard.scss';

export type CreateConnectionFormData = CreateConnectionRequest;

/** Outcomes produced by the internal combined wizard implementation. */
export type ConnectionWizardInternalCloseOutcome = ConnectionWizardCloseOutcome | 'updated';
export type ConnectionWizardEditCloseOutcome = 'updated' | 'cancelled';

type CreateConnectionWizardBaseProps = {
  isOpen: boolean;
  namespace: string;
  onCreate?: (
    data: CreateConnectionFormData,
    selectedNamespace: string,
  ) => Connection | void | Promise<Connection | void>;
  initialFormData?: Partial<CreateConnectionFormData>;
};

export type CreateConnectionWizardProps =
  | (CreateConnectionWizardBaseProps & {
      mode?: 'create';
      onClose: (outcome: ConnectionWizardCloseOutcome) => void;
      connectionId?: never;
      onUpdate?: never;
    })
  | (CreateConnectionWizardBaseProps & {
      mode: 'edit';
      onClose: (outcome: ConnectionWizardEditCloseOutcome) => void;
      connectionId: string;
      onUpdate: (
        data: UpdateConnectionRequest,
        selectedNamespace: string,
        connectionId: string,
      ) => Connection | void | Promise<Connection | void>;
    });

const INITIAL_FORM_DATA: CreateConnectionFormData = {
  name: '',
  data_connection_type_id: '',
  format: 'tabular', // TODO [ Gustavo + Matthew ] Needs to support binary. We will need to get this from the API that informs the UI on the input fields
  credentials: {
    secret: '',
    properties: {},
  },
  properties: {},
};

const StepHeader: React.FC<{ title: string; description?: React.ReactNode }> = ({
  title,
  description,
}) => (
  <Stack hasGutter className="dch-connection-wizard-step-header">
    <StackItem>
      <Content component={ContentVariants.h2}>{title}</Content>
    </StackItem>
    {description && (
      <StackItem>
        <Content component={ContentVariants.p}>{description}</Content>
      </StackItem>
    )}
  </Stack>
);

const K8S_NAME_MAX_LENGTH = 63;
const K8S_NAME_PATTERN = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;

const isValidConnectionName = (name: string): boolean =>
  name.length > 0 && name.length <= K8S_NAME_MAX_LENGTH && K8S_NAME_PATTERN.test(name);

const getConnectionTypeDefaults = (
  connectionType?: ConnectionTypeInstance,
): Record<string, string> =>
  Object.fromEntries(
    (connectionType?.resource.credentials_fields ?? [])
      .filter((field) => field.default_value !== undefined)
      .map((field) => [field.name, normalizeCredentialFieldValue(field, field.default_value)]),
  );

const normalizeCredentialProperties = (
  connectionType: ConnectionTypeInstance | undefined,
  properties: Record<string, string>,
): Record<string, string> => {
  const fields = new Map(
    (connectionType?.resource.credentials_fields ?? []).map((field) => [field.name, field]),
  );
  return Object.fromEntries(
    Object.entries(properties).map(([name, value]) => {
      const field = fields.get(name);
      return [name, field ? normalizeCredentialFieldValue(field, value) : value];
    }),
  );
};

type ConnectionTypeStepProps = {
  connectionTypes: ConnectionTypeInstance[];
  selectedConnectionTypeId: string;
  connectionTypesLoaded: boolean;
  connectionTypesError?: Error;
  onConnectionTypeChange: (connectionType: ConnectionType) => void;
};

const ConnectionTypeStep: React.FC<ConnectionTypeStepProps> = ({
  connectionTypes,
  selectedConnectionTypeId,
  connectionTypesLoaded,
  connectionTypesError,
  onConnectionTypeChange,
}) => (
  <Form>
    <StepHeader
      title="Connection type"
      description="Select the type of external resource you want to connect to."
    />
    {connectionTypesError ? (
      <Alert variant="danger" isInline title="Unable to load connection types">
        {connectionTypesError.message}
      </Alert>
    ) : connectionTypesLoaded ? (
      <ConnectionTypesGallery
        connectionTypes={connectionTypes}
        isSelectable
        selectedConnectionTypeId={selectedConnectionTypeId}
        onConnectionTypeClick={onConnectionTypeChange}
      />
    ) : (
      <Spinner aria-label="Loading connection types" />
    )}
  </Form>
);

type ConnectionDetailsStepProps = {
  namespaces: NamespaceKind[];
  selectedNamespace: string;
  connectionName: string;
  description: string;
  hasNameConflict: boolean;
  properties: PropertyRow[];
  propertyErrors: Record<number, string>;
  touchedProperties: Set<number>;
  namespacesLoaded: boolean;
  namespacesError?: Error;
  isNamespaceSelectable: boolean;
  nameConflictMessage?: string;
  connectionTypeWarning?: { connectionTypeName: string; namespace: string };
  unavailableConnectionTypeId?: string;
  onNamespaceChange: (namespace: string) => void;
  onConnectionNameChange: (name: string) => void;
  onDescriptionChange: (description: string) => void;
  onDescriptionBlur: () => void;
  onPropertyAdd: () => void;
  onPropertyChange: (id: number, field: 'key' | 'value', value: string) => void;
  onPropertyBlur: (id: number) => void;
  onPropertyRemove: (id: number) => void;
};

const ConnectionDetailsStep: React.FC<ConnectionDetailsStepProps> = ({
  namespaces,
  selectedNamespace,
  connectionName,
  description,
  hasNameConflict,
  properties,
  propertyErrors,
  touchedProperties,
  namespacesLoaded,
  namespacesError,
  isNamespaceSelectable,
  nameConflictMessage,
  connectionTypeWarning,
  unavailableConnectionTypeId,
  onNamespaceChange,
  onConnectionNameChange,
  onDescriptionChange,
  onDescriptionBlur,
  onPropertyAdd,
  onPropertyChange,
  onPropertyBlur,
  onPropertyRemove,
}) => {
  const [isNamespaceSelectOpen, setIsNamespaceSelectOpen] = React.useState(false);
  const { goToStepById } = useWizardContext();
  const hasInvalidName = connectionName.length > 0 && !isValidConnectionName(connectionName);
  const hasNameError = hasInvalidName || hasNameConflict;

  if (unavailableConnectionTypeId) {
    return (
      <Form className="dch-connection-wizard-step-form">
        <StepHeader title="Details" />
        <Alert
          variant="danger"
          isInline
          title="Connection type not available"
          data-testid="connection-type-unavailable-alert"
        >
          This connection cannot be edited because its connection type is not available in this
          project. Contact your administrator if this is unexpected.
        </Alert>
      </Form>
    );
  }

  return (
    <Form className="dch-connection-wizard-step-form">
      <StepHeader title="Details" />
      {namespacesError ? (
        <Alert variant="danger" isInline title="Unable to load projects">
          {namespacesError.message}
        </Alert>
      ) : !namespacesLoaded ? (
        <Spinner aria-label="Loading projects" />
      ) : (
        <>
          {connectionTypeWarning ? (
            <Alert
              variant="warning"
              isInline
              title={`Connection type "${connectionTypeWarning.connectionTypeName}" is only available in project "${connectionTypeWarning.namespace}"`}
              actionLinks={
                <Button
                  variant="link"
                  isInline
                  onClick={() => goToStepById('connection-type-step')}
                >
                  Choose a connection type
                </Button>
              }
            >
              Select a different type or switch back to that project.
            </Alert>
          ) : null}
          <FormGroup
            label="Project"
            isRequired={isNamespaceSelectable}
            fieldId="connection-project"
          >
            {isNamespaceSelectable ? (
              <Flex alignItems={{ default: 'alignItemsCenter' }}>
                <FlexItem grow={{ default: 'grow' }}>
                  <Select
                    isOpen={isNamespaceSelectOpen}
                    maxMenuHeight="12.5rem"
                    isScrollable
                    selected={selectedNamespace}
                    onSelect={(_event, selection) => {
                      onNamespaceChange(String(selection));
                      setIsNamespaceSelectOpen(false);
                    }}
                    onOpenChange={setIsNamespaceSelectOpen}
                    toggle={(toggleRef) => (
                      <MenuToggle
                        ref={toggleRef}
                        onClick={() => setIsNamespaceSelectOpen((open) => !open)}
                        isExpanded={isNamespaceSelectOpen}
                        isFullWidth
                        data-testid="connection-project-select"
                      >
                        {namespaces.find((item) => item.name === selectedNamespace)?.displayName ??
                          selectedNamespace}
                      </MenuToggle>
                    )}
                  >
                    <SelectList>
                      {namespaces.map((project) => (
                        <SelectOption key={project.name} value={project.name}>
                          {project.displayName ?? project.name}
                        </SelectOption>
                      ))}
                    </SelectList>
                  </Select>
                </FlexItem>
                <FlexItem>
                  <Popover
                    aria-label="Project list permissions"
                    bodyContent="This list includes only projects in which you have permission to create connections and read connection types. To request changes to your permissions, contact your administrator."
                  >
                    <Button
                      variant="link"
                      isInline
                      data-testid="connection-project-access-popover-link"
                    >
                      Not seeing what you're looking for?
                    </Button>
                  </Popover>
                </FlexItem>
              </Flex>
            ) : (
              <Content component={ContentVariants.p} data-testid="connection-project-value">
                {namespaces.find((item) => item.name === selectedNamespace)?.displayName ??
                  selectedNamespace}
              </Content>
            )}
          </FormGroup>
          <FormGroup label="Connection name" isRequired fieldId="connection-name">
            <TextInput
              isRequired
              id="connection-name"
              value={connectionName}
              onChange={(_event, value) => onConnectionNameChange(value)}
              validated={hasNameError ? 'error' : 'default'}
              data-testid="connection-name-input"
            />
            {hasNameError ? (
              <FormHelperText>
                <HelperText>
                  <HelperTextItem variant="error">
                    {hasNameConflict
                      ? nameConflictMessage
                      : 'Use lowercase letters, numbers, and hyphens. Start and end with a letter or number, and use no more than 63 characters.'}
                  </HelperTextItem>
                </HelperText>
              </FormHelperText>
            ) : null}
          </FormGroup>
          <FormGroup label="Description" fieldId="connection-description">
            <TextArea
              id="connection-description"
              value={description}
              onChange={(_event, value) => onDescriptionChange(value)}
              onBlur={onDescriptionBlur}
              resizeOrientation="vertical"
              data-testid="connection-description-input"
            />
          </FormGroup>
          <FormGroup label="Key-value pairs" fieldId="properties">
            <KeyValueInput
              properties={properties}
              propertyErrors={propertyErrors}
              touchedProperties={touchedProperties}
              onAdd={onPropertyAdd}
              onChange={onPropertyChange}
              onBlur={onPropertyBlur}
              onRemove={onPropertyRemove}
            />
          </FormGroup>
        </>
      )}
    </Form>
  );
};

type CredentialFieldProps = {
  field: ConnectionTypeCredentialField;
  value: string;
  onChange: (value: string) => void;
};

const CredentialField: React.FC<CredentialFieldProps> = ({ field, value, onChange }) => {
  const [isOpen, setIsOpen] = React.useState(false);
  const isEnum = isEnumCredentialField(field);
  const isSensitive = isSensitiveCredentialField(field);
  const isMultiEnum = isEnum && field.multiple === true;
  const selectedEnumValues = isEnum ? getCredentialEnumValues(field, value) : [];
  const selectedEnumLabels = selectedEnumValues.map(
    (selectedValue) =>
      field.enum_values?.find((option) => option.value === selectedValue)?.label ?? selectedValue,
  );
  const selectPrompt = `Select ${field.label.toLocaleLowerCase()}`;
  const toggleLabel = isMultiEnum ? selectPrompt : (selectedEnumLabels[0] ?? selectPrompt);

  return (
    <FormGroup label={field.label} isRequired={field.required} fieldId={`credential-${field.name}`}>
      {isEnum ? (
        <Select
          role={isMultiEnum ? 'menu' : 'listbox'}
          isOpen={isOpen}
          shouldFocusToggleOnSelect={!isMultiEnum}
          onSelect={(_event, selection) => {
            const selectedValue = String(selection);
            const nextValues = selectedEnumValues.includes(selectedValue)
              ? selectedEnumValues.filter((currentValue) => currentValue !== selectedValue)
              : isMultiEnum
                ? [...selectedEnumValues, selectedValue]
                : [selectedValue];
            onChange(serializeCredentialEnumValues(nextValues));
            if (!isMultiEnum) {
              setIsOpen(false);
            }
          }}
          onOpenChange={setIsOpen}
          toggle={(toggleRef) => (
            <MenuToggle
              ref={toggleRef}
              onClick={() => setIsOpen((open) => !open)}
              isExpanded={isOpen}
              isFullWidth
              data-testid={`credential-${field.name}`}
            >
              {toggleLabel}
              {isMultiEnum ? (
                <Badge className="pf-v6-u-ml-xs">{selectedEnumValues.length} selected</Badge>
              ) : null}
            </MenuToggle>
          )}
        >
          <SelectList isAriaMultiselectable={isMultiEnum}>
            {field.enum_values?.map((option) => (
              <SelectOption
                key={option.value}
                value={option.value}
                hasCheckbox={isMultiEnum}
                isSelected={selectedEnumValues.includes(option.value)}
              >
                {option.label}
              </SelectOption>
            ))}
          </SelectList>
        </Select>
      ) : isSensitive ? (
        <PasswordInput
          id={`credential-${field.name}`}
          value={value}
          onChange={(_event, nextValue) => onChange(nextValue)}
          isRequired={field.required}
          autoComplete="off"
          ariaLabelShow={`Show ${field.label}`}
          ariaLabelHide={`Hide ${field.label}`}
          data-testid={`credential-${field.name}`}
        />
      ) : (
        <TextInput
          id={`credential-${field.name}`}
          value={value}
          onChange={(_event, nextValue) => onChange(nextValue)}
          isRequired={field.required}
          data-testid={`credential-${field.name}`}
        />
      )}
      {field.description ? (
        <Content component={ContentVariants.small}>{field.description}</Content>
      ) : null}
    </FormGroup>
  );
};

type ConfigurationStepProps = {
  connectionType?: ConnectionType;
  canVerifyConnection: boolean;
  verifyAccessLoaded: boolean;
  credentials: Record<string, string>;
  onCredentialChange: (name: string, value: string) => void;
  onVerify: () => void;
  isVerifying: boolean;
  isVerified: boolean;
  verificationError?: Error;
};

type VerificationSectionProps = Omit<ConfigurationStepProps, 'onCredentialChange'>;

const VerifyConnectionSection: React.FC<VerificationSectionProps> = ({
  connectionType,
  canVerifyConnection,
  verifyAccessLoaded,
  credentials,
  onVerify,
  isVerifying,
  isVerified,
  verificationError,
}) => {
  const { enableCredentialVerification } = useEmbeddedConnectionWizard();

  if (!enableCredentialVerification || !connectionType?.status?.flight_ready) {
    return null;
  }

  const fields = connectionType?.resource.credentials_fields ?? [];
  const isVerifyAccessDisabled = !canVerifyConnection || !verifyAccessLoaded;
  const hasRequiredCredentialValues = fields.every(
    (field) => !field.required || hasCredentialFieldValue(field, credentials[field.name]),
  );
  const isVerifyDisabled = isVerifyAccessDisabled || isVerifying || !hasRequiredCredentialValues;
  const verifyTooltipContent = isVerifyAccessDisabled
    ? verifyAccessLoaded
      ? getConnectionAccessTooltip('create')
      : 'Checking access...'
    : isVerifying
      ? 'Verifying connection...'
      : 'Enter all required credentials before verifying.';
  const verifyButton = (
    <Button
      variant="tertiary"
      onClick={onVerify}
      isLoading={isVerifying}
      isAriaDisabled={isVerifyDisabled}
      className="pf-v6-u-mb-md"
      data-testid="verify-connection-button"
    >
      Verify
    </Button>
  );

  return (
    <div className="pf-v6-u-mt-xl">
      <Content component={ContentVariants.h3}>Verify connection</Content>
      <Content component={ContentVariants.p}>
        Verify that the credentials are accurate and the endpoint can be reached.
      </Content>
      {isVerifyDisabled ? (
        <Tooltip content={verifyTooltipContent}>{verifyButton}</Tooltip>
      ) : (
        verifyButton
      )}
      {isVerified ? <Alert variant="success" isInline title="Connection verified" /> : null}
      {verificationError ? (
        <Alert variant="danger" isInline title="Connection verification failed">
          {verificationError.message}
        </Alert>
      ) : null}
    </div>
  );
};

const ConfigurationStep: React.FC<ConfigurationStepProps> = (props) => {
  const { connectionType, credentials, onCredentialChange } = props;
  const fields = connectionType?.resource.credentials_fields ?? [];

  return (
    <Form className="dch-connection-wizard-step-form">
      <StepHeader
        title="Configuration"
        description={
          <>
            Provide credentials and complete required fields defined by the selected connection
            type, <strong>{connectionType?.resource.name ?? 'the selected connection type'}</strong>
            .
          </>
        }
      />
      {fields.map((field) => (
        <CredentialField
          key={field.name}
          field={field}
          value={credentials[field.name] ?? ''}
          onChange={(value) => onCredentialChange(field.name, value)}
        />
      ))}
      <VerifyConnectionSection {...props} />
    </Form>
  );
};

type ReviewStepProps = {
  name: string;
  description?: string | null;
  namespace: string;
  connectionType?: ConnectionType;
  credentials: Record<string, string>;
  properties: Record<string, string>;
};

const ReviewCredentialValue: React.FC<{
  field: ConnectionTypeCredentialField;
  value?: string;
}> = ({ field, value }) => {
  const [isVisible, setIsVisible] = React.useState(false);
  const isSensitive = isSensitiveCredentialField(field);
  const isEnum = isEnumCredentialField(field);
  const displayValue = isEnum
    ? (getCredentialEnumDisplayValue(field, value) ?? '-')
    : value?.trim()
      ? value
      : '-';
  const isHidden = isSensitive && !isVisible && displayValue !== '-';

  return (
    <Flex
      alignItems={{ default: 'alignItemsCenter' }}
      flexWrap={{ default: 'nowrap' }}
      spaceItems={{ default: 'spaceItemsNone' }}
    >
      <FlexItem>
        {isHidden ? (
          <>
            <span aria-hidden="true">{SENSITIVE_CREDENTIAL_MASK}</span>
            <span className="pf-v6-u-screen-reader">{`${field.label} value hidden`}</span>
          </>
        ) : (
          <span>{displayValue}</span>
        )}
      </FlexItem>
      {isSensitive && displayValue !== '-' ? (
        <FlexItem>
          <Button
            variant="plain"
            icon={
              isVisible ? (
                <EyeIcon data-testid="visible-value-icon" />
              ) : (
                <EyeSlashIcon data-testid="hidden-value-icon" />
              )
            }
            onClick={() => setIsVisible((visible) => !visible)}
            aria-label={isVisible ? `Hide ${field.label}` : `Show ${field.label}`}
            data-testid={`review-show-${field.name}`}
          />
        </FlexItem>
      ) : null}
    </Flex>
  );
};

const ReviewStep: React.FC<ReviewStepProps> = ({
  name,
  description,
  namespace,
  connectionType,
  credentials,
  properties,
}) => {
  const fields = connectionType?.resource.credentials_fields ?? [];
  const valueOrDash = (value?: string | null): string => (value?.trim() ? value : '-');

  return (
    <Grid hasGutter>
      <StepHeader title="Review" />
      <DescriptionList
        className="dch-connection-wizard-review-summary"
        columnModifier={{
          default: '1Col',
          lg: '2Col',
        }}
        isCompact
        isFillColumns
      >
        <DescriptionListGroup>
          <DescriptionListTerm>Connection name</DescriptionListTerm>
          <DescriptionListDescription data-testid="review-connection-name">
            {valueOrDash(name)}
          </DescriptionListDescription>
        </DescriptionListGroup>
        <DescriptionListGroup>
          <DescriptionListTerm>Description</DescriptionListTerm>
          <DescriptionListDescription style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
            {valueOrDash(description)}
          </DescriptionListDescription>
        </DescriptionListGroup>
        <DescriptionListGroup>
          <DescriptionListTerm>Project</DescriptionListTerm>
          <DescriptionListDescription data-testid="review-project">
            {valueOrDash(namespace)}
          </DescriptionListDescription>
        </DescriptionListGroup>
        <DescriptionListGroup>
          <DescriptionListTerm>Connection type</DescriptionListTerm>
          <DescriptionListDescription data-testid="review-connection-type">
            {valueOrDash(connectionType?.resource.name)}
            {connectionType && !connectionType.metadata.tenant_id ? (
              <Label variant="outline" color="grey" isCompact className="pf-v6-u-ml-sm">
                Global
              </Label>
            ) : null}
          </DescriptionListDescription>
        </DescriptionListGroup>
        {fields.map((field) => (
          <DescriptionListGroup key={field.name}>
            <DescriptionListTerm>{field.label}</DescriptionListTerm>
            <DescriptionListDescription data-testid={`review-credential-${field.name}`}>
              <ReviewCredentialValue field={field} value={credentials[field.name]} />
            </DescriptionListDescription>
          </DescriptionListGroup>
        ))}
        <DescriptionListGroup>
          <DescriptionListTerm>Key-value pairs</DescriptionListTerm>
          <DescriptionListDescription>
            {Object.entries(properties).length > 0 ? (
              <LabelGroup>
                {Object.entries(properties).map(([key, value]) => (
                  <Label key={key} variant="outline" color="grey" isCompact>
                    {key}: {value}
                  </Label>
                ))}
              </LabelGroup>
            ) : (
              '-'
            )}
          </DescriptionListDescription>
        </DescriptionListGroup>
      </DescriptionList>
    </Grid>
  );
};

type PropertyRow = { id: number; key: string; value: string };

const createPropertyRows = (properties: Record<string, string>): PropertyRow[] =>
  Object.entries(properties).map(([key, value], index) => ({ id: index + 1, key, value }));

export const arePropertyRowsEqual = (curr: PropertyRow[], orig: PropertyRow[]): boolean => {
  if (curr.length !== orig.length) {
    return false;
  }
  // Keys are trimmed when building the request and when validating duplicates,
  // so compare trimmed keys here too. Otherwise whitespace-only key changes mark
  // the form dirty and enable a no-op save.
  const toComparable = (rows: PropertyRow[]) =>
    rows.map((row) => `${row.key.trim()}\u0000${row.value}`).sort();
  const currRows = toComparable(curr);
  const origRows = toComparable(orig);
  return currRows.every((row, index) => row === origRows[index]);
};

const arePropertyValuesEqual = (curr: Record<string, string>, orig: Record<string, string>) =>
  Object.keys(curr).length === Object.keys(orig).length &&
  Object.entries(curr).every(([key, value]) => orig[key] === value);

const isConnectionFormDataEqual = (
  curr: CreateConnectionFormData,
  orig: CreateConnectionFormData,
) =>
  curr.name === orig.name &&
  (curr.description ?? '') === (orig.description ?? '') &&
  curr.data_connection_type_id === orig.data_connection_type_id &&
  curr.format === orig.format &&
  curr.credentials.secret === orig.credentials.secret &&
  arePropertyValuesEqual(curr.properties, orig.properties) &&
  arePropertyValuesEqual(curr.credentials.properties, orig.credentials.properties);

export const getPropertyErrors = (properties: PropertyRow[]): Record<number, string> => {
  const errors: Record<number, string> = {};
  const normalizedKeys = new Map<string, number[]>();

  properties.forEach((property) => {
    const key = property.key.trim();
    if (!key) {
      errors[property.id] = 'Key is required.';
      return;
    }
    normalizedKeys.set(key, [...(normalizedKeys.get(key) ?? []), property.id]);
  });

  normalizedKeys.forEach((ids) => {
    if (ids.length > 1) {
      ids.forEach((id) => {
        errors[id] = 'Key must be unique.';
      });
    }
  });

  return errors;
};

type KeyValueInputProps = {
  properties: PropertyRow[];
  propertyErrors: Record<number, string>;
  touchedProperties: Set<number>;
  onAdd: () => void;
  onChange: (id: number, field: 'key' | 'value', value: string) => void;
  onBlur: (id: number) => void;
  onRemove: (id: number) => void;
};

const shouldShowPropertyError = (
  property: PropertyRow,
  error: string | undefined,
  touched: boolean,
): boolean =>
  Boolean(error && (touched || (error === 'Key must be unique.' && property.key.trim() !== '')));

const KeyValueInput: React.FC<KeyValueInputProps> = ({
  properties,
  propertyErrors,
  touchedProperties,
  onAdd,
  onChange,
  onBlur,
  onRemove,
}) => (
  <Stack hasGutter>
    <StackItem>
      <Content component={ContentVariants.small}>
        Optionally define custom properties using key-value pairs.
      </Content>
    </StackItem>
    <StackItem>
      {properties.length > 0 ? (
        <Grid hasGutter className="pf-v6-u-mb-sm">
          <GridItem span={5}>Key</GridItem>
          <GridItem span={5}>Value</GridItem>
          <GridItem span={2} aria-hidden="true" />
        </Grid>
      ) : null}
      {properties.map((property) => {
        const propertyError = propertyErrors[property.id];
        const showPropertyError = shouldShowPropertyError(
          property,
          propertyError,
          touchedProperties.has(property.id),
        );
        const propertyErrorId = `connection-property-key-error-${property.id}`;

        return (
          <Grid key={property.id} hasGutter className="pf-v6-u-mb-md">
            <GridItem span={5}>
              <TextInput
                id={`connection-property-key-${property.id}`}
                value={property.key}
                placeholder="Key"
                aria-label={`Property key ${property.id}`}
                aria-describedby={showPropertyError ? propertyErrorId : undefined}
                validated={showPropertyError ? 'error' : 'default'}
                onChange={(_event, value) => onChange(property.id, 'key', value)}
                onBlur={() => onBlur(property.id)}
                data-testid={`connection-property-key-${property.id}`}
              />
              {showPropertyError ? (
                <FormHelperText id={propertyErrorId}>
                  <HelperText>
                    <HelperTextItem variant="error">{propertyError}</HelperTextItem>
                  </HelperText>
                </FormHelperText>
              ) : null}
            </GridItem>
            <GridItem span={5}>
              <TextInput
                id={`connection-property-value-${property.id}`}
                value={property.value}
                placeholder="Value"
                aria-label={`Property value ${property.id}`}
                onChange={(_event, value) => onChange(property.id, 'value', value)}
                onBlur={() => onBlur(property.id)}
                data-testid={`connection-property-value-${property.id}`}
              />
            </GridItem>
            <GridItem span={2}>
              <Button
                variant="plain"
                icon={<MinusCircleIcon />}
                onClick={() => onRemove(property.id)}
                aria-label={`Remove property ${property.key || property.id}`}
                data-testid={`connection-property-remove-${property.id}`}
              />
            </GridItem>
          </Grid>
        );
      })}
      <Button
        variant="link"
        isInline
        icon={<PlusCircleIcon />}
        onClick={onAdd}
        data-testid="add-connection-property-button"
      >
        Add key-value pair
      </Button>
    </StackItem>
  </Stack>
);

type CreateConnectionWizardFooterProps = {
  onSubmit: () => void;
  onCancel: () => void;
  isSubmitting: boolean;
  hasSelectedConnectionType: boolean;
  hasValidDetails: boolean;
  hasValidConfiguration: boolean;
  hasChanges: boolean;
  submitLabel: string;
  submitTestId: string;
};

const CreateConnectionWizardFooter: React.FC<CreateConnectionWizardFooterProps> = ({
  onSubmit,
  onCancel,
  isSubmitting,
  hasSelectedConnectionType,
  hasValidDetails,
  hasValidConfiguration,
  hasChanges,
  submitLabel,
  submitTestId,
}) => {
  const { activeStep, steps, goToNextStep, goToPrevStep } = useWizardContext();
  const firstVisibleStep = steps.find((step) => !step.isHidden);
  const isFirstStep = activeStep.index === firstVisibleStep?.index;
  const isLastStep = activeStep.index === steps.length;
  const isNextDisabled = (() => {
    switch (activeStep.id) {
      case 'connection-type-step':
        return !hasSelectedConnectionType;
      case 'connection-details-step':
        return !hasValidDetails;
      case 'configuration-step':
        return !hasValidConfiguration;
      case 'review-step':
        return true;
      default:
        return true;
    }
  })();

  return (
    <WizardFooterWrapper>
      <ActionList>
        <ActionListGroup>
          <ActionListItem>
            <Button
              variant="secondary"
              onClick={goToPrevStep}
              isDisabled={isFirstStep || isSubmitting}
              data-testid="connection-wizard-back"
            >
              Back
            </Button>
          </ActionListItem>
          <ActionListItem>
            {isLastStep ? (
              <Button
                variant="primary"
                onClick={onSubmit}
                isLoading={isSubmitting}
                isDisabled={isSubmitting || !hasValidConfiguration || !hasChanges}
                data-testid={submitTestId}
              >
                {submitLabel}
              </Button>
            ) : (
              <Button
                variant="primary"
                onClick={goToNextStep}
                isDisabled={isSubmitting || isNextDisabled}
                data-testid="connection-wizard-next"
              >
                Next
              </Button>
            )}
          </ActionListItem>
        </ActionListGroup>
        <ActionListGroup>
          <ActionListItem>
            <Button
              variant="link"
              onClick={onCancel}
              isDisabled={isSubmitting}
              data-testid="cancel-connection-wizard-button"
            >
              Cancel
            </Button>
          </ActionListItem>
        </ActionListGroup>
      </ActionList>
    </WizardFooterWrapper>
  );
};

const CreateConnectionWizard: React.FC<CreateConnectionWizardProps> = (props) => {
  const { isOpen, namespace, onCreate, initialFormData: propInitialFormData } = props;
  const mode = props.mode ?? 'create';
  const connectionId = props.mode === 'edit' ? props.connectionId : undefined;
  const onUpdate = props.mode === 'edit' ? props.onUpdate : undefined;
  const onClose = props.onClose as (outcome: ConnectionWizardInternalCloseOutcome) => void;
  const isEditing = mode === 'edit';
  const trackEvent = useTrackEvent();
  const {
    isEmbedded,
    isNamespaceSelectable,
    enableCredentialVerification,
    tearsheetStackLevel,
    connectionTypeProviders,
  } = useEmbeddedConnectionWizard();
  let initialFormData = INITIAL_FORM_DATA;
  if (propInitialFormData) {
    initialFormData = { ...initialFormData, ...propInitialFormData };
  }
  const [formData, setFormData] = React.useState<CreateConnectionFormData>(initialFormData);
  const [sessionStartIndex, setSessionStartIndex] = React.useState(1);
  const [hasResolvedSessionStartIndex, setHasResolvedSessionStartIndex] = React.useState(false);
  const [activeStepIndex, setActiveStepIndex] = React.useState(1);
  const [isOpenSessionReady, setIsOpenSessionReady] = React.useState(false);
  const [selectedNamespace, setSelectedNamespace] = React.useState(namespace);
  const [baselineFormData, setBaselineFormData] =
    React.useState<CreateConnectionFormData>(initialFormData);
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [isDiscardModalOpen, setIsDiscardModalOpen] = React.useState(false);
  const [discardModalCancelMethod, setDiscardModalCancelMethod] =
    React.useState<DataConnectHubCancelMethod>('cancel_button');
  const discardButtonFocusTimeoutRef = React.useRef<number | undefined>(undefined);
  const [isVerifying, setIsVerifying] = React.useState(false);
  const [isVerified, setIsVerified] = React.useState(false);
  const [verificationError, setVerificationError] = React.useState<Error>();
  const [connectionTypeWarning, setConnectionTypeWarning] = React.useState<{
    connectionTypeName: string;
    namespace: string;
  }>();
  const [propertyRows, setPropertyRows] = React.useState<PropertyRow[]>(() =>
    createPropertyRows(initialFormData.properties),
  );
  const [touchedProperties, setTouchedProperties] = React.useState<Set<number>>(new Set());
  const propertyIdRef = React.useRef(propertyRows.length);
  const verificationRequestRef = React.useRef(0);
  const verificationAbortRef = React.useRef<AbortController>();
  const wasOpenRef = React.useRef(false);
  const openSessionRef = React.useRef(0);
  const lastTrackedConnectionTypeIdRef = React.useRef<string>();
  const hasNotifiedNameAvailabilityFailureRef = React.useRef(false);
  const hasNotifiedConnectionTypesFailureRef = React.useRef(false);
  const resendFieldsRef = React.useRef<Set<keyof UpdateConnectionRequest>>(new Set());
  const [allConnectionTypes, connectionTypesLoaded, connectionTypesError] = useConnectionTypes(
    selectedNamespace,
    isOpen,
  );
  const connectionTypes = React.useMemo(
    () =>
      connectionTypeProviders
        ? allConnectionTypes.filter((connectionType) =>
            connectionTypeProviders.includes(connectionType.resource.provider),
          )
        : allConnectionTypes,
    [allConnectionTypes, connectionTypeProviders],
  );
  const [namespaces, namespacesLoaded, namespacesError] = useNamespaces(
    isOpen && isNamespaceSelectable && !isEditing,
  );
  const { isAllowed: canVerifyConnection, loaded: verifyAccessLoaded } = useConnectionAccess(
    selectedNamespace,
    'create',
  );
  const namespacesForAccess = React.useMemo(
    () =>
      isNamespaceSelectable
        ? namespaces.some((item) => item.name === namespace)
          ? namespaces
          : [{ name: namespace }, ...namespaces]
        : [{ name: namespace }],
    [isNamespaceSelectable, namespace, namespaces],
  );
  const [checkedNamespaces, checkedNamespacesLoaded, checkedNamespacesError] =
    useCreateConnectionNamespaces(isOpen && isNamespaceSelectable && !isEditing);
  const availableNamespaces = isEditing
    ? [{ name: namespace }]
    : isNamespaceSelectable
      ? checkedNamespaces
      : namespacesForAccess;
  const availableNamespacesLoaded =
    isEditing || !isNamespaceSelectable ? true : checkedNamespacesLoaded;
  const availableNamespacesError =
    isEditing || !isNamespaceSelectable ? undefined : checkedNamespacesError;
  const selectedConnectionType = connectionTypes.find(
    (connectionType) => connectionType.metadata.id === formData.data_connection_type_id,
  );
  const hasConnectionType = Boolean(formData.data_connection_type_id);
  const hasConnectionTypesReady = connectionTypesLoaded && !connectionTypesError;
  const hasSingleConnectionType = hasConnectionTypesReady && connectionTypes.length === 1;
  const hasSelectedConnectionType = hasConnectionTypesReady && Boolean(selectedConnectionType);
  const isNameValid = isValidConnectionName(formData.name);
  // Skip the availability check when the form name is the session baseline name
  // (no rename in this session) or already matches the current connection name
  // (e.g. a failed save renamed it upstream). A background refresh can change
  // initialFormData.name while the form keeps its opening value, so comparing
  // against the baseline avoids checking a name the user never changed.
  const isKeepingExistingName =
    isEditing &&
    (formData.name === baselineFormData.name || formData.name === initialFormData.name);
  const [nameAvailability, nameAvailabilityLoaded, nameAvailabilityError] =
    useConnectionNameAvailability(
      selectedNamespace,
      formData.name,
      isOpen && hasSelectedConnectionType && isNameValid && !isKeepingExistingName,
      !isEditing,
    );
  const nameConflicts = isKeepingExistingName ? [] : (nameAvailability?.conflicts_with ?? []);
  const hasNameConflict = nameConflicts.length > 0;
  const nameConflictMessage = hasNameConflict
    ? getConnectionNameConflictMessage(nameConflicts)
    : undefined;
  const hasResolvedNameAvailability =
    isKeepingExistingName || nameAvailabilityLoaded || Boolean(nameAvailabilityError);
  const notification = useNotification();
  const selectedNamespaceDisplayName = availableNamespaces.find(
    (item) => item.name === selectedNamespace,
  )?.displayName;
  const defaultCredentials = React.useMemo(
    () => getConnectionTypeDefaults(selectedConnectionType),
    [selectedConnectionType],
  );
  // Derive the baseline rows from the session baseline (baselineFormData), not the
  // live initialFormData: a background refresh can replace the connection's
  // properties while the wizard is open, and that must not look like a user edit.
  const baselinePropertyRows = React.useMemo(
    () => createPropertyRows(baselineFormData.properties),
    [baselineFormData],
  );
  const hasMissingCredentialDefaults = Object.keys(defaultCredentials).some(
    (name) => !(name in formData.credentials.properties),
  );
  const projectLoadError =
    !isEditing && isNamespaceSelectable
      ? (namespacesError ?? availableNamespacesError)
      : availableNamespacesError;
  const hasNamespacesReady =
    (isEditing || !isNamespaceSelectable || namespacesLoaded) &&
    availableNamespacesLoaded &&
    !projectLoadError;
  const hasValidDetails =
    hasSelectedConnectionType &&
    hasNamespacesReady &&
    Boolean(selectedNamespace) &&
    isNameValid &&
    hasResolvedNameAvailability &&
    !hasNameConflict;
  const propertyErrors = getPropertyErrors(propertyRows);
  const hasValidProperties = Object.keys(propertyErrors).length === 0;
  const hasValidDetailsWithProperties = hasValidDetails && hasValidProperties;
  const requiredCredentialFields =
    selectedConnectionType?.resource.credentials_fields?.filter((field) => field.required) ?? [];
  const hasValidConfiguration =
    hasValidDetailsWithProperties &&
    requiredCredentialFields.every((field) =>
      hasCredentialFieldValue(field, formData.credentials.properties[field.name]),
    );
  const needsInitialValidationData =
    hasConnectionType && Boolean(selectedNamespace) && isNameValid && hasValidProperties;
  const canResolveStartIndex =
    isOpenSessionReady &&
    (!hasSelectedConnectionType || !hasMissingCredentialDefaults) &&
    (connectionTypesLoaded || Boolean(connectionTypesError)) &&
    (!hasSingleConnectionType || hasSelectedConnectionType) &&
    (!needsInitialValidationData || hasNamespacesReady || Boolean(projectLoadError)) &&
    (!hasSelectedConnectionType || !isNameValid || hasResolvedNameAvailability);
  const calculatedStartIndex = isEditing
    ? 2
    : hasValidConfiguration
      ? 4
      : hasValidDetailsWithProperties
        ? 3
        : hasSelectedConnectionType
          ? 2
          : 1;
  const unavailableEditConnectionTypeId =
    isEditing && hasConnectionTypesReady && !selectedConnectionType
      ? formData.data_connection_type_id
      : undefined;
  const startIndex = isEditing
    ? 2
    : hasResolvedSessionStartIndex
      ? sessionStartIndex
      : canResolveStartIndex
        ? calculatedStartIndex
        : 1;
  const isFormDirty =
    selectedNamespace !== namespace ||
    !isConnectionFormDataEqual(formData, baselineFormData) ||
    !arePropertyRowsEqual(propertyRows, baselinePropertyRows);
  const hasFormChanges = !isEditing || isFormDirty || resendFieldsRef.current.size > 0;

  const invalidateVerification = React.useCallback(() => {
    verificationRequestRef.current += 1;
    verificationAbortRef.current?.abort();
    verificationAbortRef.current = undefined;
    setIsVerifying(false);
    setIsVerified(false);
    setVerificationError(undefined);
  }, []);

  React.useEffect(() => {
    if (isOpen && !wasOpenRef.current) {
      openSessionRef.current += 1;
      const initialPropertyRows = createPropertyRows(initialFormData.properties);
      setFormData(initialFormData);
      setBaselineFormData(initialFormData);
      setSelectedNamespace(namespace);
      setPropertyRows(initialPropertyRows);
      setTouchedProperties(new Set());
      propertyIdRef.current = initialPropertyRows.length;
      setIsOpenSessionReady(true);
      setActiveStepIndex(1);
      lastTrackedConnectionTypeIdRef.current = undefined;
      hasNotifiedNameAvailabilityFailureRef.current = false;
      hasNotifiedConnectionTypesFailureRef.current = false;
      resendFieldsRef.current = new Set();
    } else if (!isOpen && wasOpenRef.current) {
      openSessionRef.current += 1;
      setIsOpenSessionReady(false);
      setHasResolvedSessionStartIndex(false);
      setSessionStartIndex(1);
      setActiveStepIndex(1);
      setIsSubmitting(false);
    }
    wasOpenRef.current = isOpen;
  }, [initialFormData, isOpen, namespace]);

  React.useEffect(
    () => () => {
      openSessionRef.current += 1;
    },
    [],
  );
  React.useEffect(() => {
    if (
      isOpen &&
      !isEditing &&
      isOpenSessionReady &&
      hasSelectedConnectionType &&
      hasMissingCredentialDefaults
    ) {
      const formDataWithDefaults = (current: CreateConnectionFormData) => ({
        ...current,
        credentials: {
          ...current.credentials,
          properties: { ...defaultCredentials, ...current.credentials.properties },
        },
      });
      setFormData(formDataWithDefaults);
      setBaselineFormData(formDataWithDefaults);
    }
  }, [
    defaultCredentials,
    hasMissingCredentialDefaults,
    hasSelectedConnectionType,
    isEditing,
    isOpen,
    isOpenSessionReady,
  ]);
  React.useEffect(() => {
    if (isOpen && !isEditing && hasSingleConnectionType && !hasSelectedConnectionType) {
      const autoSelectedConnectionType = connectionTypes[0];
      const defaultsForType = getConnectionTypeDefaults(autoSelectedConnectionType);
      const formDataWithAutoSelection = (current: CreateConnectionFormData) => ({
        ...current,
        data_connection_type_id: autoSelectedConnectionType.metadata.id,
        credentials: { ...current.credentials, properties: defaultsForType },
      });
      setFormData(formDataWithAutoSelection);
      setBaselineFormData(formDataWithAutoSelection);
      invalidateVerification();
      setConnectionTypeWarning(undefined);
    }
  }, [
    connectionTypes,
    hasSelectedConnectionType,
    hasSingleConnectionType,
    invalidateVerification,
    isEditing,
    isOpen,
  ]);
  React.useEffect(() => {
    if (isOpen && !hasResolvedSessionStartIndex && canResolveStartIndex) {
      setSessionStartIndex(calculatedStartIndex);
      setActiveStepIndex(calculatedStartIndex);
      setHasResolvedSessionStartIndex(true);
    }
  }, [calculatedStartIndex, canResolveStartIndex, hasResolvedSessionStartIndex, isOpen]);

  React.useEffect(() => {
    if (!isOpen) {
      invalidateVerification();
      setIsDiscardModalOpen(false);
    }
  }, [invalidateVerification, isOpen]);
  React.useEffect(() => {
    if (
      !isOpen ||
      !isEditing ||
      !connectionTypesError ||
      hasNotifiedConnectionTypesFailureRef.current
    ) {
      return;
    }
    hasNotifiedConnectionTypesFailureRef.current = true;
    notification.error('Unable to load connection types', connectionTypesError.message);
  }, [connectionTypesError, isEditing, isOpen, notification]);
  React.useEffect(() => {
    if (!isOpen || !nameAvailabilityError || hasNotifiedNameAvailabilityFailureRef.current) {
      return;
    }
    hasNotifiedNameAvailabilityFailureRef.current = true;
    notification.warning(
      'Unable to check connection name',
      'Connection creation will fail if this name is already in use. Continue with a unique name.',
    );
  }, [isOpen, nameAvailabilityError, notification]);
  React.useEffect(() => {
    if (!isDiscardModalOpen) {
      return;
    }
    discardButtonFocusTimeoutRef.current = window.setTimeout(() => {
      document
        .querySelector<HTMLElement>('[data-testid="discard-connection-changes-button"]')
        ?.focus();
    }, 0);
    return () => window.clearTimeout(discardButtonFocusTimeoutRef.current);
  }, [isDiscardModalOpen]);
  const handleConnectionTypeChange = (connectionTypeId: string) => {
    invalidateVerification();
    const selectedType = connectionTypes.find(
      (connectionType) => connectionType.metadata.id === connectionTypeId,
    );
    if (selectedType && lastTrackedConnectionTypeIdRef.current !== connectionTypeId) {
      lastTrackedConnectionTypeIdRef.current = connectionTypeId;
      fireDataConnectHubTrackEvent(trackEvent, {
        eventName: DATA_CONNECT_HUB_EVENT_NAMES.typeSelected,
        properties: {
          connectionTypeProvider: getConnectionTypeProvider(selectedType) ?? connectionTypeId,
          isGlobalType: isGlobalConnectionType(selectedType),
          project: selectedNamespace,
        },
      });
    }
    const defaultsForType = getConnectionTypeDefaults(selectedType);
    setFormData((current) => ({
      ...current,
      data_connection_type_id: connectionTypeId,
      credentials: { ...current.credentials, properties: defaultsForType },
    }));
    setConnectionTypeWarning(undefined);
  };
  const handleConnectionNameChange = (name: string) => {
    setFormData((current) => ({
      ...current,
      name,
      // The credentials secret is created with the connection name when a
      // connection is created. Renaming a connection does not rename the
      // referenced secret, so keep the existing reference while editing.
      credentials: {
        ...current.credentials,
        secret: isEditing ? current.credentials.secret : name,
      },
    }));
  };
  const handleDescriptionChange = (description: string) => {
    setFormData((current) => ({
      ...current,
      description: description.trim() === '' ? undefined : description,
    }));
  };
  const handleDescriptionBlur = () => {
    setFormData((current) => {
      const trimmed = current.description?.trim();
      return {
        ...current,
        description: trimmed === '' ? undefined : trimmed,
      };
    });
  };
  const handleNamespaceChange = (nextNamespace: string) => {
    invalidateVerification();
    if (
      selectedConnectionType?.metadata.tenant_id &&
      selectedConnectionType.metadata.tenant_id !== nextNamespace
    ) {
      setConnectionTypeWarning({
        connectionTypeName: selectedConnectionType.resource.name,
        namespace: selectedConnectionType.metadata.tenant_id,
      });
      setFormData((current) => ({
        ...current,
        data_connection_type_id: '',
        credentials: { ...current.credentials, properties: {} },
      }));
    } else {
      setConnectionTypeWarning(undefined);
    }
    setSelectedNamespace(nextNamespace);
  };
  const handleCredentialChange = (name: string, value: string) => {
    invalidateVerification();
    setFormData((current) => ({
      ...current,
      credentials: {
        ...current.credentials,
        properties: { ...current.credentials.properties, [name]: value },
      },
    }));
  };
  const updateProperties = (rows: PropertyRow[]) => {
    setPropertyRows(rows);
    setFormData((current) => ({
      ...current,
      properties: Object.fromEntries(
        rows.filter((row) => row.key.trim()).map((row) => [row.key.trim(), row.value]),
      ),
    }));
  };
  const handleAddProperty = () => {
    const id = ++propertyIdRef.current;
    updateProperties([...propertyRows, { id, key: '', value: '' }]);
  };
  const handlePropertyChange = (id: number, field: 'key' | 'value', value: string) => {
    updateProperties(propertyRows.map((row) => (row.id === id ? { ...row, [field]: value } : row)));
  };
  const handlePropertyBlur = (id: number) => {
    setTouchedProperties((current) => new Set(current).add(id));
  };
  const handleRemoveProperty = (id: number) => {
    updateProperties(propertyRows.filter((row) => row.id !== id));
    setTouchedProperties((current) => {
      const next = new Set(current);
      next.delete(id);
      return next;
    });
  };
  const handleVerify = async () => {
    if (
      !enableCredentialVerification ||
      !canVerifyConnection ||
      !verifyAccessLoaded ||
      !selectedConnectionType ||
      !hasValidConfiguration
    ) {
      return;
    }
    verificationAbortRef.current?.abort();
    const requestId = ++verificationRequestRef.current;
    const abortController = new AbortController();
    verificationAbortRef.current = abortController;
    setIsVerifying(true);
    setIsVerified(false);
    setVerificationError(undefined);
    try {
      await testCredentials('')({ signal: abortController.signal }, selectedNamespace, {
        data_connection_type_id: selectedConnectionType.metadata.id,
        credentials: normalizeCredentialProperties(
          selectedConnectionType,
          formData.credentials.properties,
        ),
      });
      if (requestId !== verificationRequestRef.current || abortController.signal.aborted) {
        return;
      }
      setIsVerified(true);
    } catch (error) {
      if (
        requestId !== verificationRequestRef.current ||
        abortController.signal.aborted ||
        (error instanceof Error && error.name === 'AbortError')
      ) {
        return;
      }
      setVerificationError(
        error instanceof Error ? error : new Error('Unable to verify connection'),
      );
    } finally {
      if (requestId === verificationRequestRef.current) {
        setIsVerifying(false);
      }
    }
  };
  const resetForm = React.useCallback(() => {
    const initialPropertyRows = createPropertyRows(initialFormData.properties);
    setFormData(initialFormData);
    setIsOpenSessionReady(false);
    setHasResolvedSessionStartIndex(false);
    setSessionStartIndex(1);
    setSelectedNamespace(namespace);
    setIsSubmitting(false);
    resendFieldsRef.current = new Set();
    invalidateVerification();
    setPropertyRows(initialPropertyRows);
    setTouchedProperties(new Set());
    propertyIdRef.current = initialPropertyRows.length;
  }, [invalidateVerification, namespace, initialFormData]);
  const handleClose = React.useCallback(
    (cancelMethod: DataConnectHubCancelMethod) => {
      if (!isSubmitting) {
        if (!isEditing) {
          const tagCount = Object.keys(formData.properties).length;
          fireDataConnectHubTrackEvent(trackEvent, {
            eventName: DATA_CONNECT_HUB_EVENT_NAMES.createCanceled,
            properties: {
              cancelMethod,
              abandonStep: getCreateConnectionAbandonStep(activeStepIndex),
              project: selectedNamespace,
              connectionTypeProvider: selectedConnectionType
                ? getConnectionTypeProvider(selectedConnectionType)
                : undefined,
            },
          });
          fireDataConnectHubTrackEvent(trackEvent, {
            eventName: DATA_CONNECT_HUB_EVENT_NAMES.connectionCreated,
            properties: {
              outcome: TrackingOutcome.cancel,
              connectionTypeProvider: selectedConnectionType
                ? getConnectionTypeProvider(selectedConnectionType)
                : undefined,
              hasTags: tagCount > 0,
              tagCount,
              project: selectedNamespace,
            },
          });
        }
        resetForm();
        onClose('cancelled');
      }
    },
    [
      activeStepIndex,
      formData.properties,
      isSubmitting,
      isEditing,
      onClose,
      resetForm,
      selectedConnectionType,
      selectedNamespace,
      trackEvent,
    ],
  );
  const requestClose = React.useCallback(
    (cancelMethod: DataConnectHubCancelMethod) => {
      if (!isSubmitting) {
        if (!isFormDirty) {
          handleClose(cancelMethod);
          return;
        }
        setIsDiscardModalOpen(true);
        setDiscardModalCancelMethod(cancelMethod);
      }
    },
    [handleClose, isSubmitting, isFormDirty],
  );
  const handleTearsheetEscape = React.useCallback(() => {
    if (!isDiscardModalOpen) {
      requestClose('esc');
    }
  }, [isDiscardModalOpen, requestClose]);
  const handleDiscard = React.useCallback(() => {
    setIsDiscardModalOpen(false);
    handleClose(discardModalCancelMethod);
  }, [handleClose, discardModalCancelMethod]);

  const handleSubmit = React.useCallback(async () => {
    if (!hasValidConfiguration) {
      return;
    }

    const creationOpenSession = openSessionRef.current;

    if (isEditing) {
      if (!onUpdate || !connectionId) {
        resetForm();
        onClose('updated');
        return;
      }
      setIsSubmitting(true);
      const submittedFields = new Set<keyof UpdateConnectionRequest>();
      const shouldResend = (field: keyof UpdateConnectionRequest) =>
        resendFieldsRef.current.has(field);
      try {
        const updateRequest: UpdateConnectionRequest = {};
        if (shouldResend('name') || formData.name !== baselineFormData.name) {
          updateRequest.name = formData.name;
          submittedFields.add('name');
        }
        if (
          shouldResend('description') ||
          (formData.description ?? null) !== (baselineFormData.description ?? null)
        ) {
          updateRequest.description = formData.description ?? null;
          submittedFields.add('description');
        }
        if (
          shouldResend('properties') ||
          !arePropertyValuesEqual(formData.properties, baselineFormData.properties)
        ) {
          updateRequest.properties = formData.properties;
          submittedFields.add('properties');
        }
        if (
          shouldResend('credentials') ||
          !arePropertyValuesEqual(
            formData.credentials.properties,
            baselineFormData.credentials.properties,
          )
        ) {
          updateRequest.credentials = normalizeCredentialProperties(
            selectedConnectionType,
            formData.credentials.properties,
          );
          submittedFields.add('credentials');
        }
        const updatedConnection = await onUpdate(updateRequest, selectedNamespace, connectionId);
        if (openSessionRef.current !== creationOpenSession) {
          return;
        }
        resendFieldsRef.current = new Set();
        const connectionName = updatedConnection?.resource.name ?? formData.name;
        notification.success(
          'Connection updated',
          `"${connectionName}" was updated.`,
          isEmbedded || !updatedConnection
            ? undefined
            : {
                linkLabel: 'View connection details',
                linkUrl: connectionDetailsRoute(updatedConnection.metadata.id, selectedNamespace),
              },
        );
        resetForm();
        onClose('updated');
      } catch (error) {
        if (openSessionRef.current !== creationOpenSession) {
          return;
        }
        if (submittedFields.size > 0) {
          // The backend may have committed some fields before returning an
          // error, and rollback is best effort. Resend the fields from the
          // failed submission on retry so the UI cannot report success over
          // uncertain persisted state.
          resendFieldsRef.current = submittedFields;
        }
        notification.error(
          'Unable to update connection',
          error instanceof Error ? error.message : 'Unable to update connection',
        );
      } finally {
        if (openSessionRef.current === creationOpenSession) {
          setIsSubmitting(false);
        }
      }
      return;
    }

    if (!onCreate) {
      fireDataConnectHubTrackEvent(trackEvent, {
        eventName: DATA_CONNECT_HUB_EVENT_NAMES.connectionCreated,
        properties: {
          outcome: TrackingOutcome.submit,
          success: true,
          connectionTypeProvider: selectedConnectionType
            ? getConnectionTypeProvider(selectedConnectionType)
            : undefined,
          hasTags: Object.keys(formData.properties).length > 0,
          tagCount: Object.keys(formData.properties).length,
          project: selectedNamespace,
        },
      });
      resetForm();
      onClose('created');
      return;
    }

    setIsSubmitting(true);
    try {
      const createdConnection = await onCreate(
        {
          ...formData,
          credentials: {
            ...formData.credentials,
            properties: normalizeCredentialProperties(
              selectedConnectionType,
              formData.credentials.properties,
            ),
          },
        },
        selectedNamespace,
      );
      if (openSessionRef.current !== creationOpenSession) {
        return;
      }
      const connectionName = createdConnection?.resource.name ?? formData.name;
      const projectName = selectedNamespaceDisplayName ?? selectedNamespace;
      const projectHomePath = isEmbedded ? undefined : projectHomeRoute(selectedNamespace);
      const tagCount = Object.keys(formData.properties).length;
      fireDataConnectHubTrackEvent(trackEvent, {
        eventName: DATA_CONNECT_HUB_EVENT_NAMES.connectionCreated,
        properties: {
          outcome: TrackingOutcome.submit,
          success: true,
          connectionTypeProvider: selectedConnectionType
            ? getConnectionTypeProvider(selectedConnectionType)
            : undefined,
          hasTags: tagCount > 0,
          tagCount,
          project: selectedNamespace,
        },
      });
      notification.success(
        'Connection created',
        <>
          "{connectionName}" was created in{' '}
          {isEmbedded ? (
            projectName
          ) : projectHomePath ? (
            <Button
              component={(linkProps) => <Link {...linkProps} to={projectHomePath} />}
              variant="link"
              isInline
            >
              {projectName}
            </Button>
          ) : (
            projectName
          )}
        </>,
        isEmbedded || !createdConnection
          ? undefined
          : {
              linkLabel: 'View connection details',
              linkUrl: connectionDetailsRoute(createdConnection.metadata.id, selectedNamespace),
            },
      );
      resetForm();
      onClose('created');
    } catch (error) {
      if (openSessionRef.current !== creationOpenSession) {
        return;
      }
      const creationError =
        error instanceof Error ? error : new Error('Unable to create connection');
      const tagCount = Object.keys(formData.properties).length;
      fireDataConnectHubTrackEvent(trackEvent, {
        eventName: DATA_CONNECT_HUB_EVENT_NAMES.connectionCreated,
        properties: {
          outcome: TrackingOutcome.submit,
          success: false,
          error: getConnectionCreationErrorCategory(error),
          connectionTypeProvider: selectedConnectionType
            ? getConnectionTypeProvider(selectedConnectionType)
            : undefined,
          hasTags: tagCount > 0,
          tagCount,
          project: selectedNamespace,
        },
      });
      notification.error('Unable to create connection', creationError.message);
    } finally {
      if (openSessionRef.current === creationOpenSession) {
        setIsSubmitting(false);
      }
    }
  }, [
    baselineFormData,
    connectionId,
    formData,
    hasValidConfiguration,
    isEditing,
    isEmbedded,
    notification,
    onClose,
    onCreate,
    onUpdate,
    resetForm,
    selectedConnectionType,
    selectedNamespace,
    selectedNamespaceDisplayName,
    trackEvent,
  ]);

  return isOpen ? (
    <>
      <Tearsheet
        stackLevel={tearsheetStackLevel}
        isOpen
        onEscapePress={handleTearsheetEscape}
        id="create-connection-tearsheet-modal"
        aria-labelledby="create-connection-wizard-title"
        data-testid="create-connection-tearsheet"
        modalProps={{ disableFocusTrap: isDiscardModalOpen }}
      >
        <Wizard
          key={startIndex}
          startIndex={startIndex}
          onStepChange={(_event, currentStep) => setActiveStepIndex(currentStep.index)}
          onClose={() => requestClose('close_x')}
          header={
            <WizardHeader
              title={isEditing ? 'Edit connection' : 'Create connection'}
              description={
                isEditing
                  ? 'Update your connection configuration.'
                  : 'Configure a connection to an external resource.'
              }
              titleId="create-connection-wizard-title"
              onClose={() => requestClose('close_x')}
              closeButtonAriaLabel="Close wizard"
            />
          }
          footer={
            <CreateConnectionWizardFooter
              onSubmit={handleSubmit}
              onCancel={() => requestClose('cancel_button')}
              isSubmitting={isSubmitting}
              hasSelectedConnectionType={hasSelectedConnectionType}
              hasValidDetails={hasValidDetailsWithProperties}
              hasValidConfiguration={hasValidConfiguration}
              hasChanges={hasFormChanges}
              submitLabel={isEditing ? 'Save' : 'Create connection'}
              submitTestId={isEditing ? 'save-connection-submit' : 'create-connection-submit'}
            />
          }
        >
          <WizardStep
            name="Connection type"
            id="connection-type-step"
            isHidden={isEditing || (hasSingleConnectionType && hasSelectedConnectionType)}
          >
            <ConnectionTypeStep
              connectionTypes={connectionTypes}
              connectionTypesLoaded={connectionTypesLoaded}
              connectionTypesError={connectionTypesError}
              selectedConnectionTypeId={formData.data_connection_type_id}
              onConnectionTypeChange={(connectionType) =>
                handleConnectionTypeChange(connectionType.metadata.id)
              }
            />
          </WizardStep>
          <WizardStep
            name="Connection details"
            id="connection-details-step"
            isDisabled={!hasSelectedConnectionType && !unavailableEditConnectionTypeId}
          >
            <ConnectionDetailsStep
              namespaces={availableNamespaces}
              selectedNamespace={selectedNamespace}
              connectionName={formData.name}
              description={formData.description ?? ''}
              hasNameConflict={hasNameConflict}
              properties={propertyRows}
              propertyErrors={propertyErrors}
              touchedProperties={touchedProperties}
              namespacesLoaded={hasNamespacesReady}
              namespacesError={projectLoadError}
              isNamespaceSelectable={isEditing ? false : isNamespaceSelectable}
              nameConflictMessage={nameConflictMessage}
              connectionTypeWarning={connectionTypeWarning}
              unavailableConnectionTypeId={unavailableEditConnectionTypeId}
              onNamespaceChange={handleNamespaceChange}
              onConnectionNameChange={handleConnectionNameChange}
              onDescriptionChange={handleDescriptionChange}
              onDescriptionBlur={handleDescriptionBlur}
              onPropertyAdd={handleAddProperty}
              onPropertyChange={handlePropertyChange}
              onPropertyBlur={handlePropertyBlur}
              onPropertyRemove={handleRemoveProperty}
            />
          </WizardStep>
          <WizardStep
            name="Configuration"
            id="configuration-step"
            isDisabled={!hasValidDetailsWithProperties}
          >
            <ConfigurationStep
              connectionType={selectedConnectionType}
              canVerifyConnection={canVerifyConnection}
              verifyAccessLoaded={verifyAccessLoaded}
              credentials={formData.credentials.properties}
              onCredentialChange={handleCredentialChange}
              onVerify={() => void handleVerify()}
              isVerifying={isVerifying}
              isVerified={isVerified}
              verificationError={verificationError}
            />
          </WizardStep>
          <WizardStep name="Review" id="review-step" isDisabled={!hasValidConfiguration}>
            <ReviewStep
              name={formData.name}
              description={formData.description}
              namespace={selectedNamespace}
              connectionType={selectedConnectionType}
              credentials={formData.credentials.properties}
              properties={formData.properties}
            />
          </WizardStep>
        </Wizard>
      </Tearsheet>
      {isDiscardModalOpen ? (
        <Modal
          isOpen
          variant={ModalVariant.small}
          aria-label="Discard unsaved changes?"
          elementToFocus='[data-testid="discard-connection-changes-button"]'
          onClose={() => setIsDiscardModalOpen(false)}
          appendTo={() =>
            document.getElementById('create-connection-tearsheet-modal') ?? document.body
          }
          data-testid="discard-connection-changes-modal"
        >
          <ModalHeader title="Discard unsaved changes?" />
          <ModalBody>
            Your changes on this page are not saved yet. Discard your changes and leave this page,
            or cancel to continue editing.
          </ModalBody>
          <ModalFooter>
            <DashboardModalFooter
              submitLabel="Discard"
              onSubmit={handleDiscard}
              onCancel={() => setIsDiscardModalOpen(false)}
              submitButtonTestId="discard-connection-changes-button"
              cancelButtonTestId="cancel-connection-changes-button"
            />
          </ModalFooter>
        </Modal>
      ) : null}
    </>
  ) : null;
};

export default CreateConnectionWizard;
