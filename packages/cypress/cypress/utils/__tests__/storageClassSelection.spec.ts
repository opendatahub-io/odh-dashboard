import { describe, expect, it } from '@jest/globals';
import {
  buildDisabledStorageClassConfig,
  buildEnabledDefaultStorageClassConfig,
  getEnabledStorageClassNamesFromInfo,
  parseStorageClassConfig,
  resolveKeepEnabledStorageClassName,
} from '../storageClassSelection';

describe('storageClassSelection', () => {
  describe('parseStorageClassConfig', () => {
    it('returns null for empty annotations', () => {
      expect(parseStorageClassConfig('')).toBeNull();
      expect(parseStorageClassConfig(undefined)).toBeNull();
      expect(parseStorageClassConfig('  ')).toBeNull();
    });

    it('parses valid JSON configs', () => {
      expect(
        parseStorageClassConfig(
          JSON.stringify({ isDefault: true, isEnabled: true, displayName: 'Fast' }),
        ),
      ).toEqual({ isDefault: true, isEnabled: true, displayName: 'Fast' });
    });

    it('returns null for invalid JSON', () => {
      expect(parseStorageClassConfig('{not-json')).toBeNull();
    });
  });

  describe('resolveKeepEnabledStorageClassName', () => {
    it('prefers Dashboard default that is enabled', () => {
      expect(
        resolveKeepEnabledStorageClassName(
          [
            { name: 'gp3', config: { isDefault: false, isEnabled: true } },
            { name: 'nfs', config: { isDefault: true, isEnabled: true, displayName: 'NFS' } },
          ],
          'gp3',
        ),
      ).toBe('nfs');
    });

    it('falls back to OpenShift default when no Dashboard default is enabled', () => {
      expect(
        resolveKeepEnabledStorageClassName(
          [
            { name: 'gp3', config: { isDefault: false, isEnabled: true } },
            { name: 'nfs', config: null },
          ],
          'gp3',
        ),
      ).toBe('gp3');
    });

    it('ignores Dashboard default when it is disabled', () => {
      expect(
        resolveKeepEnabledStorageClassName(
          [
            { name: 'gp3', config: null },
            { name: 'nfs', config: { isDefault: true, isEnabled: false } },
          ],
          'gp3',
        ),
      ).toBe('gp3');
    });

    it('returns null when neither Dashboard nor OpenShift default is available', () => {
      expect(
        resolveKeepEnabledStorageClassName(
          [{ name: 'custom', config: { isDefault: false, isEnabled: true } }],
          '',
        ),
      ).toBeNull();
    });
  });

  describe('getEnabledStorageClassNamesFromInfo', () => {
    it('returns only enabled class names', () => {
      expect(
        getEnabledStorageClassNamesFromInfo([
          { name: 'a', config: { isEnabled: true } },
          { name: 'b', config: { isEnabled: false } },
          { name: 'c', config: null },
          { name: 'd', config: { isEnabled: true } },
        ]),
      ).toEqual(['a', 'd']);
    });
  });

  describe('build configs', () => {
    it('disables while preserving displayName', () => {
      const result = buildDisabledStorageClassConfig('gp3', {
        isDefault: true,
        isEnabled: true,
        displayName: 'GP3 CSI',
        description: 'keep me',
      });
      expect(result.isDefault).toBe(false);
      expect(result.isEnabled).toBe(false);
      expect(result.displayName).toBe('GP3 CSI');
      expect(result.description).toBe('keep me');
      expect(result.lastModified).toEqual(expect.any(String));
    });

    it('enables as default using metadata name when displayName is missing', () => {
      const result = buildEnabledDefaultStorageClassConfig('gp3', null);
      expect(result).toMatchObject({
        isDefault: true,
        isEnabled: true,
        displayName: 'gp3',
      });
    });
  });
});
