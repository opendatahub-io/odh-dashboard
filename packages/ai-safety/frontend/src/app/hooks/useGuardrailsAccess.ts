import { useAccessReview } from '@odh-dashboard/plugin-core/host-api';

// Mirrors the BFF's SSAR resource attributes (bff/internal/constants):
// guardrails servers are the trustyai NemoGuardrails CR; configurations
// are core ConfigMaps. Keeping these in sync with the backend checks
// means the UI gates exactly what the API enforces.
const serverAttributes = {
  group: 'trustyai.opendatahub.io',
  resource: 'nemoguardrails',
};

const configurationAttributes = {
  group: '',
  resource: 'configmaps',
};

/** May the user list guardrails servers in the namespace? */
export const useCanListGuardrailServers = (
  namespace: string,
  shouldRunCheck = true,
): { isAllowed: boolean; loaded: boolean } => {
  const [isAllowed, loaded] = useAccessReview(
    { ...serverAttributes, verb: 'list', namespace },
    !!namespace && shouldRunCheck,
  );
  return { isAllowed, loaded };
};

/** May the user get the named server? Name-aware so resourceNames-scoped grants pass. */
export const useCanGetGuardrailServer = (
  namespace: string,
  name: string | null,
  shouldRunCheck = true,
): { isAllowed: boolean; loaded: boolean } => {
  const [isAllowed, loaded] = useAccessReview(
    { ...serverAttributes, verb: 'get', namespace, name: name ?? '' },
    !!namespace && !!name && shouldRunCheck,
  );
  return { isAllowed, loaded };
};

/** May the user list configurations (ConfigMaps) in the namespace? */
export const useCanListGuardrailConfigurations = (
  namespace: string,
  shouldRunCheck = true,
): { isAllowed: boolean; loaded: boolean } => {
  const [isAllowed, loaded] = useAccessReview(
    { ...configurationAttributes, verb: 'list', namespace },
    !!namespace && shouldRunCheck,
  );
  return { isAllowed, loaded };
};

/** May the user get the named configuration? Name-aware so resourceNames-scoped grants pass. */
export const useCanGetGuardrailConfiguration = (
  namespace: string,
  name: string | null,
  shouldRunCheck = true,
): { isAllowed: boolean; loaded: boolean } => {
  const [isAllowed, loaded] = useAccessReview(
    { ...configurationAttributes, verb: 'get', namespace, name: name ?? '' },
    !!namespace && !!name && shouldRunCheck,
  );
  return { isAllowed, loaded };
};

/** May the user create configurations (ConfigMaps) in the namespace? */
export const useCanCreateGuardrailConfigurations = (
  namespace: string,
  shouldRunCheck = true,
): { isAllowed: boolean; loaded: boolean } => {
  const [isAllowed, loaded] = useAccessReview(
    { ...configurationAttributes, verb: 'create', namespace },
    !!namespace && shouldRunCheck,
  );
  return { isAllowed, loaded };
};

/** May the user update the named configuration? Name-aware. */
export const useCanUpdateGuardrailConfiguration = (
  namespace: string,
  name: string | null,
  shouldRunCheck = true,
): { isAllowed: boolean; loaded: boolean } => {
  const [isAllowed, loaded] = useAccessReview(
    { ...configurationAttributes, verb: 'update', namespace, name: name ?? '' },
    !!namespace && !!name && shouldRunCheck,
  );
  return { isAllowed, loaded };
};

/** May the user delete the named configuration? Name-aware. */
export const useCanDeleteGuardrailConfiguration = (
  namespace: string,
  name: string | null,
  shouldRunCheck = true,
): { isAllowed: boolean; loaded: boolean } => {
  const [isAllowed, loaded] = useAccessReview(
    { ...configurationAttributes, verb: 'delete', namespace, name: name ?? '' },
    !!namespace && !!name && shouldRunCheck,
  );
  return { isAllowed, loaded };
};

/** May the user create guardrails servers in the namespace? */
export const useCanCreateGuardrailServers = (
  namespace: string,
  shouldRunCheck = true,
): { isAllowed: boolean; loaded: boolean } => {
  const [isAllowed, loaded] = useAccessReview(
    { ...serverAttributes, verb: 'create', namespace },
    !!namespace && shouldRunCheck,
  );
  return { isAllowed, loaded };
};

/** May the user update the named server (edit hosted configurations)? Name-aware. */
export const useCanUpdateGuardrailServer = (
  namespace: string,
  name: string | null,
  shouldRunCheck = true,
): { isAllowed: boolean; loaded: boolean } => {
  const [isAllowed, loaded] = useAccessReview(
    { ...serverAttributes, verb: 'update', namespace, name: name ?? '' },
    !!namespace && !!name && shouldRunCheck,
  );
  return { isAllowed, loaded };
};

/** May the user delete the named server? Name-aware. */
export const useCanDeleteGuardrailServer = (
  namespace: string,
  name: string | null,
  shouldRunCheck = true,
): { isAllowed: boolean; loaded: boolean } => {
  const [isAllowed, loaded] = useAccessReview(
    { ...serverAttributes, verb: 'delete', namespace, name: name ?? '' },
    !!namespace && !!name && shouldRunCheck,
  );
  return { isAllowed, loaded };
};
