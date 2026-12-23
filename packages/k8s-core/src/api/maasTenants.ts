/** Request header that carries the MaaS tenant to the dashboard BFFs. */
export const MAAS_TENANT_HEADER = 'x-maas-tenant';

const MAAS_TENANTS_PATH = '/maas/api/v1/tenants';

// Visible ASCII only: fetch rejects or trims any other header value.
const USABLE_TENANT_NAME = /^[\x21-\x7e]+$/;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

/** The name of the tenant flagged as default, else of the first one. `null` when there is none. */
const selectDefaultTenant = (body: unknown): string | null => {
  const tenants =
    isRecord(body) && isRecord(body.data) && Array.isArray(body.data.tenants)
      ? body.data.tenants.filter(isRecord)
      : [];
  if (tenants.length === 0) {
    return null;
  }
  const { name } = tenants.find((tenant) => tenant.default === true) ?? tenants[0];
  return typeof name === 'string' && USABLE_TENANT_NAME.test(name) ? name : null;
};

/**
 * Fetches the caller's MaaS tenants and returns the name of the default one.
 * Resolves with `null` when discovery fails or finds no tenant, so that pages load without the
 * header. Rejects only when the request is aborted.
 */
export const fetchDefaultMaaSTenant = async (options?: RequestInit): Promise<string | null> => {
  try {
    const response = await fetch(MAAS_TENANTS_PATH, options);
    return response.ok ? selectDefaultTenant(await response.json()) : null;
  } catch (e) {
    if (options?.signal?.aborted) {
      throw e;
    }
    return null;
  }
};
