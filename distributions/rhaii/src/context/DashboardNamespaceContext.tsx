import { createContext } from 'react';

/** Context default only — the bootstrap gate never renders consumers before the namespace resolves. */
export const DEFAULT_DASHBOARD_NAMESPACE = 'opendatahub';

export const DashboardNamespaceContext = createContext(DEFAULT_DASHBOARD_NAMESPACE);
