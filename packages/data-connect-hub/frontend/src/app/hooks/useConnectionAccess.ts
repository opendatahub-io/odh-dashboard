import { useAccessReview } from '@odh-dashboard/plugin-core/host-api';
import type {
  ConnectionAccessResource,
  ConnectionAccessResult,
  ConnectionAccessVerb,
} from '~/app/utilities/connectionAccess';

const RESOURCE_GROUPS: Record<ConnectionAccessResource, string> = {
  'data-connections': 'dataconnecthub.opendatahub.io',
  'data-connection-types': 'dataconnecthub.opendatahub.io',
  secrets: '',
};

export const useConnectionAccess = (
  namespace: string,
  verb: ConnectionAccessVerb,
  resource: ConnectionAccessResource = 'data-connections',
  enabled = true,
): ConnectionAccessResult => {
  const [isAllowed, loaded] = useAccessReview(
    {
      group: RESOURCE_GROUPS[resource],
      resource,
      verb,
      namespace,
    },
    !!namespace && enabled,
  );

  return { isAllowed, loaded };
};
