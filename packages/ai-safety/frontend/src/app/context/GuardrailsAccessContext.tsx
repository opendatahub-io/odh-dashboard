import React from 'react';
import {
  useCanCreateGuardrailConfigurations,
  useCanCreateGuardrailServers,
  useCanListGuardrailConfigurations,
  useCanListGuardrailServers,
} from '~/app/hooks/useGuardrailsAccess';

type GuardrailsAccessContextType = {
  /** May the user list guardrails servers (NemoGuardrails) in the project? */
  canListServers: boolean;
  /** May the user create guardrails servers in the project? */
  canCreateServers: boolean;
  /** May the user list configurations (ConfigMaps) in the project? */
  canListConfigurations: boolean;
  /** May the user create configurations (ConfigMaps) in the project? */
  canCreateConfigurations: boolean;
  /** True once every namespace-scoped review has settled. */
  loaded: boolean;
};

const GuardrailsAccessContext = React.createContext<GuardrailsAccessContextType | null>(null);

// Fires the namespace-scoped access reviews once for the active project:
// mounting the provider (with the Guardrails page) asks all four
// questions up front, and a project change re-asks them. Row-level and
// modal-level name-aware checks are deliberately NOT fired here — they
// run when the corresponding functionality is exposed (a modal or detail
// page opens), so the answers are fresh and the request count stays
// proportional to what the user actually does.
export const GuardrailsAccessProvider: React.FC<{
  namespace: string;
  children: React.ReactNode;
}> = ({ namespace, children }) => {
  const { isAllowed: canListServers, loaded: listServersLoaded } =
    useCanListGuardrailServers(namespace);
  const { isAllowed: canCreateServers, loaded: createServersLoaded } =
    useCanCreateGuardrailServers(namespace);
  const { isAllowed: canListConfigurations, loaded: listConfigurationsLoaded } =
    useCanListGuardrailConfigurations(namespace);
  const { isAllowed: canCreateConfigurations, loaded: createConfigurationsLoaded } =
    useCanCreateGuardrailConfigurations(namespace);

  const value = React.useMemo<GuardrailsAccessContextType>(
    () => ({
      canListServers,
      canCreateServers,
      canListConfigurations,
      canCreateConfigurations,
      loaded:
        listServersLoaded &&
        createServersLoaded &&
        listConfigurationsLoaded &&
        createConfigurationsLoaded,
    }),
    [
      canListServers,
      canCreateServers,
      canListConfigurations,
      canCreateConfigurations,
      listServersLoaded,
      createServersLoaded,
      listConfigurationsLoaded,
      createConfigurationsLoaded,
    ],
  );

  return (
    <GuardrailsAccessContext.Provider value={value}>{children}</GuardrailsAccessContext.Provider>
  );
};

export const useGuardrailsAccessContext = (): GuardrailsAccessContextType => {
  const ctx = React.useContext(GuardrailsAccessContext);
  if (!ctx) {
    throw new Error('useGuardrailsAccessContext must be used within a GuardrailsAccessProvider');
  }
  return ctx;
};
