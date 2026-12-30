import React from 'react';
import {
  POLL_INTERVAL,
  useFetchState,
  type APIOptions,
  type FetchState,
  type FetchStateCallbackPromise,
} from 'mod-arch-core';
import { listServiceTemplates } from '~/app/api/service-templates';
import type { ServiceTemplate } from '~/app/types/service-templates';

// TODO(RHAI-156183): Send the selected tenant. Until then, the BFF returns the default tenant's list.
export const useListServiceTemplates = (): FetchState<ServiceTemplate[]> => {
  const callback = React.useCallback<FetchStateCallbackPromise<ServiceTemplate[]>>(
    (opts: APIOptions) => listServiceTemplates()(opts),
    [],
  );

  return useFetchState<ServiceTemplate[]>(callback, [], { refreshRate: POLL_INTERVAL });
};
