import * as React from 'react';
import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';
import ApplicationsPage from '../ApplicationsPage';

describe('ApplicationsPage', () => {
  it('renders optional header content above the title', () => {
    render(
      <ApplicationsPage
        title="MaaS governance"
        headerTopContent={<button type="button">Tenant: Default</button>}
        loaded
        empty={false}
      />,
    );

    const tenantButton = screen.getByRole('button', { name: 'Tenant: Default' });
    const title = screen.getByRole('heading', { name: 'MaaS governance' });
    expect(tenantButton.compareDocumentPosition(title)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('renders loaded content in a labelled scroll region with a sibling footer', () => {
    render(
      <ApplicationsPage
        title="Create resource"
        loaded
        empty={false}
        footer={<button type="button">Create</button>}
        scrollableContentId="resource-form"
        scrollableContentAriaLabel="Resource configuration"
      >
        <div>Form fields</div>
      </ApplicationsPage>,
    );

    const content = screen.getByRole('region', { name: 'Resource configuration' });
    const footer = screen.getByRole('contentinfo');

    expect(content).toHaveAttribute('id', 'resource-form');
    expect(content).toContainElement(screen.getByText('Form fields'));
    expect(footer).toContainElement(screen.getByRole('button', { name: 'Create' }));
    expect(content.compareDocumentPosition(footer)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('uses the default label for footer-backed content', () => {
    render(
      <ApplicationsPage loaded empty={false} footer={<div>Actions</div>}>
        <div>Form fields</div>
      </ApplicationsPage>,
    );

    expect(screen.getByRole('region', { name: 'Form content' })).toBeInTheDocument();
  });

  it('suppresses the footer while content is loading', () => {
    render(
      <ApplicationsPage
        title="Create resource"
        loaded={false}
        empty={false}
        footer={<button type="button">Create</button>}
      >
        <div>Form fields</div>
      </ApplicationsPage>,
    );

    expect(screen.getByTestId('loading-empty-state')).toBeInTheDocument();
    expect(screen.queryByRole('contentinfo')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Create' })).not.toBeInTheDocument();
  });

  it('suppresses the footer for empty content', () => {
    render(
      <ApplicationsPage
        title="Create resource"
        loaded
        empty
        footer={<button type="button">Create</button>}
      >
        <div>Form fields</div>
      </ApplicationsPage>,
    );

    expect(screen.getByText('No Components Found')).toBeInTheDocument();
    expect(screen.queryByRole('contentinfo')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Create' })).not.toBeInTheDocument();
  });

  it('suppresses the footer on load errors', () => {
    render(
      <ApplicationsPage
        title="Create resource"
        loaded
        empty={false}
        loadError={new Error('boom')}
        footer={<button type="button">Create</button>}
      >
        <div>Form fields</div>
      </ApplicationsPage>,
    );

    expect(screen.getByTestId('error-empty-state')).toBeInTheDocument();
    expect(screen.queryByRole('contentinfo')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Create' })).not.toBeInTheDocument();
  });
});
