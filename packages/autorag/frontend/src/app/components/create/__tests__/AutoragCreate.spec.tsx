import { zodResolver } from '@hookform/resolvers/zod';
import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';
import React from 'react';
import { FormProvider, useForm } from 'react-hook-form';
import AutoragCreate from '~/app/components/create/AutoragCreate';
import { createConfigureSchema } from '~/app/schemas/configure.schema';

const schema = createConfigureSchema();

const FormWrapper: React.FC<React.PropsWithChildren> = ({ children }) => {
  const form = useForm({
    mode: 'onChange',
    resolver: zodResolver(schema.full),
    defaultValues: schema.defaults,
  });
  return <FormProvider {...form}>{children}</FormProvider>;
};

describe('AutoragCreate', () => {
  it('should render only the details fields on the first step', () => {
    render(
      <FormWrapper>
        <AutoragCreate />
      </FormWrapper>,
    );

    expect(screen.getByTestId('autorag-name-input')).toBeInTheDocument();
    expect(screen.getByTestId('autorag-description-input')).toBeInTheDocument();
    expect(screen.queryByText('MaaS connection')).not.toBeInTheDocument();
    expect(screen.queryByTestId('maas-secret-selector')).not.toBeInTheDocument();
    expect(screen.queryByTestId('add-maas-connection-button')).not.toBeInTheDocument();
  });
});
