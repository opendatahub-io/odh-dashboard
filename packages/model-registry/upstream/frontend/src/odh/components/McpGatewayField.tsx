import React from 'react';
import {
  Alert,
  AlertActionCloseButton,
  FormGroup,
  FormHelperText,
  HelperText,
  HelperTextItem,
  Icon,
  Stack,
  StackItem,
} from '@patternfly/react-core';
import { CheckCircleIcon, ExclamationCircleIcon } from '@patternfly/react-icons';
import { FieldGroupHelpLabelIcon, SimpleSelect } from 'mod-arch-shared';
import { LazyCodeRefComponent, useExtensions } from '@odh-dashboard/plugin-core';
import McpGatewayDocsLink from '~/odh/components/McpGatewayDocsLink';
import { isMcpDeployGatewayUnavailableActionExtension } from '~/odh/extension-points';
import type { McpServerDeployReadiness } from '~/odh/types/mcpDeploymentTypes';
import {
  findGateway,
  getGatewayKey,
  getGatewayOptionDescription,
  getSelectableListeners,
  getUsableGateways,
  getUnavailableGatewayText,
  MCP_GATEWAY_CHECK_ERROR_HELPER_TEXT,
  MCP_GATEWAY_CHECK_ERROR_TEXT,
  MCP_GATEWAY_FORBIDDEN_HELPER_TEXT,
  MCP_GATEWAY_FORBIDDEN_TEXT,
  MCP_GATEWAY_SELECTION_LOST_TEXT,
  MCP_LISTENER_SELECTION_LOST_TEXT,
  McpGatewayFieldState,
  McpGatewaySelection,
} from '~/odh/utils/mcpGatewaySelection';

type McpGatewayFieldProps = {
  state: McpGatewayFieldState;
  readiness: McpServerDeployReadiness | null;
  selection: McpGatewaySelection | undefined;
  /** The gateway the user chose is no longer available, so the selection was changed. */
  isSelectionLost?: boolean;
  /** The listener the user chose is no longer available on its gateway. */
  isListenerLost?: boolean;
  /** The user has seen that the selection changed and accepts what is selected now. */
  onDismissLost?: () => void;
  onSelect: (selection: McpGatewaySelection) => void;
  namespace: string;
  image: string;
};

const GATEWAY_FIELD_ID = 'mcp-deploy-gateway';

type SelectionLostWarningProps = {
  testId: string;
  text: string;
  onDismiss?: () => void;
};

const SelectionLostWarning: React.FC<SelectionLostWarningProps> = ({ testId, text, onDismiss }) => (
  <FormHelperText>
    <Alert
      variant="warning"
      isInline
      isPlain
      title={text}
      data-testid={testId}
      actionClose={
        onDismiss ? (
          <AlertActionCloseButton
            onClose={onDismiss}
            aria-label="Dismiss the warning"
            data-testid={`${testId}-dismiss`}
          />
        ) : undefined
      }
    />
  </FormHelperText>
);

// A disabled toggle greys its status icon; a colored Icon keeps the status visible.
const SUCCESS_STATUS_ICON = (
  <Icon status="success">
    <CheckCircleIcon />
  </Icon>
);
const DANGER_STATUS_ICON = (
  <Icon status="danger">
    <ExclamationCircleIcon />
  </Icon>
);
const LISTENER_FIELD_ID = 'mcp-deploy-gateway-listener';

/**
 * The MCP gateway and listener fields of the deploy modal, shown for images that require a
 * gateway. Both are selects; one with a single option shows it preselected and disabled.
 */
const McpGatewayField: React.FC<McpGatewayFieldProps> = ({
  state,
  readiness,
  selection,
  isSelectionLost,
  isListenerLost,
  onDismissLost,
  onSelect,
  namespace,
  image,
}) => {
  const unavailableActions = useExtensions(isMcpDeployGatewayUnavailableActionExtension);

  if (state === McpGatewayFieldState.NOT_REQUIRED || state === McpGatewayFieldState.LOADING) {
    return null;
  }

  const gateways = getUsableGateways(readiness);
  const selectedGateway = findGateway(gateways, selection);
  const selectableListeners = selectedGateway ? getSelectableListeners(selectedGateway) : [];

  const renderGatewayControl = () => {
    switch (state) {
      case McpGatewayFieldState.SINGLE:
      case McpGatewayFieldState.MULTIPLE:
        return (
          <SimpleSelect
            isFullWidth
            dataTestId="mcp-deploy-gateway-select"
            placeholder="Select a gateway"
            toggleProps={
              state === McpGatewayFieldState.SINGLE
                ? { id: GATEWAY_FIELD_ID, status: 'success', statusIcon: SUCCESS_STATUS_ICON }
                : { id: GATEWAY_FIELD_ID }
            }
            value={selectedGateway ? getGatewayKey(selectedGateway) : undefined}
            toggleLabel={selectedGateway?.gateway.name}
            options={gateways.map((gateway) => ({
              key: getGatewayKey(gateway),
              label: gateway.gateway.name,
              description: getGatewayOptionDescription(gateway),
              dataTestId: `mcp-deploy-gateway-option-${gateway.name}`,
            }))}
            onChange={(key) => {
              // The select reports its only option again every time it mounts. Only a
              // different gateway is a new choice, which resets the listener.
              if (selectedGateway && getGatewayKey(selectedGateway) === key) {
                return;
              }
              const gateway = gateways.find((g) => getGatewayKey(g) === key);
              if (gateway) {
                onSelect({ extensionName: gateway.name, extensionNamespace: gateway.namespace });
              }
            }}
            popperProps={{ direction: 'down' }}
          />
        );
      default: {
        const text =
          state === McpGatewayFieldState.FORBIDDEN
            ? { value: MCP_GATEWAY_FORBIDDEN_TEXT, helper: MCP_GATEWAY_FORBIDDEN_HELPER_TEXT }
            : state === McpGatewayFieldState.ERROR
              ? { value: MCP_GATEWAY_CHECK_ERROR_TEXT, helper: MCP_GATEWAY_CHECK_ERROR_HELPER_TEXT }
              : getUnavailableGatewayText(readiness?.reason);
        return (
          <>
            <SimpleSelect
              isFullWidth
              isDisabled
              dataTestId="mcp-deploy-gateway-unavailable"
              placeholder={text.value}
              toggleProps={{
                id: GATEWAY_FIELD_ID,
                status: 'danger',
                statusIcon: DANGER_STATUS_ICON,
              }}
              options={[]}
              onChange={() => undefined}
            />
            <FormHelperText>
              <HelperText>
                <HelperTextItem data-testid="mcp-deploy-gateway-helper-text">
                  {text.helper}
                </HelperTextItem>
              </HelperText>
            </FormHelperText>
            {state === McpGatewayFieldState.UNAVAILABLE && (
              <Stack hasGutter className="pf-v6-u-mt-sm">
                <StackItem>
                  <McpGatewayDocsLink />
                </StackItem>
                {unavailableActions.map((extension) => (
                  <StackItem key={extension.properties.id}>
                    <LazyCodeRefComponent
                      component={extension.properties.component}
                      props={{ namespace, image }}
                    />
                  </StackItem>
                ))}
              </Stack>
            )}
          </>
        );
      }
    }
  };

  return (
    <>
      <FormGroup
        label="MCP gateway"
        isRequired
        fieldId={GATEWAY_FIELD_ID}
        labelHelp={
          <FieldGroupHelpLabelIcon content="The MCP server is registered with this MCP gateway. Deploying it requires at least one MCP gateway on the cluster." />
        }
      >
        {renderGatewayControl()}
        {isSelectionLost &&
        (state === McpGatewayFieldState.SINGLE || state === McpGatewayFieldState.MULTIPLE) ? (
          <SelectionLostWarning
            testId="mcp-deploy-gateway-lost"
            text={MCP_GATEWAY_SELECTION_LOST_TEXT}
            onDismiss={onDismissLost}
          />
        ) : null}
      </FormGroup>
      <FormGroup
        label="Listener"
        isRequired
        fieldId={LISTENER_FIELD_ID}
        labelHelp={
          <FieldGroupHelpLabelIcon
            content={
              <span data-testid="mcp-deploy-listener-help">
                The listener on this gateway that the MCP server&apos;s route attaches to. The
                server gets its own hostname under the listener&apos;s domain.
              </span>
            }
          />
        }
        data-testid="mcp-deploy-listener-group"
      >
        <SimpleSelect
          isFullWidth
          isDisabled={!selectedGateway}
          dataTestId="mcp-deploy-listener-select"
          placeholder={
            selectedGateway
              ? 'Select a listener'
              : state === McpGatewayFieldState.MULTIPLE
                ? 'Select a gateway first'
                : 'No listener available'
          }
          toggleProps={{ id: LISTENER_FIELD_ID }}
          value={selection?.listener}
          toggleLabel={selection?.listener}
          options={selectableListeners.map((listener) => ({
            key: listener.name,
            label: listener.name,
            description: listener.hostname,
            dataTestId: `mcp-deploy-listener-option-${listener.name}`,
          }))}
          onChange={(key) => {
            // Like the gateway select, this one reports its only option when it mounts.
            // That is the listener already in use, not a choice the user made.
            if (selectedGateway && key !== selection?.listener) {
              onSelect({
                extensionName: selectedGateway.name,
                extensionNamespace: selectedGateway.namespace,
                listener: key,
              });
            }
          }}
          popperProps={{ direction: 'down' }}
        />
        {isListenerLost && selectedGateway ? (
          <SelectionLostWarning
            testId="mcp-deploy-listener-lost"
            text={MCP_LISTENER_SELECTION_LOST_TEXT}
            onDismiss={onDismissLost}
          />
        ) : null}
      </FormGroup>
    </>
  );
};

export default McpGatewayField;
