import { act } from '@testing-library/react';
import { testHook } from '@odh-dashboard/jest-config/hooks';
import useBrandingFiles from '#~/pages/brandingSettings/hooks/useBrandingFiles';

describe('useBrandingFiles', () => {
  it('should keep a change of one slot when another slot is removed before the next render', async () => {
    const stored = {
      favicon: { key: 'favicon.png', contentType: 'image/png', size: 1, sha256: 'hash' },
    };
    const file = new File(['x'], 'logo.png');
    const renderResult = testHook(useBrandingFiles)(stored);
    await act(async () => {
      renderResult.result.current.chooseFile('logoLight', file);
      renderResult.result.current.removeFile('favicon');
    });
    expect(renderResult.result.current.files.edits).toStrictEqual({
      logoLight: { file, isChecking: false, isStoredRemoved: false, problem: undefined },
      favicon: 'remove',
    });
  });
});
