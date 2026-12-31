import React from 'react';
import '@testing-library/jest-dom';
import { fireEvent, render, screen } from '@testing-library/react';
import { useThemeContext } from '@odh-dashboard/base-distribution';
import * as branding from '@odh-dashboard/ui-core/utilities/branding';
import * as uiCoreConst from '@odh-dashboard/ui-core/utilities/const';
import PortalBrandLogo from '../PortalBrandLogo';

const SHELL_LOGO = 'data:shell-logo';
const SHELL_ALT = 'Shell default';

jest.mock('@odh-dashboard/base-distribution', () => ({
  useThemeContext: jest.fn(),
  ShellDefaultLogo: ({ alt = 'Shell default' }: { alt?: string }) => (
    <img src="data:shell-logo" alt={alt} />
  ),
}));

const logoLight = '/maas-portal/branding/logo-light.svg?v=1';
const logoDark = '/maas-portal/branding/logo-dark.svg?v=2';

const mockTheme = (theme: 'light' | 'dark') =>
  jest.mocked(useThemeContext).mockReturnValue({
    theme,
    setTheme: jest.fn(),
    colorScheme: 'system',
    setColorScheme: jest.fn(),
    contrastMode: 'system',
    setContrastMode: jest.fn(),
  });

const mockBrand = (brand?: branding.PageBranding) => {
  jest.replaceProperty(branding, 'PAGE_BRANDING', brand);
  jest.replaceProperty(uiCoreConst, 'ODH_PRODUCT_NAME', brand?.appName ?? 'MaaS Portal');
};

const renderLogo = (theme: 'light' | 'dark', brand?: branding.PageBranding) => {
  mockBrand(brand);
  mockTheme(theme);
  render(<PortalBrandLogo />);
  return screen.getByRole('img');
};

describe('PortalBrandLogo', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it.each([
    { name: 'the light logo', theme: 'light', brand: { logoLight, logoDark }, src: logoLight },
    { name: 'the dark logo', theme: 'dark', brand: { logoLight, logoDark }, src: logoDark },
    { name: 'a light logo alone', theme: 'light', brand: { logoLight }, src: logoLight },
    { name: 'a light logo alone', theme: 'dark', brand: { logoLight }, src: logoLight },
    { name: 'a dark logo alone', theme: 'light', brand: { logoDark }, src: logoDark },
    { name: 'a dark logo alone', theme: 'dark', brand: { logoDark }, src: logoDark },
    { name: "the shell's logo", theme: 'light', brand: { appName: 'Acme AI' }, src: SHELL_LOGO },
    { name: "the shell's logo", theme: 'light', brand: undefined, src: SHELL_LOGO },
    { name: "the shell's logo", theme: 'dark', brand: undefined, src: SHELL_LOGO },
  ] as const)(
    'should show $name as an image in the $theme theme for $brand',
    ({ theme, brand, src }) => {
      const logo = renderLogo(theme, brand);
      expect(logo.tagName).toBe('IMG');
      expect(logo).toHaveAttribute('src', src);
    },
  );

  it.each([
    {
      name: "the brand's logo alt text",
      brand: { appName: 'Acme AI', logoLight, logoAltText: 'Acme home' },
      alt: 'Acme home',
    },
    { name: "the brand's name", brand: { appName: 'Acme AI', logoLight }, alt: 'Acme AI' },
    { name: "the portal's own name", brand: { logoLight }, alt: 'MaaS Portal' },
    {
      name: "the brand's logo alt text on the shell's logo",
      brand: { appName: 'Acme AI', logoAltText: 'Acme home' },
      alt: 'Acme home',
    },
    { name: "the brand's name on the shell's logo", brand: { appName: 'Acme AI' }, alt: 'Acme AI' },
    { name: "the shell's own alt text", brand: undefined, alt: SHELL_ALT },
  ])('should use $name as alt text for $brand', ({ brand, alt }) => {
    expect(renderLogo('light', brand)).toHaveAttribute('alt', alt);
  });

  it.each([
    { theme: 'light', brand: { appName: 'Acme AI', logoLight, logoDark }, alt: 'Acme AI' },
    { theme: 'dark', brand: { logoLight, logoDark }, alt: SHELL_ALT },
    { theme: 'dark', brand: { logoLight, logoAltText: 'Acme home' }, alt: 'Acme home' },
  ] as const)(
    "should show the shell's logo when the logo for the $theme theme of $brand fails to load",
    ({ theme, brand, alt }) => {
      fireEvent.error(renderLogo(theme, brand));

      const logo = screen.getByRole('img');
      expect(logo).toHaveAttribute('src', SHELL_LOGO);
      expect(logo).toHaveAttribute('alt', alt);
    },
  );

  it("should keep the other theme's logo after a failure and not try the failed one again", () => {
    mockBrand({ logoLight, logoDark });
    mockTheme('light');
    const { rerender } = render(<PortalBrandLogo />);
    fireEvent.error(screen.getByRole('img'));

    mockTheme('dark');
    rerender(<PortalBrandLogo />);
    expect(screen.getByRole('img')).toHaveAttribute('src', logoDark);

    mockTheme('light');
    rerender(<PortalBrandLogo />);
    expect(screen.getByRole('img')).toHaveAttribute('src', SHELL_LOGO);
  });
});
