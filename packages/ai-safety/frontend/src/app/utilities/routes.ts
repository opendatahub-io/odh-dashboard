// Route constants for the ai-safety module. Every page route derives from
// the ai-safety root so the module can grow additional surfaces beside
// guardrails. The same constants work in standalone mode (mounted at
// /ai-safety/* by App.tsx) and federated mode (mounted at /ai-safety/* by
// the host's route extension): AppRoutes paths are relative to the root.
export const aiSafetyRootPath = '/ai-safety';
export const globAiSafetyAll = `${aiSafetyRootPath}/*`;

export const guardrailsRoute = `${aiSafetyRootPath}/guardrails`;
export const globGuardrailsAll = `${guardrailsRoute}/*`;

export const guardrailsTabRoute = (tab?: string): string =>
  tab ? `${guardrailsRoute}?tab=${tab}` : guardrailsRoute;

export const guardrailsCatalogDetailRoute = (name: string, namespace: string): string =>
  `${guardrailsRoute}/catalog/${encodeURIComponent(name)}?namespace=${encodeURIComponent(
    namespace,
  )}`;

export const guardrailsServerDetailRoute = (name: string, namespace: string): string =>
  `${guardrailsRoute}/servers/${encodeURIComponent(name)}?namespace=${encodeURIComponent(
    namespace,
  )}`;

export const guardrailsConfigurationDetailRoute = (name: string, namespace: string): string =>
  `${guardrailsRoute}/configurations/${encodeURIComponent(
    name,
  )}?namespace=${encodeURIComponent(namespace)}`;
