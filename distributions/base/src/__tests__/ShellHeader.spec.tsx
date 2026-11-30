import * as React from 'react';
import '@testing-library/jest-dom';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { useExtensions } from '@odh-dashboard/plugin-core';
import ShellHeader from '../ShellHeader';

jest.mock('@odh-dashboard/plugin-core', () => ({
  useExtensions: jest.fn(),
  LazyCodeRefComponent: ({ component: Component }: { component: React.ComponentType }) => (
    <Component />
  ),
}));

const ProjectSelector: React.FC = () => <button>Project selector</button>;
const UserMenu: React.FC = () => <button>User menu</button>;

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
    expect(logo).toContainElement(screen.getByRole('img', { name: 'Red Hat AI (placeholder)' }));
    expect(screen.getByRole('img', { name: 'Red Hat AI (placeholder)' })).not.toHaveAttribute(
      'style',
    );
  });

  it('should constrain extension brands while preserving their destination', () => {
    const CustomLogo: React.FC = () => <img src="/custom-logo.svg" alt="Custom brand" />;
    jest.mocked(useExtensions).mockImplementation(
      (guard) =>
        [
          {
            type: 'app.masthead/brand',
            uid: 'custom-brand',
            pluginName: 'test',
            properties: { logoComponent: CustomLogo, href: '/custom-home' },
          },
        ].filter((extension) => !guard || guard(extension)) as ReturnType<typeof useExtensions>,
    );
    render(
      <MemoryRouter>
        <ShellHeader />
      </MemoryRouter>,
    );

    expect(screen.getByTestId('masthead-logo')).toHaveAttribute('href', '/custom-home');
    expect(screen.getByTestId('masthead-logo')).toContainElement(
      screen.getByRole('img', { name: 'Custom brand' }),
    );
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

  it('should keep leading extensions separate from the right-aligned utility group', () => {
    jest.mocked(useExtensions).mockImplementation(
      (guard) =>
        [
          {
            type: 'app.masthead/toolbar-item',
            uid: 'project-selector',
            pluginName: 'rhaii',
            properties: { id: 'selector', component: ProjectSelector, position: 'leading' },
          },
          {
            type: 'app.masthead/toolbar-item',
            uid: 'user-menu',
            pluginName: 'rhaii',
            properties: { id: 'user-menu', component: UserMenu, position: 'trailing' },
          },
        ].filter((extension) => !guard || guard(extension)) as ReturnType<typeof useExtensions>,
    );
    render(
      <MemoryRouter>
        <ShellHeader />
      </MemoryRouter>,
    );
    expect(screen.getByTestId('masthead-leading-group')).toContainElement(
      screen.getByRole('button', { name: 'Project selector' }),
    );
    expect(screen.getByTestId('masthead-utility-group')).toContainElement(
      screen.getByRole('button', { name: 'User menu' }),
    );
    expect(screen.getByTestId('masthead-leading-group')).not.toContainElement(
      screen.getByRole('button', { name: 'User menu' }),
    );
  });
});
