import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import ResourceActionsColumn from '../ResourceActionsColumn';

describe('ResourceActionsColumn', () => {
  it('should render the deletion timestamp without overriding the tooltip text color', async () => {
    const deletionTimestamp = '2026-12-15T18:00:00.000Z';
    render(
      <ResourceActionsColumn
        resource={{
          apiVersion: 'v1',
          kind: 'PersistentVolumeClaim',
          metadata: { name: 'deleting-resource', deletionTimestamp },
        }}
        items={[{ title: 'Delete' }]}
      />,
    );

    const indicator = screen.getByRole('button', {
      name: 'This resource is marked for deletion.',
    });
    expect(indicator).toHaveAttribute('aria-disabled', 'true');
    expect(screen.queryByRole('button', { name: 'Kebab toggle' })).not.toBeInTheDocument();

    fireEvent.focus(indicator);

    const tooltip = await screen.findByRole('tooltip');
    expect(tooltip).toHaveTextContent('This resource is marked for deletion:');
    const timestamp = within(tooltip).getByTestId('deletion-timestamp');
    // No class: neither a PF Timestamp (regular text color) nor a className color override,
    // so the timestamp inherits the tooltip's inverse text color.
    expect(timestamp).not.toHaveAttribute('class');
    expect(timestamp).toHaveAttribute('datetime', deletionTimestamp);
    expect(timestamp).toHaveTextContent(new Date(deletionTimestamp).toLocaleString());
  });

  it('should retain the action menu for resources not marked for deletion', async () => {
    render(
      <ResourceActionsColumn
        resource={{
          apiVersion: 'v1',
          kind: 'PersistentVolumeClaim',
          metadata: { name: 'active-resource' },
        }}
        items={[{ title: 'Delete' }]}
      />,
    );

    expect(
      screen.queryByRole('button', { name: 'This resource is marked for deletion.' }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Kebab toggle' }));
    expect(await screen.findByRole('menuitem', { name: 'Delete' })).toBeInTheDocument();
  });
});
