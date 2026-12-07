import type { ConnectionTypeCredentialField } from '~/app/types';

export const SENSITIVE_CREDENTIAL_MASK = '••••••••';

export const hasCredentialValue = (value?: string | null): boolean => Boolean(value?.trim());

export const isEnumCredentialField = (
  field: Pick<ConnectionTypeCredentialField, 'type' | 'enum_values'>,
): boolean => field.type === 'enum' && Boolean(field.enum_values?.length);

/**
 * Missing sensitivity metadata is treated as sensitive so malformed or older payloads cannot
 * expose credential values. Only an explicit `false` marks a field as safe to display.
 * Enum values are always visible because they are a fixed, known set. Enum-typed fields that
 * fall back to text inputs continue to honor sensitivity metadata.
 */
export const isSensitiveCredentialField = (
  field: Pick<ConnectionTypeCredentialField, 'type' | 'enum_values' | 'sensitive'>,
): boolean => !isEnumCredentialField(field) && field.sensitive !== false;

/**
 * Enum values are stored as a JSON array string in the credentials (e.g. `["Pull"]` or
 * `["Push","Pull"]`), matching legacy ODH dashboard connections. Plain values are also accepted
 * for backward compatibility.
 */
export const parseCredentialEnumValues = (value?: string | null): string[] => {
  if (!value?.trim()) {
    return [];
  }
  try {
    const parsed: unknown = JSON.parse(value);
    if (Array.isArray(parsed)) {
      return parsed.map((item) => String(item));
    }
  } catch {
    // Not JSON; treat the value as a single legacy selection.
  }
  return [value];
};

export const serializeCredentialEnumValues = (values: string[]): string => JSON.stringify(values);

/**
 * Returns the selected enum values for a field. Values not present in `enum_values` are ignored.
 * Single-select enums keep only the first valid value, matching the legacy dashboard behaviour.
 */
export const getCredentialEnumValues = (
  field: Pick<ConnectionTypeCredentialField, 'type' | 'enum_values' | 'multiple'>,
  value?: string | null,
): string[] => {
  if (!isEnumCredentialField(field)) {
    return [];
  }
  const allowedValues = new Set(field.enum_values?.map((option) => option.value));
  const values = [...new Set(parseCredentialEnumValues(value))].filter((item) =>
    allowedValues.has(item),
  );
  return field.multiple === true ? values : values.slice(0, 1);
};

export const normalizeCredentialFieldValue = (
  field: Pick<ConnectionTypeCredentialField, 'type' | 'enum_values' | 'multiple'>,
  value?: string | null,
): string =>
  isEnumCredentialField(field)
    ? serializeCredentialEnumValues(getCredentialEnumValues(field, value))
    : (value ?? '');

export const hasCredentialFieldValue = (
  field: Pick<ConnectionTypeCredentialField, 'type' | 'enum_values' | 'multiple'>,
  value?: string | null,
): boolean =>
  isEnumCredentialField(field)
    ? getCredentialEnumValues(field, value).length > 0
    : hasCredentialValue(value);

export const getCredentialEnumDisplayValue = (
  field: Pick<ConnectionTypeCredentialField, 'type' | 'enum_values' | 'multiple'>,
  value?: string | null,
): string | undefined => {
  const values = getCredentialEnumValues(field, value);
  if (values.length === 0) {
    return undefined;
  }
  return values
    .map(
      (selectedValue) =>
        field.enum_values?.find((option) => option.value === selectedValue)?.label ?? selectedValue,
    )
    .join(', ');
};
