import type { PageBranding } from '../branding';

describe('product name constants', () => {
  const originalEnv = process.env;

  const loadConst = (brand?: PageBranding): typeof import('../const') => {
    document.head.replaceChildren();
    if (brand) {
      const block = document.createElement('script');
      block.id = 'branding-json';
      block.type = 'application/json';
      block.textContent = JSON.stringify(brand);
      document.head.appendChild(block);
    }
    jest.resetModules();
    return jest.requireActual<typeof import('../const')>('../const');
  };

  beforeEach(() => {
    process.env = { ...originalEnv, ODH_PRODUCT_NAME: 'Build Product' };
  });

  afterAll(() => {
    process.env = originalEnv;
    document.head.replaceChildren();
  });

  it("should both be the build's name without a brand", () => {
    const { ODH_PRODUCT_NAME, PRODUCT_IDENTITY_NAME } = loadConst();
    expect(ODH_PRODUCT_NAME).toBe('Build Product');
    expect(PRODUCT_IDENTITY_NAME).toBe('Build Product');
  });

  it("should show the brand's name and keep the build's name apart", () => {
    const { ODH_PRODUCT_NAME, PRODUCT_IDENTITY_NAME } = loadConst({ appName: 'Acme AI' });
    expect(ODH_PRODUCT_NAME).toBe('Acme AI');
    expect(PRODUCT_IDENTITY_NAME).toBe('Build Product');
  });

  it("should show the build's name for a brand with a logo and no name", () => {
    const { ODH_PRODUCT_NAME } = loadConst({ logoLight: '/branding/logo-light.svg' });
    expect(ODH_PRODUCT_NAME).toBe('Build Product');
  });

  it('should both be empty when the build sets no name', () => {
    delete process.env.ODH_PRODUCT_NAME;
    const { ODH_PRODUCT_NAME, PRODUCT_IDENTITY_NAME } = loadConst();
    expect(ODH_PRODUCT_NAME).toBe('');
    expect(PRODUCT_IDENTITY_NAME).toBe('');
  });
});
