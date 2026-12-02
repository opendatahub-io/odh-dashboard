import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import UserMenu from '../UserMenu';

describe('UserMenu', () => {
  it('should render the provided user name', () => {
    render(<UserMenu userName="dev@redhat.com" onSignOut={jest.fn()} />);

    expect(screen.getByTestId('user-menu-toggle')).toHaveAccessibleName('dev@redhat.com');
  });

  it.each([undefined, '', ' \t '])('should show the fallback for userName %p', (userName) => {
    render(<UserMenu userName={userName} onSignOut={jest.fn()} />);

    expect(screen.getByTestId('user-menu-toggle')).toHaveAccessibleName('User');
  });

  it('should close the menu, call onSignOut, and restore focus after keyboard selection', async () => {
    const user = userEvent.setup();
    const onSignOut = jest.fn();
    render(<UserMenu userName="dev@redhat.com" onSignOut={onSignOut} />);

    const toggle = screen.getByTestId('user-menu-toggle');
    await user.tab();
    expect(toggle).toHaveFocus();
    await user.keyboard('[Enter][ArrowDown]');
    expect(await screen.findByRole('menuitem', { name: 'Log out' })).toHaveFocus();
    await user.keyboard('[Enter]');

    expect(onSignOut).toHaveBeenCalledTimes(1);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await waitFor(() => {
      expect(screen.queryByRole('menuitem', { name: 'Log out' })).not.toBeInTheDocument();
    });
    expect(toggle).toHaveFocus();
  });
});
