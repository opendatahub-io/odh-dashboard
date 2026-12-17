import * as React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import SimpleSelect from '../SimpleSelect';

const options = [
  { key: 'one', label: 'One' },
  { key: 'two', label: 'Two' },
];

it('should notify only when a user opens the menu', async () => {
  const user = userEvent.setup();
  const onMenuOpen = jest.fn();
  const onChange = jest.fn();
  render(
    <SimpleSelect
      ariaLabel="Target"
      options={options}
      onChange={onChange}
      onMenuOpen={onMenuOpen}
    />,
  );
  const toggle = screen.getByRole('button', { name: 'Target' });
  expect(onMenuOpen).not.toHaveBeenCalled();
  await user.click(toggle);
  expect(onMenuOpen).toHaveBeenCalledTimes(1);
  await user.click(toggle);
  expect(onMenuOpen).toHaveBeenCalledTimes(1);
  await user.keyboard('{Enter}');
  expect(onMenuOpen).toHaveBeenCalledTimes(2);
  await user.keyboard('{Escape}');
  expect(onMenuOpen).toHaveBeenCalledTimes(2);
  await user.click(toggle);
  await user.click(screen.getByRole('option', { name: 'Two' }));
  expect(onChange).toHaveBeenCalledWith('two', false);
  expect(onMenuOpen).toHaveBeenCalledTimes(3);
});

it.each([false, true])(
  'should not notify when the menu cannot open (disabled=%s)',
  async (isDisabled) => {
    const user = userEvent.setup();
    const onMenuOpen = jest.fn();
    render(
      <SimpleSelect
        ariaLabel="Target"
        options={isDisabled ? options : []}
        isDisabled={isDisabled}
        onMenuOpen={onMenuOpen}
        onChange={jest.fn()}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'Target' }));
    expect(onMenuOpen).not.toHaveBeenCalled();
  },
);
