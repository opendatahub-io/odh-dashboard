import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import UserMenu from '../UserMenu';

describe('UserMenu', () => {
  it('should render the provided user name', () => {
    render(<UserMenu userName="dev@redhat.com" onSignOut={jest.fn()} />);

    expect(screen.getByTestId('user-menu-toggle')).toHaveAccessibleName('dev@redhat.com');
  });

  it.each([undefined, ''])('should show the fallback for userName %p', (userName) => {
    render(<UserMenu userName={userName} onSignOut={jest.fn()} />);

    expect(screen.getByTestId('user-menu-toggle')).toHaveAccessibleName('User');
  });

  it('should close the menu and call onSignOut when the sign-out action is selected', async () => {
    const onSignOut = jest.fn();
    render(<UserMenu userName="dev@redhat.com" onSignOut={onSignOut} />);

    fireEvent.click(screen.getByTestId('user-menu-toggle'));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Log out' }));

    expect(onSignOut).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('user-menu-toggle')).toHaveAttribute('aria-expanded', 'false');
    await waitFor(() => {
      expect(screen.queryByRole('menuitem', { name: 'Log out' })).not.toBeInTheDocument();
    });
  });
});
