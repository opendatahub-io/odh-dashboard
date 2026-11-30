import type { Extension, CodeRef } from '@openshift/dynamic-plugin-sdk';
import { createExtensionGuard } from '@odh-dashboard/plugin-core/extension-points';

export type McpDeployPrerequisiteRowProps = {
  /** Project the MCP server is being deployed to; empty until one is selected. */
  namespace: string;
  /** Image being deployed, which identifies the server. */
  image: string;
};

/**
 * An extra row in the deploy modal's prerequisites panel, for a prerequisite the catalog
 * does not describe. The component renders a PatternFly DescriptionListGroup, like the
 * panel's own rows, and renders nothing for a server it does not apply to. The panel is
 * shown only when the catalog lists prerequisites for the server.
 */
export type McpDeployPrerequisiteRowExtension = Extension<
  'mcp-deploy.prerequisites/row',
  {
    id: string;
    component: CodeRef<React.ComponentType<McpDeployPrerequisiteRowProps>>;
  }
>;

export const isMcpDeployPrerequisiteRowExtension =
  createExtensionGuard<McpDeployPrerequisiteRowExtension>('mcp-deploy.prerequisites/row');
