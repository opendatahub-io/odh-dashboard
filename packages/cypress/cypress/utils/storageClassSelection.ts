export type ParsedStorageClassConfig = {
  isDefault?: boolean;
  isEnabled?: boolean;
  displayName?: string;
  description?: string;
  accessModeSettings?: Record<string, boolean>;
  lastModified?: string;
};

export type StorageClassConfigSnapshot = {
  name: string;
  /** Raw `opendatahub.io/sc-config` annotation value, or empty if absent. */
  odhConfigAnnotation: string;
};

export type StorageClassSelectionInfo = {
  name: string;
  config: ParsedStorageClassConfig | null;
};

export const parseStorageClassConfig = (
  rawAnnotation: string | undefined | null,
): ParsedStorageClassConfig | null => {
  const trimmed = rawAnnotation?.trim();
  if (!trimmed) {
    return null;
  }
  try {
    return JSON.parse(trimmed) as ParsedStorageClassConfig;
  } catch {
    return null;
  }
};

/**
 * Prefer a Dashboard default that is enabled; otherwise fall back to the OpenShift default class name.
 */
export const resolveKeepEnabledStorageClassName = (
  classes: StorageClassSelectionInfo[],
  openshiftDefaultName?: string,
): string | null => {
  const dashboardDefault = classes.find(
    (sc) => sc.config?.isDefault === true && sc.config.isEnabled === true,
  );
  if (dashboardDefault) {
    return dashboardDefault.name;
  }

  const openshiftDefault = openshiftDefaultName?.trim();
  if (openshiftDefault && classes.some((sc) => sc.name === openshiftDefault)) {
    return openshiftDefault;
  }

  return null;
};

export const getEnabledStorageClassNamesFromInfo = (
  classes: StorageClassSelectionInfo[],
): string[] => classes.filter((sc) => sc.config?.isEnabled === true).map((sc) => sc.name);

export const buildDisabledStorageClassConfig = (
  name: string,
  existing: ParsedStorageClassConfig | null,
): ParsedStorageClassConfig => ({
  ...existing,
  isDefault: false,
  isEnabled: false,
  displayName: existing?.displayName || name,
  lastModified: new Date().toISOString(),
});

export const buildEnabledDefaultStorageClassConfig = (
  name: string,
  existing: ParsedStorageClassConfig | null,
): ParsedStorageClassConfig => ({
  ...existing,
  isDefault: true,
  isEnabled: true,
  displayName: existing?.displayName || name,
  lastModified: new Date().toISOString(),
});
