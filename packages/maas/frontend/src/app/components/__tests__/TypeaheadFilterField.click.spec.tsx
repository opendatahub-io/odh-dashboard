import * as React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import TypeaheadFilterField from '~/app/components/TypeaheadFilterField';

describe('TypeaheadFilterField with the real TypeaheadSelect', () => {
  it('should apply a re-typed committed fragment when the "Filter by" option is clicked', () => {
    const onChange = jest.fn();
    render(
      <TypeaheadFilterField
        options={[{ value: 'granite-8b', content: 'Granite 8B' }]}
        placeholder="Filter"
        testId="filter-field"
        onChange={onChange}
        value="granite-8b"
      />,
    );

    fireEvent.click(screen.getByRole('combobox'));
    // The toggle already shows the committed fragment text, so clear it first;
    // React skips change events whose value matches the current input value.
    fireEvent.change(screen.getByRole('combobox'), { target: { value: '' } });
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'granite-8b' } });
    fireEvent.click(screen.getByRole('option', { name: 'Filter by "granite-8b"' }));

    expect(onChange).toHaveBeenCalledWith('granite-8b');
  });
});
