import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MemoryRouter } from 'react-router-dom';
import * as branding from '@odh-dashboard/ui-core/utilities/branding';
import * as uiCoreConst from '@odh-dashboard/ui-core/utilities/const';
import { mockPageBranding } from '@odh-dashboard/ui-core/__mocks__/mockPageBranding';
import Header from '#~/app/Header';
import { useThemeContext } from '#~/app/ThemeContext';
import { useUser } from '#~/redux/selectors';

jest.mock('#~/app/HeaderTools', () => ({
  __esModule: true,
  default: ({ logoSrc }: { logoSrc: string }) => <div data-testid="header-tools">{logoSrc}</div>,
}));

jest.mock('#~/redux/selectors', () => ({
  useUser: jest.fn(),
}));

jest.mock('#~/app/ThemeContext', () => ({
  useThemeContext: jest.fn(),
}));

const logoLight = '/branding/logo-light.svg?v=1';
const logoDark = '/branding/logo-dark.svg?v=2';
const stockLight = 'http://localhost/images/odh-logo-light-theme.svg';
const stockDark = 'http://localhost/images/odh-logo-dark-theme.svg';

const mockTheme = (theme: string) =>
  jest.mocked(useThemeContext).mockReturnValue({
    theme,
    setAllThemes: jest.fn(),
    colorScheme: 'light',
    setColorScheme: jest.fn(),
    contrastMode: 'system',
    setContrastMode: jest.fn(),
  });

const createHeader = () => (
  <MemoryRouter>
    <Header
      onNotificationsClick={jest.fn()}
      dashboardConfig={{}}
      devFeatureFlags={null}
      setDevFeatureFlag={jest.fn()}
      resetDevFeatureFlags={jest.fn()}
    />
  </MemoryRouter>
);

const renderHeader = (theme: string, brand?: branding.PageBranding) => {
  jest.replaceProperty(branding, 'PAGE_BRANDING', brand);
  jest.replaceProperty(uiCoreConst, 'ODH_PRODUCT_NAME', brand?.appName ?? 'Build Product');
  mockTheme(theme);
  jest.mocked(useUser).mockReturnValue({
    username: 'test-user',
    userID: '1234',
    isAdmin: false,
    isAllowed: true,
    userLoading: false,
    userError: null,
  });
  return render(createHeader());
};

const renderLogo = (theme: string, brand?: branding.PageBranding) => {
  renderHeader(theme, brand);
  return screen.getByTestId('masthead-brand-logo');
};

describe('Header masthead logo', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it.each([
    { name: 'the light logo', theme: 'light', brand: { logoLight, logoDark }, src: logoLight },
    { name: 'the dark logo', theme: 'dark', brand: { logoLight, logoDark }, src: logoDark },
    { name: 'a light logo alone', theme: 'dark', brand: { logoLight }, src: logoLight },
    { name: 'a dark logo alone', theme: 'light', brand: { logoDark }, src: logoDark },
    { name: 'the stock logo', theme: 'light', brand: { appName: 'Acme AI' }, src: stockLight },
    { name: 'the stock logo', theme: 'dark', brand: undefined, src: stockDark },
    { name: 'the stock logo', theme: 'light', brand: undefined, src: stockLight },
  ])('should show $name as an image in the $theme theme for $brand', ({ theme, brand, src }) => {
    const logo = renderLogo(theme, brand);
    expect(logo.tagName).toBe('IMG');
    expect(logo).toHaveAttribute('src', src);
  });

  it.each([
    {
      name: "the brand's logo alt text",
      brand: mockPageBranding({ logoAltText: 'Acme home' }),
      alt: 'Acme home',
    },
    {
      name: "the brand's logo alt text on the stock logo",
      brand: { appName: 'Acme AI', logoAltText: 'Acme home' },
      alt: 'Acme home',
    },
    { name: "the brand's name", brand: mockPageBranding(), alt: 'Acme AI' },
    { name: "the build's name", brand: { logoLight }, alt: 'Build Product' },
    { name: "the build's name", brand: undefined, alt: 'Build Product' },
  ])('should use $name as alt text for $brand', ({ brand, alt }) => {
    expect(renderLogo('light', brand)).toHaveAttribute('alt', alt);
  });

  it.each([
    { theme: 'light', brand: { logoLight, logoDark }, logos: [logoLight, stockLight] },
    { theme: 'dark', brand: { logoLight, logoDark }, logos: [logoDark, stockDark] },
    { theme: 'dark', brand: { logoLight }, logos: [logoLight, stockDark] },
  ])(
    'should try $logos in the $theme theme and stop at the stock logo',
    ({ theme, brand, logos }) => {
      const logo = renderLogo(theme, brand);

      // The stock logo fails too, and stays.
      [...logos, logos[logos.length - 1]].forEach((src) => {
        expect(logo).toHaveAttribute('src', src);
        // The About dialog gets the same logo.
        expect(screen.getByTestId('header-tools')).toHaveTextContent(src);
        fireEvent.error(logo);
      });
    },
  );

  it("should keep the other theme's logo after a failure and not try the failed one again", () => {
    const { rerender } = renderHeader('light', { logoLight, logoDark });
    const logo = screen.getByTestId('masthead-brand-logo');

    mockTheme('dark');
    rerender(createHeader());
    expect(logo).toHaveAttribute('src', logoDark);
    fireEvent.error(logo);
    expect(logo).toHaveAttribute('src', stockDark);

    mockTheme('light');
    rerender(createHeader());
    expect(logo).toHaveAttribute('src', logoLight);

    mockTheme('dark');
    rerender(createHeader());
    expect(logo).toHaveAttribute('src', stockDark);
  });
});
