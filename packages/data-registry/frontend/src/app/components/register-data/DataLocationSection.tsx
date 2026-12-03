import React from 'react';
import {
  Alert,
  FormGroup,
  FormSection,
  Flex,
  FlexItem,
  TextInput,
  Select,
  SelectOption,
  SelectList,
  MenuToggle,
  MenuToggleElement,
  Content,
  Spinner,
} from '@patternfly/react-core';
import { Controller, useFormContext } from 'react-hook-form';
import { RegisterDataFormData } from '~/app/schemas/registerData.schema';
import { ConnectionModel, ConnectionRef, ConnectionWarning } from '~/app/types';
import { EditAssetFormData } from '~/app/schemas/editAsset.schema';
import { useDataRegistryTrackEvent } from '~/app/hooks/useDataRegistryTrackEvent';
import { DATA_REGISTRY_EVENT_NAMES } from '~/app/utilities/tracking';
import {
  CONNECTION_UNAVAILABLE_LABEL,
  getConnectionDisplayName,
  getConnectionKey,
  shouldDisplayConnectionWarning,
} from '~/app/utilities/connectionUtils';
import styles from './RegistrationForm.module.scss';

type DataLocationSectionProps = {
  project?: string;
  connections?: ConnectionModel[];
  connectionDisplayData?: ConnectionModel[];
  connectionAction?: React.ReactNode;
  connectionsLoaded?: boolean;
  connectionsError?: Error;
  connectionWarnings?: ConnectionWarning[];
  showDchFallbackWarning?: boolean;
  showRhaiLookupWarning?: boolean;
  currentConnection?: ConnectionRef | null;
  pathLabel?: string;
  isConnectionDisabled?: boolean;
};

const DataLocationSection: React.FC<DataLocationSectionProps> = (props) => {
  const {
    project,
    connections = [],
    connectionDisplayData,
    connectionAction,
    connectionsLoaded = true,
    connectionsError,
    connectionWarnings = [],
    showDchFallbackWarning,
    showRhaiLookupWarning,
    currentConnection,
    pathLabel = 'Path',
    isConnectionDisabled = false,
  } = props;
  const { control } = useFormContext<RegisterDataFormData | EditAssetFormData>();
  const trackEvent = useDataRegistryTrackEvent();
  const [isConnectionOpen, setIsConnectionOpen] = React.useState(false);
  const displayConnections = connectionDisplayData ?? connections;
  const showFallbackWarning = showDchFallbackWarning ?? currentConnection?.type === 'dch';
  const showRhaiWarning = showRhaiLookupWarning ?? currentConnection?.type === 'secret';
  const connectionsResolved = connectionsLoaded && !connectionsError;
  const currentConnectionUnavailable =
    !!currentConnection &&
    connectionsResolved &&
    !displayConnections.some(
      (connection) => getConnectionKey(connection) === getConnectionKey(currentConnection),
    );

  const getToggleLabel = (value: string): string => {
    if (!value) {
      return 'Select a connection';
    }
    const match = displayConnections.find((connection) => getConnectionKey(connection) === value);
    const current =
      currentConnection && getConnectionKey(currentConnection) === value
        ? currentConnection
        : undefined;
    return getConnectionDisplayName(
      current || match || value,
      displayConnections,
      connectionsLoaded,
      connectionsError,
    );
  };

  return (
    <FormSection title="Asset location" titleElement="h2" className={styles.assetLocationSection}>
      <Content component="p">Specify where the data is stored within a connection.</Content>

      {connectionsError ? (
        <Alert
          variant="warning"
          isInline
          title="Unable to load connections"
          data-testid="connections-error"
        >
          {connectionsError.message}
        </Alert>
      ) : null}

      {connectionWarnings
        .filter((warning) =>
          shouldDisplayConnectionWarning(warning, showFallbackWarning, showRhaiWarning),
        )
        .map((warning) => (
          <Alert
            key={warning.code}
            variant="warning"
            isInline
            title={warning.message}
            data-testid="connections-warning"
          />
        ))}
      {currentConnectionUnavailable ? (
        <Alert
          variant="warning"
          isInline
          title={CONNECTION_UNAVAILABLE_LABEL}
          data-testid="connection-unavailable-warning"
        >
          This saved connection is currently unavailable. You can keep this reference or select
          another connection.
        </Alert>
      ) : null}
      <Controller
        name="connection"
        control={control}
        render={({ field }) => (
          <FormGroup
            label="Connection"
            fieldId="data-connection"
            isStack
            className={`${styles.describedGroup} ${styles.connectionGroup}`}
          >
            <Content component="p">
              Select the connection in this project where the data is located.
            </Content>
            <Flex
              className={styles.connectionInputRow}
              alignItems={{ default: 'alignItemsCenter' }}
            >
              <FlexItem className={styles.connectionSelect}>
                <Select
                  isOpen={isConnectionOpen}
                  selected={field.value}
                  onSelect={(_event, value) => {
                    const selectedConnection = String(value);
                    if (project && selectedConnection && selectedConnection !== field.value) {
                      trackEvent({
                        eventName: DATA_REGISTRY_EVENT_NAMES.connectionSelected,
                        properties: { project },
                      });
                    }
                    field.onChange(selectedConnection);
                    setIsConnectionOpen(false);
                  }}
                  onOpenChange={setIsConnectionOpen}
                  toggle={(toggleRef: React.Ref<MenuToggleElement>) => (
                    <MenuToggle
                      ref={toggleRef}
                      onClick={() => setIsConnectionOpen((prev) => !prev)}
                      isExpanded={isConnectionOpen}
                      isFullWidth
                      isDisabled={!connectionsLoaded || !!connectionsError || isConnectionDisabled}
                      className={styles.connectionToggle}
                      data-testid="data-connection-toggle"
                    >
                      {!connectionsLoaded && !connectionsError && !field.value ? (
                        <Spinner size="sm" />
                      ) : (
                        getToggleLabel(field.value)
                      )}
                    </MenuToggle>
                  )}
                >
                  <SelectList>
                    {currentConnectionUnavailable ? (
                      <SelectOption value={getConnectionKey(currentConnection)}>
                        {CONNECTION_UNAVAILABLE_LABEL}
                      </SelectOption>
                    ) : null}
                    {connections.length === 0 ? (
                      <SelectOption value="" isDisabled>
                        No connections available
                      </SelectOption>
                    ) : (
                      connections.map((connection) => (
                        <SelectOption
                          key={getConnectionKey(connection)}
                          value={getConnectionKey(connection)}
                          description={connection.connectionType}
                          data-testid={`connection-option-${getConnectionKey(connection)}`}
                        >
                          {getConnectionDisplayName(
                            connection,
                            displayConnections,
                            connectionsLoaded,
                            connectionsError,
                          )}
                        </SelectOption>
                      ))
                    )}
                  </SelectList>
                </Select>
              </FlexItem>
              {connectionAction ? <FlexItem>{connectionAction}</FlexItem> : null}
            </Flex>
          </FormGroup>
        )}
      />

      <Controller
        name="path"
        control={control}
        render={({ field }) => (
          <FormGroup label={pathLabel} fieldId="data-path">
            <TextInput id="data-path" {...field} data-testid="data-path-input" />
          </FormGroup>
        )}
      />
    </FormSection>
  );
};

export default DataLocationSection;
