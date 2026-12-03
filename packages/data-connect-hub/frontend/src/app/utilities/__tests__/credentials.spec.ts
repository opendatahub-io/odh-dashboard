import { describe, expect, it } from '@jest/globals';
import {
  getCredentialEnumDisplayValue,
  getCredentialEnumValues,
  hasCredentialFieldValue,
  isSensitiveCredentialField,
  normalizeCredentialFieldValue,
  parseCredentialEnumValues,
  serializeCredentialEnumValues,
} from '~/app/utilities/credentials';

const enumValues = [
  { value: 'Pull', label: 'Pull secret' },
  { value: 'Push', label: 'Push secret' },
];
const singleEnumField = { type: 'enum', enum_values: enumValues, multiple: false };
const multiEnumField = { type: 'enum', enum_values: enumValues, multiple: true };
const stringFieldWithEnumValues = { type: 'string', enum_values: enumValues };

describe('isSensitiveCredentialField', () => {
  it.each([true, undefined])('treats %s sensitivity metadata as sensitive', (sensitive) => {
    expect(isSensitiveCredentialField({ type: 'string', sensitive })).toBe(true);
  });

  it('treats an explicit false as non-sensitive', () => {
    expect(isSensitiveCredentialField({ type: 'string', sensitive: false })).toBe(false);
  });

  it.each([true, false, undefined])(
    'ignores sensitivity metadata on enum fields with options when sensitive is %s',
    (sensitive) => {
      expect(isSensitiveCredentialField({ type: 'enum', enum_values: enumValues, sensitive })).toBe(
        false,
      );
    },
  );

  it.each([true, undefined])(
    'honours conservative sensitivity for enum fields with missing options when sensitive is %s',
    (sensitive) => {
      expect(isSensitiveCredentialField({ type: 'enum', sensitive })).toBe(true);
    },
  );

  it.each([true, undefined])(
    'honours conservative sensitivity for enum fields with empty options when sensitive is %s',
    (sensitive) => {
      expect(isSensitiveCredentialField({ type: 'enum', enum_values: [], sensitive })).toBe(true);
    },
  );

  it('honours explicit false for enum fields without options', () => {
    expect(isSensitiveCredentialField({ type: 'enum', enum_values: [], sensitive: false })).toBe(
      false,
    );
  });
});

describe('parseCredentialEnumValues', () => {
  it.each([
    [undefined, []],
    [null, []],
    ['', []],
    ['   ', []],
    ['["Pull"]', ['Pull']],
    ['["Push","Pull"]', ['Push', 'Pull']],
    ['Pull', ['Pull']],
  ])('parses %s as %j', (value, expected) => {
    expect(parseCredentialEnumValues(value)).toEqual(expected);
  });
});

describe('serializeCredentialEnumValues', () => {
  it('always stores enum values as a JSON array string', () => {
    expect(serializeCredentialEnumValues(['Pull'])).toBe('["Pull"]');
    expect(serializeCredentialEnumValues(['Push', 'Pull'])).toBe('["Push","Pull"]');
    expect(serializeCredentialEnumValues([])).toBe('[]');
  });
});

describe('getCredentialEnumValues', () => {
  it('keeps only the first value for single-select enums', () => {
    expect(getCredentialEnumValues(singleEnumField, '["Pull","Push"]')).toEqual(['Pull']);
  });

  it('keeps all unique values for multi-select enums', () => {
    expect(getCredentialEnumValues(multiEnumField, '["Pull","Pull","Push"]')).toEqual([
      'Pull',
      'Push',
    ]);
  });

  it('returns no values for non-enum fields', () => {
    expect(getCredentialEnumValues(stringFieldWithEnumValues, '["Pull"]')).toEqual([]);
  });

  it('ignores values outside the enum option set', () => {
    expect(getCredentialEnumValues(singleEnumField, '["Unknown"]')).toEqual([]);
    expect(getCredentialEnumValues(multiEnumField, '["Pull","Unknown","Push"]')).toEqual([
      'Pull',
      'Push',
    ]);
  });
});

describe('normalizeCredentialFieldValue', () => {
  it('serializes enum defaults and prefilled values as JSON arrays', () => {
    expect(normalizeCredentialFieldValue(singleEnumField, 'Pull')).toBe('["Pull"]');
    expect(normalizeCredentialFieldValue(multiEnumField, 'Pull')).toBe('["Pull"]');
  });

  it('stores only one value for single-select enums', () => {
    expect(normalizeCredentialFieldValue(singleEnumField, '["Pull","Push"]')).toBe('["Pull"]');
  });

  it('keeps multiple values for multi-select enums', () => {
    expect(normalizeCredentialFieldValue(multiEnumField, '["Pull","Push"]')).toBe(
      '["Pull","Push"]',
    );
  });

  it('leaves non-enum values unchanged', () => {
    expect(normalizeCredentialFieldValue({ type: 'string', enum_values: [] }, 'plain text')).toBe(
      'plain text',
    );
    expect(normalizeCredentialFieldValue(stringFieldWithEnumValues, '["Pull"]')).toBe('["Pull"]');
  });

  it('drops enum values outside the option set', () => {
    expect(normalizeCredentialFieldValue(singleEnumField, 'Unknown')).toBe('[]');
    expect(normalizeCredentialFieldValue(multiEnumField, '["Pull","Unknown"]')).toBe('["Pull"]');
  });
});

describe('hasCredentialFieldValue', () => {
  it('treats an empty enum selection array as empty', () => {
    expect(hasCredentialFieldValue(singleEnumField, '[]')).toBe(false);
    expect(hasCredentialFieldValue(singleEnumField, '')).toBe(false);
  });

  it('treats any valid selected enum value as present', () => {
    expect(hasCredentialFieldValue(singleEnumField, '["Pull"]')).toBe(true);
    expect(hasCredentialFieldValue(singleEnumField, 'Pull')).toBe(true);
    expect(hasCredentialFieldValue(singleEnumField, 'Unknown')).toBe(false);
  });

  it('uses trimmed text for non-enum fields', () => {
    expect(hasCredentialFieldValue({ type: 'string', enum_values: [] }, ' value ')).toBe(true);
    expect(hasCredentialFieldValue(stringFieldWithEnumValues, '[]')).toBe(true);
    expect(hasCredentialFieldValue({ type: 'string' }, '   ')).toBe(false);
  });
});

describe('getCredentialEnumDisplayValue', () => {
  it('renders labels for the selected values', () => {
    expect(getCredentialEnumDisplayValue(multiEnumField, '["Push","Pull"]')).toBe(
      'Push secret, Pull secret',
    );
    expect(getCredentialEnumDisplayValue(singleEnumField, 'Pull')).toBe('Pull secret');
  });

  it('renders only the first label for single-select enums', () => {
    expect(getCredentialEnumDisplayValue(singleEnumField, '["Pull","Push"]')).toBe('Pull secret');
  });

  it('returns undefined when there is no selection', () => {
    expect(getCredentialEnumDisplayValue(singleEnumField, '[]')).toBeUndefined();
    expect(getCredentialEnumDisplayValue(singleEnumField, undefined)).toBeUndefined();
  });

  it('ignores values outside the enum option set', () => {
    expect(getCredentialEnumDisplayValue(singleEnumField, 'Unknown')).toBeUndefined();
    expect(getCredentialEnumDisplayValue(multiEnumField, '["Pull","Unknown"]')).toBe('Pull secret');
  });
});
