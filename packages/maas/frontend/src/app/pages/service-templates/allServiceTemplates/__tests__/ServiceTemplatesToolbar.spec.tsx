import * as React from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom';
import { mockServiceTemplate } from '~/__mocks__/mockServiceTemplates';
import { initialServiceTemplatesFilterData } from '~/app/pages/service-templates/allServiceTemplates/const';
import ServiceTemplatesToolbar from '~/app/pages/service-templates/allServiceTemplates/ServiceTemplatesToolbar';
import { ServiceTemplateListItem } from '~/app/pages/service-templates/allServiceTemplates/utils';

const template = (
  namespace: string,
  displayName?: string,
  modelDescription?: string,
): ServiceTemplateListItem => ({
  ...mockServiceTemplate({
    id: `template-${namespace}`,
    models: [{ name: 'shared-model', namespace, displayName, unlimited: true }],
  }),
  modelDescription,
});

describe('ServiceTemplatesToolbar', () => {
  const user = userEvent.setup();

  const typeModel = async (serviceTemplates: ServiceTemplateListItem[], text: string) => {
    const onFilterUpdate = jest.fn();
    render(
      <ServiceTemplatesToolbar
        serviceTemplates={serviceTemplates}
        filterData={initialServiceTemplatesFilterData}
        onFilterUpdate={onFilterUpdate}
      />,
    );
    const combobox = within(screen.getByTestId('service-templates-table-toolbar')).getByRole(
      'combobox',
    );
    await user.click(combobox);
    await user.type(combobox, text);
    return onFilterUpdate;
  };

  it.each(['Alpha', 'Beta', 'First description', 'Second description', 'shared-model'])(
    'should find a model name shared by two namespaces with "%s"',
    async (text) => {
      const onFilterUpdate = await typeModel(
        [
          template('ns-a', 'Alpha', 'First description'),
          template('ns-b', 'Beta', 'Second description'),
        ],
        text,
      );

      await user.click(await screen.findByRole('option', { name: 'Alpha' }));

      expect(onFilterUpdate).toHaveBeenCalledWith('model', {
        value: 'shared-model',
        label: 'Alpha',
      });
    },
  );

  it.each([
    ['last', [template('ns-a', 'Alpha'), template('ns-b')]],
    ['first', [template('ns-b'), template('ns-a', 'Alpha')]],
  ])(
    'should keep the display name when the model without one comes %s',
    async (_, serviceTemplates) => {
      await typeModel(serviceTemplates, 'shared');

      expect(await screen.findByRole('option', { name: 'Alpha' })).toBeInTheDocument();
      expect(screen.queryByRole('option', { name: 'shared-model' })).not.toBeInTheDocument();
    },
  );

  it('should show the model name when the model has no display name', async () => {
    await typeModel([template('ns-a')], 'shared');

    expect(await screen.findByRole('option', { name: 'shared-model' })).toBeInTheDocument();
  });
});
