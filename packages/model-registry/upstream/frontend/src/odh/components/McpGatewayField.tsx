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

const NO_OPTIONS: SimpleSelectOption[] = [];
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

type FieldHelperTextProps = {
  id: string;
  variant: 'error' | 'warning';
  testId: string;
  children: React.ReactNode;
};

const FieldHelperText: React.FC<FieldHelperTextProps> = ({ id, variant, testId, children }) => (
  <FormHelperText>
    <HelperText>
      <HelperTextItem id={id} variant={variant} data-testid={testId}>
        {children}
      </HelperTextItem>
    </HelperText>
  </FormHelperText>
);

const GatewayFormGroup: React.FC<React.PropsWithChildren> = ({ children }) => (
  <FormGroup
    label="MCP gateway"
    isRequired
    fieldId={GATEWAY_FIELD_ID}
    labelHelp={
      <FieldGroupHelpLabelIcon content="The MCP server is registered with this MCP gateway. Deploying it requires at least one MCP gateway on this cluster." />
    }
    data-testid="mcp-deploy-gateway-group"
  >
    {children}
  </FormGroup>
);

const McpGatewayField: React.FC<McpGatewayFieldProps> = ({ state, isProjectFixed, onSelect }) => {
  if (state.type === 'not-applicable' || (state.type === 'checking' && !state.isGatewayExpected)) {
    return null;
  }

  if (state.type === 'checking') {
    return (
      <GatewayFormGroup>
        <SimpleSelect
          isFullWidth
          isDisabled
          dataTestId="mcp-deploy-gateway-checking"
          placeholder={MCP_GATEWAY_CHECKING_TEXT}
          toggleProps={{ id: GATEWAY_FIELD_ID }}
          options={NO_OPTIONS}
          onChange={ignoreChange}
        />
      </GatewayFormGroup>
    );
  }

  if (state.type === 'blocked') {
    const text = getBlockedGatewayText(state.reason, !!isProjectFixed);
    return (
      <GatewayFormGroup>
        <Stack hasGutter>
          <StackItem>
            <SimpleSelect
              isFullWidth
              isDisabled
              dataTestId={`mcp-deploy-gateway-${state.reason.type}`}
              placeholder={text.value}
              toggleProps={{
                id: GATEWAY_FIELD_ID,
                status: 'danger',
                statusIcon: DANGER_STATUS_ICON,
                'aria-describedby': GATEWAY_HELPER_ID,
              }}
              options={NO_OPTIONS}
              onChange={ignoreChange}
            />
            <FieldHelperText
              id={GATEWAY_HELPER_ID}
              variant="error"
              testId="mcp-deploy-gateway-helper-text"
            >
              {text.helper}
            </FieldHelperText>
          </StackItem>
          {state.reason.type === 'unavailable' ? (
            <StackItem>
              <McpGatewayDocsLink />
            </StackItem>
          ) : null}
        </Stack>
      </GatewayFormGroup>
    );
  }

  const { gateways, selection, lost } = state;
  const selectedGateway = findGateway(gateways, selection);
  const listeners = selectedGateway?.gateway.listeners ?? [];
  const isOnlyGatewaySelected = gateways.length === 1 && !!selectedGateway;

  return (
    <>
      <GatewayFormGroup>
        <SimpleSelect
          isFullWidth
          dataTestId="mcp-deploy-gateway-select"
          placeholder="Select a gateway"
          toggleProps={{
            id: GATEWAY_FIELD_ID,
            ...(isOnlyGatewaySelected
              ? { status: 'success', statusIcon: SUCCESS_STATUS_ICON }
              : {}),
            ...(lost === 'gateway' ? { 'aria-describedby': GATEWAY_HELPER_ID } : {}),
          }}
          value={selectedGateway ? getGatewayKey(selectedGateway) : undefined}
          toggleLabel={selectedGateway?.gateway.name}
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
        {lost === 'gateway' ? (
          <FieldHelperText
            id={GATEWAY_HELPER_ID}
            variant="warning"
            testId="mcp-deploy-gateway-lost"
          >
            {MCP_GATEWAY_SELECTION_LOST_TEXT}
          </FieldHelperText>
        ) : null}
      </GatewayFormGroup>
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
          placeholder={selectedGateway ? 'Select a listener' : 'Select a gateway first'}
          toggleProps={{
            id: LISTENER_FIELD_ID,
            ...(lost === 'listener' ? { 'aria-describedby': LISTENER_HELPER_ID } : {}),
          }}
          value={selection?.listener}
          toggleLabel={selection?.listener}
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
        {lost === 'listener' ? (
          <FieldHelperText
            id={LISTENER_HELPER_ID}
            variant="warning"
            testId="mcp-deploy-listener-lost"
          >
            {MCP_LISTENER_SELECTION_LOST_TEXT}
          </FieldHelperText>
        ) : null}
      </FormGroup>
    </>
  );
};

export default McpGatewayField;
