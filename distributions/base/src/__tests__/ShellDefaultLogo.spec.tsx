import * as React from 'react';
import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';
import ShellDefaultLogo from '../ShellDefaultLogo';

describe('ShellDefaultLogo', () => {
  it('should show the shell logo as an image with its own alt text', () => {
    render(<ShellDefaultLogo />);
    const logo = screen.getByRole('img', { name: 'Red Hat AI (placeholder)' });
    expect(logo.tagName).toBe('IMG');
    expect(logo.getAttribute('src')).toMatch(/^data:image\/svg\+xml,/);
  });

  it('should use the alt text of the caller', () => {
    render(<ShellDefaultLogo alt="Acme AI" />);
    expect(screen.getByRole('img', { name: 'Acme AI' })).toBeInTheDocument();
  });
});
