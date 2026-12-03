import * as React from 'react';
import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';
import ApplicationsPage from '../ApplicationsPage';

describe('ApplicationsPage', () => {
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
});
