import React from 'react';
import {
  FormGroup,
  FormHelperText,
  HelperText,
  HelperTextItem,
  Stack,
  StackItem,
  TextInput,
} from '@patternfly/react-core';
import { FieldGroupHelpLabelIcon, SimpleSelect } from 'mod-arch-shared';
import { LazyCodeRefComponent, useExtensions } from '@odh-dashboard/plugin-core';
import McpGatewayDocsLink from '~/odh/components/McpGatewayDocsLink';
import { isMcpDeployGatewayUnavailableActionExtension } from '~/odh/extension-points';
import type { McpServerDeployReadiness } from '~/odh/types/mcpDeploymentTypes';
import {
  findGateway,
  getGatewayDisplayName,
  getGatewayKey,
  getGatewayOptionDescription,
  getListenerOptionDescription,
  getSelectableListeners,
  getUnavailableGatewayText,
  MCP_GATEWAY_CHECK_ERROR_HELPER_TEXT,
  MCP_GATEWAY_CHECK_ERROR_TEXT,
  McpGatewayFieldState,
  McpGatewaySelection,
} from '~/odh/utils/mcpGatewaySelection';

type McpGatewayFieldProps = {
  state: McpGatewayFieldState;
  readiness: McpServerDeployReadiness | null;
  selection: McpGatewaySelection | undefined;
  onSelect: (selection: McpGatewaySelection) => void;
  namespace: string;
  image: string;
};

const GATEWAY_FIELD_ID = 'mcp-deploy-gateway';
const LISTENER_FIELD_ID = 'mcp-deploy-gateway-listener';

/**
 * The MCP gateway field of the deploy modal, shown for images that require a gateway: the
 * only gateway read-only, a gateway select when there are several, and a listener select
 * only when the chosen gateway leaves a real choice of listener.
 */
const McpGatewayField: React.FC<McpGatewayFieldProps> = ({
  state,
  readiness,
  selection,
  onSelect,
  namespace,
  image,
}) => {
  const unavailableActions = useExtensions(isMcpDeployGatewayUnavailableActionExtension);

  if (state === McpGatewayFieldState.NOT_REQUIRED || state === McpGatewayFieldState.LOADING) {
    return null;
  }

  const gateways = readiness?.gateways ?? [];
  const selectedGateway = findGateway(gateways, selection);
  const selectableListeners = selectedGateway ? getSelectableListeners(selectedGateway) : [];

  const renderGatewayControl = () => {
    switch (state) {
      case McpGatewayFieldState.SINGLE:
        return (
          <TextInput
            id={GATEWAY_FIELD_ID}
            aria-label="MCP gateway"
            value={getGatewayDisplayName(gateways[0])}
            readOnlyVariant="default"
            validated="success"
            data-testid="mcp-deploy-gateway-readonly"
          />
        );
      case McpGatewayFieldState.MULTIPLE:
        return (
          <SimpleSelect
            isFullWidth
            dataTestId="mcp-deploy-gateway-select"
            placeholder="Select a gateway"
            toggleProps={{ id: GATEWAY_FIELD_ID }}
            value={selectedGateway ? getGatewayKey(selectedGateway) : undefined}
            toggleLabel={selectedGateway?.gateway.name}
            options={gateways.map((gateway) => ({
              key: getGatewayKey(gateway),
              label: gateway.gateway.name,
              description: getGatewayOptionDescription(gateway),
              dataTestId: `mcp-deploy-gateway-option-${gateway.name}`,
            }))}
            onChange={(key) => {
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
          state === McpGatewayFieldState.ERROR
            ? { value: MCP_GATEWAY_CHECK_ERROR_TEXT, helper: MCP_GATEWAY_CHECK_ERROR_HELPER_TEXT }
            : getUnavailableGatewayText(readiness?.reason);
        return (
          <>
            <TextInput
              id={GATEWAY_FIELD_ID}
              aria-label="MCP gateway"
              value={text.value}
              readOnlyVariant="default"
              validated="error"
              data-testid="mcp-deploy-gateway-unavailable"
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
      </FormGroup>
      {selectedGateway && selectableListeners.length > 1 && (
        <FormGroup label="Listener" isRequired fieldId={LISTENER_FIELD_ID}>
          <SimpleSelect
            isFullWidth
            dataTestId="mcp-deploy-listener-select"
            placeholder="Select a listener"
            toggleProps={{ id: LISTENER_FIELD_ID }}
            value={selection?.listener}
            toggleLabel={selection?.listener}
            options={selectableListeners.map((listener) => ({
              key: listener.name,
              label: listener.name,
              description: getListenerOptionDescription(listener),
              dataTestId: `mcp-deploy-listener-option-${listener.name}`,
            }))}
            onChange={(key) =>
              onSelect({
                extensionName: selectedGateway.name,
                extensionNamespace: selectedGateway.namespace,
                listener: key,
              })
            }
            popperProps={{ direction: 'down' }}
          />
          <FormHelperText>
            <HelperText>
              <HelperTextItem data-testid="mcp-deploy-listener-helper-text">
                The listener on this gateway that the MCP server&apos;s route attaches to. The
                server gets its own hostname under the listener&apos;s domain.
              </HelperTextItem>
            </HelperText>
          </FormHelperText>
        </FormGroup>
      )}
    </>
  );
};

export default McpGatewayField;
