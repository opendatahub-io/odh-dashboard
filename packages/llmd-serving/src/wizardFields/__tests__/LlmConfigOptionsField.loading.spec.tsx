import React from 'react';
import { render, screen } from '@testing-library/react';
import { LLMConfigOptionsFieldWizardField } from '../LlmConfigOptionsField';

const Field = LLMConfigOptionsFieldWizardField.component;

it('should hide selection until the config list is ready, including when the list is empty', () => {
  const props = { id: 'modelServer', onChange: jest.fn() };
  const { rerender } = render(<Field {...props} />);
  expect(screen.getByText('Loading accelerator configurations')).toBeInTheDocument();
  expect(screen.queryByRole('radio')).not.toBeInTheDocument();
  rerender(
    <Field
      {...props}
      externalData={{ data: { configs: [] }, loaded: true }}
      value={{ data: { autoSelect: false } }}
    />,
  );
  expect(screen.getByTestId('model-server-manual-select-radio')).toBeChecked();
  expect(screen.getByTestId('model-server-auto-select-radio')).toBeDisabled();
});

it('should show an error instead of loading when config discovery fails', () => {
  render(
    <Field
      id="modelServer"
      onChange={jest.fn()}
      externalData={{ data: { configs: [] }, loaded: false, loadError: new Error('Forbidden') }}
    />,
  );
  expect(screen.getByText('Unable to load accelerator configurations')).toBeVisible();
  expect(screen.queryByText('Loading accelerator configurations')).not.toBeInTheDocument();
});
