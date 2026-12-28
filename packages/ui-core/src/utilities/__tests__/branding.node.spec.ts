/** @jest-environment node */
import { PAGE_BRANDING, getBrandLogo } from '../branding';

describe('branding without a document', () => {
  it('should load and report no brand', () => {
    expect(typeof document).toBe('undefined');
    expect(PAGE_BRANDING).toBeUndefined();
    expect(getBrandLogo(PAGE_BRANDING, 'light')).toBeUndefined();
  });
});
