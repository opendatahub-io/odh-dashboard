import { describe, expect, it } from '@jest/globals';
import { getConnectionNameConflictMessage } from '~/app/utilities/connectionName';

describe('getConnectionNameConflictMessage', () => {
  it('describes a connection conflict', () => {
    expect(getConnectionNameConflictMessage(['connection'])).toBe(
      'A connection with this name already exists in this project. Choose a different name.',
    );
  });

  it('describes a secret conflict', () => {
    expect(getConnectionNameConflictMessage(['secret'])).toBe(
      'A secret with this name already exists in this project. Choose a different name.',
    );
  });

  it('describes both connection and secret conflicts', () => {
    expect(getConnectionNameConflictMessage(['connection', 'secret'])).toBe(
      'A connection and a secret with this name already exist in this project. Choose a different name.',
    );
  });

  it('returns undefined without a known conflict', () => {
    expect(getConnectionNameConflictMessage([])).toBeUndefined();
  });
});
