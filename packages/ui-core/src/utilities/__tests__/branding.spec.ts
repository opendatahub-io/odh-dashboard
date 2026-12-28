import { getBrandLogo, type PageBranding } from '../branding';

/** Loads the reader on a page whose brand block holds text; null is a page without a block. */
const readBrandFrom = (text: string | null): PageBranding | undefined => {
  document.head.replaceChildren();
  if (text !== null) {
    const block = document.createElement('script');
    block.id = 'branding-json';
    block.type = 'application/json';
    block.textContent = text;
    document.head.appendChild(block);
  }
  let brand: PageBranding | undefined;
  jest.isolateModules(() => {
    brand = jest.requireActual<typeof import('../branding')>('../branding').PAGE_BRANDING;
  });
  return brand;
};

describe('PAGE_BRANDING', () => {
  const consoleSpies = (['error', 'warn'] as const).map((method) => jest.spyOn(console, method));

  afterAll(() => {
    consoleSpies.forEach((spy) => spy.mockRestore());
  });

  it('should be undefined without a brand block', () => {
    expect(readBrandFrom(null)).toBeUndefined();
  });

  it.each(['', '   ', '{', '{"appName":', 'null', '7', '"Acme"', '[]', '["Acme"]', '{}'])(
    'should be undefined, with nothing logged, for the block %p',
    (text) => {
      expect(readBrandFrom(text)).toBeUndefined();
      consoleSpies.forEach((spy) => expect(spy).not.toHaveBeenCalled());
    },
  );

  it('should return every value the UIs show', () => {
    const brand = {
      appName: 'Acme AI',
      aboutText: 'About Acme.',
      logoLight: '/branding/logo-light.svg?v=1',
      logoDark: '/branding/logo-dark.svg?v=2',
      logoAltText: 'Acme logo',
    };
    expect(readBrandFrom(JSON.stringify(brand))).toStrictEqual(brand);
  });

  it('should keep the values of a brand without a name', () => {
    expect(readBrandFrom('{"logoDark":"/branding/logo-dark.svg"}')).toStrictEqual({
      logoDark: '/branding/logo-dark.svg',
    });
  });

  it('should drop unknown keys', () => {
    expect(readBrandFrom('{"appName":"Acme AI","color":"red"}')).toStrictEqual({
      appName: 'Acme AI',
    });
  });

  it.each(['', '  \n ', 7, true, null, ['Acme'], { text: 'Acme' }])(
    'should drop the value %p, which is not a non-blank string',
    (value) => {
      expect(
        readBrandFrom(JSON.stringify({ appName: 'Acme AI', aboutText: value, logoLight: value })),
      ).toStrictEqual({ appName: 'Acme AI' });
      expect(readBrandFrom(JSON.stringify({ appName: value }))).toBeUndefined();
    },
  );

  it('should keep line breaks and markup in the About text as given', () => {
    const aboutText = 'About Acme.\n\n\t</script><img src=x onerror=alert(1)> & "quotes"';
    expect(readBrandFrom(JSON.stringify({ aboutText }))).toStrictEqual({ aboutText });
  });
});

describe('getBrandLogo', () => {
  it('should return the logo of the theme', () => {
    const brand = { logoLight: '/light.svg', logoDark: '/dark.svg' };
    expect(getBrandLogo(brand, 'light')).toBe('/light.svg');
    expect(getBrandLogo(brand, 'dark')).toBe('/dark.svg');
  });

  it.each(['light', 'dark'])('should use one logo alone in the %s theme', (theme) => {
    expect(getBrandLogo({ logoLight: '/light.svg' }, theme)).toBe('/light.svg');
    expect(getBrandLogo({ logoDark: '/dark.svg' }, theme)).toBe('/dark.svg');
  });

  it.each(['light', 'dark'])('should return undefined without a logo in the %s theme', (theme) => {
    expect(getBrandLogo(undefined, theme)).toBeUndefined();
    expect(getBrandLogo({ appName: 'Acme AI' }, theme)).toBeUndefined();
  });
});
