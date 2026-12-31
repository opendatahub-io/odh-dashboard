import * as React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import ProjectSelector from '../ProjectSelector';

const namespaces = [
  {
    name: 'customer-data',
    displayName: 'Customer Data',
    description: 'Curated customer records',
  },
  { name: 'events', displayName: 'Events', description: '' },
];

describe('ProjectSelector descriptions', () => {
  it('keeps descriptions hidden by default', () => {
    render(
      <ProjectSelector namespace="" onSelection={jest.fn()} namespacesOverride={namespaces} />,
    );

    fireEvent.click(screen.getByTestId('project-selector-toggle'));

    expect(screen.queryByText('Curated customer records')).not.toBeInTheDocument();
  });

  it('shows and searches optional descriptions when enabled', () => {
    render(
      <ProjectSelector
        namespace=""
        onSelection={jest.fn()}
        namespacesOverride={namespaces}
        showDescription
      />,
    );

    fireEvent.click(screen.getByTestId('project-selector-toggle'));

    expect(screen.getByText('Curated customer records')).toBeInTheDocument();
    expect(screen.queryByText('Events')).toBeInTheDocument();

    fireEvent.change(screen.getByRole('textbox', { name: 'Filter content' }), {
      target: { value: 'curated' },
    });

    expect(screen.getByText('Customer Data')).toBeInTheDocument();
    expect(screen.queryByText('Events')).not.toBeInTheDocument();
  });
});
