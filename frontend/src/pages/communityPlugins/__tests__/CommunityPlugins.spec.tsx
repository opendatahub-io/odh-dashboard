import * as React from 'react';
import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';
import CommunityPlugins from '#~/pages/communityPlugins/CommunityPlugins';

jest.mock('#~/utilities/const', () => ({
  ODH_PRODUCT_NAME: 'OpenShift AI',
}));

describe('CommunityPlugins', () => {
  it('should render unsupported setup guidance and benefits', () => {
    render(<CommunityPlugins />);

    expect(
      screen.getByRole('heading', { name: /Community plugins/, level: 1 }),
    ).toBeInTheDocument();
    expect(screen.getByText('Community plugins are not supported by Red Hat.')).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'What you get when enabled', level: 2 }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'How to enable community plugins', level: 2 }),
    ).toBeInTheDocument();

    expect(screen.getByTestId('community-plugins-setup-instructions')).toHaveAttribute(
      'href',
      'https://red.ht/rh-ai-cp',
    );
    expect(screen.getByTestId('community-plugins-benefits')).toHaveTextContent(
      'Optional capabilities you can try directly within the OpenShift AI Dashboard',
    );
    expect(
      screen.queryByRole('heading', { name: 'Troubleshooting', level: 2 }),
    ).not.toBeInTheDocument();
  });

  it('should use the configured product name in dashboard guidance', () => {
    render(<CommunityPlugins />);

    expect(screen.queryByText(/\bconsole\b/)).not.toBeInTheDocument();
    expect(screen.getByText(/directly within the OpenShift AI Dashboard/)).toBeInTheDocument();
    expect(screen.getByText(/redeploys, refresh the OpenShift AI dashboard\./)).toBeInTheDocument();
  });
});
