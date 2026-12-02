import type { Extension, CodeRef } from '@openshift/dynamic-plugin-sdk';
export type McpDeployGatewayUnavailableActionProps = {
    /** Project the MCP server is being deployed to. */
    namespace: string;
    /** Image being deployed. */
    image: string;
};
/**
 * An action shown in the deploy modal's MCP gateway field when no gateway can be used,
 * for example to create one. A component that does not apply should render nothing.
 */
export type McpDeployGatewayUnavailableActionExtension = Extension<'mcp-deploy.gateway/unavailable-action', {
    id: string;
    component: CodeRef<React.ComponentType<McpDeployGatewayUnavailableActionProps>>;
}>;
export declare const isMcpDeployGatewayUnavailableActionExtension: import("@openshift/dynamic-plugin-sdk").ExtensionPredicate<McpDeployGatewayUnavailableActionExtension>;
