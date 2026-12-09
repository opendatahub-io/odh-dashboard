import React from 'react';
import {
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
import { SimpleSelectOption } from 'mod-arch-shared/dist/components/SimpleSelect';
import McpGatewayDocsLink from '~/odh/components/McpGatewayDocsLink';
import {
  findGateway,
  getBlockedGatewayText,
  getGatewayKey,
  getGatewayOptionDescription,
  isGatewaySetupMissing,
  MCP_GATEWAY_CHECKING_TEXT,
  MCP_GATEWAY_SELECTION_LOST_TEXT,
  MCP_LISTENER_SELECTION_LOST_TEXT,
  McpGatewaySelection,
  McpGatewayState,
} from '~/odh/utils/mcpGatewaySelection';

type McpGatewayFieldProps = {
  state: McpGatewayState;
  isProjectFixed?: boolean;
  onSelect: (selection: McpGatewaySelection) => void;
};

const GATEWAY_LABEL = 'MCP gateway';
const LISTENER_LABEL = 'Listener';
const GATEWAY_FIELD_ID = 'mcp-deploy-gateway';
const GATEWAY_HELPER_ID = 'mcp-deploy-gateway-helper';
const LISTENER_FIELD_ID = 'mcp-deploy-gateway-listener';
const LISTENER_HELPER_ID = 'mcp-deploy-gateway-listener-helper';

// A disabled toggle greys its status icon; a colored Icon keeps the status visible.
const SUCCESS_STATUS_ICON = (
  <Icon status="success" data-testid="mcp-deploy-gateway-selected-icon">
    <CheckCircleIcon />
  </Icon>
);
const DANGER_STATUS_ICON = (
  <Icon status="danger">
    <ExclamationCircleIcon />
  </Icon>
);

const ignoreChange = (): void => undefined;

// SimpleSelect selects a lone option by itself, which must not happen after a loss.
const CHOOSE_AGAIN_KEY = 'mcp-deploy-choose-again';
const withChooseAgainOption = (
  options: SimpleSelectOption[],
  label: string,
  isChosen: boolean,
): SimpleSelectOption[] =>
  options.length === 1 && !isChosen
    ? [{ key: CHOOSE_AGAIN_KEY, label, isPlaceholder: true, isDisabled: true }, ...options]
    : options;

type FieldMessage = {
  variant: 'error' | 'warning';
  testId: string;
  text: string;
};

type FieldHelperTextProps = {
  id: string;
  message?: FieldMessage;
};

// Not a live region: the deploy modal announces these messages from one that it keeps mounted.
const FieldHelperText: React.FC<FieldHelperTextProps> = ({ id, message }) =>
  message ? (
    <FormHelperText>
      <HelperText>
        <HelperTextItem id={id} variant={message.variant} data-testid={message.testId}>
          {message.text}
        </HelperTextItem>
      </HelperText>
    </FormHelperText>
  ) : null;

type GatewayFormGroupProps = React.PropsWithChildren<{
  message?: FieldMessage;
  footer?: React.ReactNode;
}>;

const GatewayFormGroup: React.FC<GatewayFormGroupProps> = ({ message, footer, children }) => (
  <FormGroup
    label={GATEWAY_LABEL}
    isRequired
    fieldId={GATEWAY_FIELD_ID}
    labelHelp={
      <FieldGroupHelpLabelIcon content="The MCP server is registered with this MCP gateway. Deploying it requires at least one MCP gateway on this cluster." />
    }
    data-testid="mcp-deploy-gateway-group"
  >
    <Stack hasGutter>
      <StackItem>
        {children}
        <FieldHelperText id={GATEWAY_HELPER_ID} message={message} />
      </StackItem>
      {footer ? <StackItem>{footer}</StackItem> : null}
    </Stack>
  </FormGroup>
);

const McpGatewayField: React.FC<McpGatewayFieldProps> = ({ state, isProjectFixed, onSelect }) => {
  if (state.type === 'not-applicable' || (state.type === 'checking' && !state.isGatewayExpected)) {
    return null;
  }

  // Each state's select has its own key, so one left open is not carried into the next state.
  // The label replaces a toggle's text as its name, so a value or status it shows goes into it.
  if (state.type === 'checking') {
    return (
      <GatewayFormGroup>
        <SimpleSelect
          key="checking"
          isFullWidth
          isDisabled
          dataTestId="mcp-deploy-gateway-checking"
          placeholder={MCP_GATEWAY_CHECKING_TEXT}
          toggleProps={{
            id: GATEWAY_FIELD_ID,
            'aria-label': `${GATEWAY_LABEL}, ${MCP_GATEWAY_CHECKING_TEXT}`,
          }}
          onChange={ignoreChange}
        />
      </GatewayFormGroup>
    );
  }

  if (state.type === 'blocked') {
    const text = getBlockedGatewayText(state.reason, !!isProjectFixed);
    return (
      <GatewayFormGroup
        message={{ variant: 'error', testId: 'mcp-deploy-gateway-helper-text', text: text.helper }}
        footer={isGatewaySetupMissing(state.reason) ? <McpGatewayDocsLink /> : undefined}
      >
        <SimpleSelect
          key="blocked"
          isFullWidth
          isDisabled
          dataTestId={`mcp-deploy-gateway-${state.reason.type}`}
          placeholder={text.value}
          toggleProps={{
            id: GATEWAY_FIELD_ID,
            'aria-label': `${GATEWAY_LABEL}, ${text.value}`,
            status: 'danger',
            statusIcon: DANGER_STATUS_ICON,
            'aria-describedby': GATEWAY_HELPER_ID,
          }}
          onChange={ignoreChange}
        />
      </GatewayFormGroup>
    );
  }

  const { gateways, selection, lost } = state;
  const selectedGateway = findGateway(gateways, selection);
  const listeners = selectedGateway?.gateway.listeners ?? [];
  const isOnlyGatewaySelected = gateways.length === 1 && !!selectedGateway;

  return (
    <>
      <GatewayFormGroup
        message={
          lost === 'gateway'
            ? {
                variant: 'warning',
                testId: 'mcp-deploy-gateway-lost',
                text: MCP_GATEWAY_SELECTION_LOST_TEXT,
              }
            : undefined
        }
      >
        <SimpleSelect
          key="selectable"
          isFullWidth
          dataTestId="mcp-deploy-gateway-select"
          placeholder="Select a gateway"
          toggleProps={{
            id: GATEWAY_FIELD_ID,
            'aria-label': selectedGateway
              ? `${GATEWAY_LABEL}, ${selectedGateway.gateway.name}`
              : GATEWAY_LABEL,
            ...(isOnlyGatewaySelected
              ? { status: 'success', statusIcon: SUCCESS_STATUS_ICON }
              : {}),
            ...(lost === 'gateway' ? { 'aria-describedby': GATEWAY_HELPER_ID } : {}),
          }}
          value={selectedGateway ? getGatewayKey(selectedGateway) : undefined}
          options={withChooseAgainOption(
            gateways.map((gateway) => ({
              key: getGatewayKey(gateway),
              label: gateway.gateway.name,
              description: getGatewayOptionDescription(gateway),
              dataTestId: `mcp-deploy-gateway-option-${gateway.extensionNamespace}-${gateway.extensionName}`,
            })),
            'Select a gateway',
            !!selectedGateway,
          )}
          onChange={(key, isPlaceholder) => {
            // The select reports its only option every time it mounts.
            if (isPlaceholder || (selectedGateway && getGatewayKey(selectedGateway) === key)) {
              return;
            }
            const gateway = gateways.find((g) => getGatewayKey(g) === key);
            if (gateway) {
              onSelect({
                extensionName: gateway.extensionName,
                extensionNamespace: gateway.extensionNamespace,
              });
            }
          }}
          popperProps={{ direction: 'down' }}
        />
      </GatewayFormGroup>
      <FormGroup
        label={LISTENER_LABEL}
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
          placeholder={selectedGateway ? 'Select a listener' : 'Select a gateway first'}
          toggleProps={{
            id: LISTENER_FIELD_ID,
            'aria-label': selection?.listener
              ? `${LISTENER_LABEL}, ${selection.listener}`
              : LISTENER_LABEL,
            ...(lost === 'listener' ? { 'aria-describedby': LISTENER_HELPER_ID } : {}),
          }}
          value={selection?.listener}
          options={withChooseAgainOption(
            listeners.map((listener) => ({
              key: listener.name,
              label: listener.name,
              description: listener.hostname,
              dataTestId: `mcp-deploy-listener-option-${listener.name}`,
            })),
            'Select a listener',
            !!selection?.listener,
          )}
          onChange={(key, isPlaceholder) => {
            if (selectedGateway && !isPlaceholder && key !== selection?.listener) {
              onSelect({
                extensionName: selectedGateway.extensionName,
                extensionNamespace: selectedGateway.extensionNamespace,
                listener: key,
              });
            }
          }}
          popperProps={{ direction: 'down' }}
        />
        <FieldHelperText
          id={LISTENER_HELPER_ID}
          message={
            lost === 'listener'
              ? {
                  variant: 'warning',
                  testId: 'mcp-deploy-listener-lost',
                  text: MCP_LISTENER_SELECTION_LOST_TEXT,
                }
              : undefined
          }
        />
      </FormGroup>
    </>
  );
};

export default McpGatewayField;
