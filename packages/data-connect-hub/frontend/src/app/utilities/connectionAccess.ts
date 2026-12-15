export type ConnectionAccessVerb = 'create' | 'delete' | 'get' | 'list' | 'update';
export type ConnectionAccessResource = 'data-connections' | 'data-connection-types' | 'secrets';

export type ConnectionAccessResult = {
  isAllowed: boolean;
  loaded: boolean;
};

export const getConnectionAccessTooltip = (
  verb: ConnectionAccessVerb,
  resource?: ConnectionAccessResource,
): string =>
  `This action requires the ${verb} permission${resource ? ` on ${resource}` : ''}. To request permission, contact your administrator.`;
