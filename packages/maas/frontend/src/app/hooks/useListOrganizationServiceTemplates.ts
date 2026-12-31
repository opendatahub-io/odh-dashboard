import * as React from 'react';
import {
  POLL_INTERVAL,
  useFetchState,
  type APIOptions,
  type FetchState,
  type FetchStateCallbackPromise,
} from 'mod-arch-core';
import { listOrganizationServiceTemplates } from '~/app/api/organization-service-templates';
import type { OrganizationServiceTemplate } from '~/app/types/organization-service-templates';

export const useListOrganizationServiceTemplates = (): FetchState<
  OrganizationServiceTemplate[]
> => {
  const callback = React.useCallback<FetchStateCallbackPromise<OrganizationServiceTemplate[]>>(
    (opts: APIOptions) => listOrganizationServiceTemplates()(opts),
    [],
  );
  return useFetchState(callback, [], { refreshRate: POLL_INTERVAL });
};
