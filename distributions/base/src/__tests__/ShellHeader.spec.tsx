import * as React from 'react';
import '@testing-library/jest-dom';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { useExtensions } from '@odh-dashboard/plugin-core';
import * as branding from '@odh-dashboard/ui-core/utilities/branding';
import ShellHeader from '../ShellHeader';

jest.mock('@odh-dashboard/plugin-core', () => ({
  ...jest.requireActual('@odh-dashboard/plugin-core'),
  useExtensions: jest.fn(),
}));

const DEFAULT_LOGO = 'Red Hat AI (placeholder)';

const ProjectSelector: React.FC = () => <button>Project selector</button>;
const UserMenu: React.FC = () => <button>User menu</button>;
const CustomLogo: React.FC = () => <img src="/custom-logo.svg" alt="Custom brand" />;

const mockBrandExtension = (logoComponent: () => Promise<React.ComponentType>, href?: string) => {
  jest.mocked(useExtensions).mockImplementation(
    (guard) =>
      [
        {
          type: 'app.masthead/brand',
          uid: 'custom-brand',
          pluginName: 'test',
          properties: { logoComponent, href },
        },
      ].filter((extension) => !guard || guard(extension)) as ReturnType<typeof useExtensions>,
  );
};

describe('ShellHeader', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(useExtensions).mockReturnValue([]);
  });

  it('should render the default brand inside the constrained masthead logo link', () => {
    render(
      <MemoryRouter>
        <ShellHeader />
      </MemoryRouter>,
    );

    const logo = screen.getByTestId('masthead-logo');
    expect(logo).toHaveAttribute('href', '/');
    expect(logo).toContainElement(screen.getByRole('img', { name: DEFAULT_LOGO }));
    expect(screen.getByRole('img', { name: DEFAULT_LOGO })).not.toHaveAttribute('style');
  });

  it('should constrain extension brands while preserving their destination', async () => {
    mockBrandExtension(() => Promise.resolve(CustomLogo), '/custom-home');
    render(
      <MemoryRouter>
        <ShellHeader />
      </MemoryRouter>,
    );

    const logo = await screen.findByRole('img', { name: 'Custom brand' });
    expect(screen.getByTestId('masthead-logo')).toHaveAttribute('href', '/custom-home');
    expect(screen.getByTestId('masthead-logo')).toContainElement(logo);
  });

  describe('while a brand extension loads', () => {
    let finishLoading: () => void;

    const renderLoading = (brand?: branding.PageBranding) => {
      jest.replaceProperty(branding, 'PAGE_BRANDING', brand);
      const loading = new Promise<React.ComponentType>((resolve) => {
        finishLoading = () => resolve(CustomLogo);
      });
      mockBrandExtension(() => loading);
      render(
        <MemoryRouter>
          <ShellHeader />
        </MemoryRouter>,
      );
    };

    afterEach(() => {
      jest.restoreAllMocks();
    });

    it.each([
      { name: 'a light logo', brand: { logoLight: '/branding/logo-light.svg?v=1' } },
      { name: 'a dark logo', brand: { logoDark: '/branding/logo-dark.svg?v=2' } },
    ])('should show nothing on a page whose brand has $name', async ({ brand }) => {
      renderLoading(brand);
      expect(screen.getByTestId('masthead-logo')).toBeEmptyDOMElement();

      await act(async () => finishLoading());
      expect(screen.getByRole('img', { name: 'Custom brand' })).toBeInTheDocument();
    });

    it.each([
      { name: 'without a brand', brand: undefined },
      { name: 'whose brand has no logo', brand: { appName: 'Acme AI' } },
    ])('should show the default logo on a page $name', async ({ brand }) => {
      renderLoading(brand);
      expect(screen.getByTestId('masthead-logo')).toContainElement(
        screen.getByRole('img', { name: DEFAULT_LOGO }),
      );

      await act(async () => finishLoading());
      expect(screen.queryByRole('img', { name: DEFAULT_LOGO })).not.toBeInTheDocument();
      expect(screen.getByRole('img', { name: 'Custom brand' })).toBeInTheDocument();
    });
  });

  it('should show its default logo on a page with a brand when no extension provides one', () => {
    jest.replaceProperty(branding, 'PAGE_BRANDING', {
      appName: 'Acme AI',
      logoLight: '/branding/logo-light.svg?v=1',
    });
    render(
      <MemoryRouter>
        <ShellHeader />
      </MemoryRouter>,
    );
    expect(screen.getByTestId('masthead-logo')).toContainElement(
      screen.getByRole('img', { name: DEFAULT_LOGO }),
    );
    jest.restoreAllMocks();
  });

  it('should cycle keyboard focus through appearance settings and restore it on Escape', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <ShellHeader />
      </MemoryRouter>,
    );

    const trigger = screen.getByRole('button', { name: /theme selection/i });
    trigger.focus();
    await user.keyboard('{Enter}');

    const colorScheme = screen.getByRole('group', { name: 'Color scheme' });
    const contrastMode = screen.getByRole('group', { name: 'Contrast mode' });
    const firstSetting = within(colorScheme).getByRole('button', { name: 'System' });
    const lastSetting = within(contrastMode).getByRole('button', { name: 'Glass' });
    expect(firstSetting).toHaveFocus();

    await user.tab();
    expect(within(colorScheme).getByRole('button', { name: 'Light' })).toHaveFocus();
    await user.tab({ shift: true });
    expect(firstSetting).toHaveFocus();
    await user.tab({ shift: true });
    expect(lastSetting).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(lastSetting).toHaveFocus();
    await user.tab();
    expect(firstSetting).toHaveFocus();

    await user.keyboard('{Escape}');
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(trigger).toHaveFocus();
  });

  it('should keep leading extensions separate from the right-aligned utility group', async () => {
    jest.mocked(useExtensions).mockImplementation(
      (guard) =>
        [
          {
            type: 'app.masthead/toolbar-item',
            uid: 'project-selector',
            pluginName: 'rhaii',
            properties: {
              id: 'selector',
              component: () => Promise.resolve(ProjectSelector),
              position: 'leading',
            },
          },
          {
            type: 'app.masthead/toolbar-item',
            uid: 'user-menu',
            pluginName: 'rhaii',
            properties: {
              id: 'user-menu',
              component: () => Promise.resolve(UserMenu),
              position: 'trailing',
            },
          },
        ].filter((extension) => !guard || guard(extension)) as ReturnType<typeof useExtensions>,
    );
    render(
      <MemoryRouter>
        <ShellHeader />
      </MemoryRouter>,
    );
    expect(screen.getByTestId('masthead-leading-group')).toContainElement(
      await screen.findByRole('button', { name: 'Project selector' }),
    );
    expect(screen.getByTestId('masthead-utility-group')).toContainElement(
      screen.getByRole('button', { name: 'User menu' }),
    );
    expect(screen.getByTestId('masthead-leading-group')).not.toContainElement(
      screen.getByRole('button', { name: 'User menu' }),
    );
  });
});
