/* eslint-disable camelcase */
import '@testing-library/jest-dom';
import { render, screen, waitFor, within } from '@testing-library/react';
import React from 'react';
import { FormProvider, useForm, useFormContext, useWatch } from 'react-hook-form';
import userEvent from '@testing-library/user-event';
import AutoragExperimentSettingsModelSelection, {
  ModelAccessHelpContent,
} from '~/app/components/configure/AutoragExperimentSettingsModelSelection';
import { ConfigureSchema, createConfigureSchema } from '~/app/schemas/configure.schema';

jest.mock('mod-arch-shared', () => ({
  DashboardPopupIconButton: (props: Record<string, unknown>) => {
    const buttonProps = { ...props };
    delete buttonProps.hasNoPadding;
    return <button {...buttonProps} />;
  },
}));

const schema = createConfigureSchema();
const models = [
  { id: 'model-a', display_name: 'Model A', ready: true },
  { id: 'model-b', description: 'Model B description', ready: true },
  { id: 'model-c', display_name: 'Model C', ready: false },
];

const FormWrapper: React.FC<{
  children: React.ReactNode;
  defaultValues?: Partial<ConfigureSchema>;
}> = ({ children, defaultValues }) => {
  const form = useForm({
    defaultValues: { ...schema.defaults, maas_secret_name: 'maas-secret', ...defaultValues },
  });
  return <FormProvider {...form}>{children}</FormProvider>;
};

const ModelSelectionForm: React.FC<{ availableModels?: typeof models }> = ({
  availableModels = models,
}) => {
  const { control, setValue } = useFormContext<ConfigureSchema>();
  const [generationModels, embeddingModels] = useWatch({
    control,
    name: ['generation_models', 'embedding_models'],
  });

  return (
    <AutoragExperimentSettingsModelSelection
      generationModels={generationModels}
      embeddingModels={embeddingModels}
      models={availableModels}
      modelsLoaded
      modelsLoading={false}
      onGenerationModelsChange={(selectedModels) => setValue('generation_models', selectedModels)}
      onEmbeddingModelsChange={(selectedModels) => setValue('embedding_models', selectedModels)}
    />
  );
};

describe('AutoragExperimentSettingsModelSelection', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('should provide copied feedback when tool-calling guidance is copied', async () => {
    const user = userEvent.setup();
    const writeText = jest.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);

    render(<ModelAccessHelpContent />);

    const copyButton = screen.getByRole('button', { name: 'Copy tool-calling command' });
    await user.click(copyButton);

    expect(writeText).toHaveBeenCalledWith(
      '--enable-auto-tool-choice --tool-call-parser=<model_compatible_parser>',
    );
    expect(await screen.findByRole('status')).toHaveTextContent('Copied!');
  });

  it('should clear copied feedback when a later clipboard write fails', async () => {
    const user = userEvent.setup();
    const writeText = jest
      .spyOn(navigator.clipboard, 'writeText')
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('clipboard unavailable'));

    render(<ModelAccessHelpContent />);

    const copyButton = screen.getByRole('button', { name: 'Copy tool-calling command' });
    await user.click(copyButton);
    expect(await screen.findByRole('status')).toHaveTextContent('Copied!');

    await user.click(copyButton);
    await waitFor(() => expect(screen.queryByRole('status')).not.toBeInTheDocument());
    expect(writeText).toHaveBeenCalledTimes(2);
  });

  it('should show a loading state until available models are loaded', () => {
    render(
      <FormWrapper>
        <AutoragExperimentSettingsModelSelection
          generationModels={['model-a']}
          embeddingModels={['model-b']}
          models={[]}
          modelsLoaded={false}
          modelsLoading
          onGenerationModelsChange={jest.fn()}
          onEmbeddingModelsChange={jest.fn()}
        />
      </FormWrapper>,
    );

    expect(screen.getByTestId('model-selection-empty-state')).toHaveTextContent('Loading models');
    expect(screen.queryByText('Available models are loading.')).not.toBeInTheDocument();
    expect(screen.getByTestId('model-selection-empty-state')).not.toHaveClass('pf-m-warning');
    expect(screen.getByTestId('models-to-test-section')).toHaveClass('pf-v6-u-flex-fill');
    expect(screen.getByTestId('model-selection-empty-state-container')).toHaveClass(
      'pf-v6-u-h-100',
    );
    expect(screen.queryByTestId('llm-selected-count')).not.toBeInTheDocument();
    expect(screen.queryByTestId('models-to-test-label')).not.toBeInTheDocument();
  });

  it('should replace the current model tables with a loading EmptyState during refresh', () => {
    render(
      <FormWrapper>
        <AutoragExperimentSettingsModelSelection
          generationModels={[]}
          embeddingModels={[]}
          models={models}
          modelsLoaded
          modelsLoading
          onGenerationModelsChange={jest.fn()}
          onEmbeddingModelsChange={jest.fn()}
        />
      </FormWrapper>,
    );

    expect(screen.queryByTestId('model-selection-grid')).not.toBeInTheDocument();
    expect(screen.getByTestId('model-selection-empty-state')).toHaveTextContent('Loading models');
  });

  it('should ask the user to select model access before loading models', () => {
    render(
      <FormWrapper>
        <AutoragExperimentSettingsModelSelection
          generationModels={[]}
          embeddingModels={[]}
          models={[]}
          modelsLoaded={false}
          modelsLoading={false}
          hasModelAccess={false}
          onGenerationModelsChange={jest.fn()}
          onEmbeddingModelsChange={jest.fn()}
        />
      </FormWrapper>,
    );

    expect(screen.getByTestId('model-access-required')).toHaveTextContent(
      'Select a model access source to view available models',
    );
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.queryByTestId('models-to-test-label')).not.toBeInTheDocument();
  });

  it('should show a danger EmptyState for a model-load error', () => {
    render(
      <FormWrapper>
        <AutoragExperimentSettingsModelSelection
          generationModels={[]}
          embeddingModels={[]}
          models={[]}
          modelsLoaded={false}
          modelsLoading={false}
          modelsError={new Error('model request failed')}
          onGenerationModelsChange={jest.fn()}
          onEmbeddingModelsChange={jest.fn()}
        />
      </FormWrapper>,
    );

    expect(screen.getByTestId('model-selection-empty-state')).toHaveTextContent(
      'Unable to load MaaS models',
    );
    expect(screen.getByTestId('model-selection-empty-state')).toHaveTextContent(
      'MaaS models could not be loaded. Choose another access option or try again.',
    );
    expect(screen.queryByTestId('model-selection-grid')).not.toBeInTheDocument();
    expect(screen.queryByTestId('models-to-test-label')).not.toBeInTheDocument();
  });

  it('should show the neutral access EmptyState when no access is selected', () => {
    render(
      <FormWrapper>
        <AutoragExperimentSettingsModelSelection
          generationModels={[]}
          embeddingModels={[]}
          models={[]}
          modelsLoaded={false}
          modelsLoading
          modelsError={new Error('model request failed')}
          hasModelAccess={false}
          onGenerationModelsChange={jest.fn()}
          onEmbeddingModelsChange={jest.fn()}
        />
      </FormWrapper>,
    );

    expect(screen.getByTestId('model-access-required')).toBeInTheDocument();
    expect(screen.queryByTestId('models-to-test-label')).not.toBeInTheDocument();
  });

  it('should hide the model tables when a successful result has no selectable models', () => {
    render(
      <FormWrapper>
        <AutoragExperimentSettingsModelSelection
          generationModels={[]}
          embeddingModels={[]}
          models={[{ id: 'unready-model', ready: false }]}
          modelsLoaded
          modelsLoading={false}
          onGenerationModelsChange={jest.fn()}
          onEmbeddingModelsChange={jest.fn()}
        />
      </FormWrapper>,
    );

    expect(screen.queryByTestId('model-selection-grid')).not.toBeInTheDocument();
    expect(screen.getByTestId('model-selection-empty-state')).toHaveTextContent(
      'No models available',
    );
    expect(screen.queryByTestId('models-to-test-label')).not.toBeInTheDocument();
  });

  it('should show the same model list in both panels with independent selection badges', () => {
    render(
      <FormWrapper>
        <ModelSelectionForm />
      </FormWrapper>,
    );

    expect(screen.getAllByTestId('model-row-model-a')).toHaveLength(2);
    expect(screen.getAllByText('Model A')).toHaveLength(2);
    const generationHeading = screen.getByRole('heading', { name: 'Generation models' });
    const generationHelp = screen.getByRole('button', {
      name: 'More information about generation models',
    });
    expect(
      generationHeading.compareDocumentPosition(generationHelp) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    const generationPagination = screen.getByTestId('llm-pagination');
    expect(
      screen.getByRole('navigation', { name: 'Generation models pagination' }),
    ).toBeInTheDocument();
    expect(
      generationHelp.compareDocumentPosition(generationPagination) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(screen.queryByTestId('llm-selected-count')).not.toBeInTheDocument();
    expect(screen.queryByTestId('embedding-selected-count')).not.toBeInTheDocument();
    expect(screen.getByTestId('llm-models-card')).toBeInTheDocument();
    expect(screen.getByTestId('embedding-models-card')).toBeInTheDocument();
    expect(screen.getByTestId('model-selection-grid-container')).toHaveClass(
      'pf-v6-u-h-100',
      'pf-v6-u-min-height',
    );
    expect(screen.getByTestId('model-selection-grid')).toHaveClass(
      'pf-v6-u-flex-fill',
      'pf-v6-u-min-height',
    );
    expect(screen.getByTestId('llm-models-table-container')).toHaveClass(
      'pf-v6-u-flex-fill',
      'pf-v6-u-min-height',
      'pf-v6-u-min-width',
      'pf-v6-u-overflow-auto',
    );
    expect(screen.getByRole('checkbox', { name: 'Select all generation models' })).toHaveAttribute(
      'id',
      'select-all-llm',
    );
    expect(screen.getByRole('checkbox', { name: 'Select all generation models' })).toHaveAttribute(
      'name',
      'select-all-llm',
    );
    expect(screen.getByRole('checkbox', { name: 'Select all embedding models' })).toHaveAttribute(
      'id',
      'select-all-embedding',
    );
    expect(screen.getByRole('checkbox', { name: 'Select all embedding models' })).toHaveAttribute(
      'name',
      'select-all-embedding',
    );
    expect(screen.getByTestId('generation-models')).toHaveClass('pf-m-nowrap');
    const generationControls = screen.getByTestId('llm-selection-controls');
    expect(within(generationControls).queryByTestId('llm-selected-count')).not.toBeInTheDocument();
    expect(within(generationControls).getByTestId('llm-pagination')).toBeInTheDocument();
    expect(screen.getByTestId('embedding-models-table')).toBeInTheDocument();
    expect(screen.getAllByTestId('model-row-model-b')[0].querySelector('span')).toHaveAttribute(
      'title',
      'Model B description',
    );
  });

  it('should keep pagination and sorting independent between model panels', async () => {
    const user = userEvent.setup();
    const availableModels = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => ({
      id: `model-${id}`,
      display_name: `Model ${id.toUpperCase()}`,
      ready: true,
    }));
    render(
      <FormWrapper>
        <ModelSelectionForm availableModels={availableModels} />
      </FormWrapper>,
    );

    const generationTable = screen.getByTestId('llm-models-table');
    const embeddingTable = screen.getByTestId('embedding-models-table');
    expect(within(generationTable).queryByTestId('model-row-model-f')).not.toBeInTheDocument();
    expect(within(embeddingTable).queryByTestId('model-row-model-f')).not.toBeInTheDocument();

    await user.click(
      within(screen.getByTestId('llm-pagination')).getByRole('button', {
        name: 'Go to next page',
      }),
    );

    expect(within(generationTable).getByTestId('model-row-model-f')).toBeInTheDocument();
    expect(within(embeddingTable).queryByTestId('model-row-model-f')).not.toBeInTheDocument();

    await user.click(within(embeddingTable).getByRole('button', { name: /Model name/i }));

    expect(within(embeddingTable).getByTestId('model-row-model-f')).toBeInTheDocument();
    expect(within(generationTable).getByTestId('model-row-model-f')).toBeInTheDocument();
    expect(within(generationTable).getAllByRole('row')).toHaveLength(2);
    expect(
      within(screen.getByTestId('llm-selection-controls')).getByRole('button', {
        name: 'Go to previous page',
      }),
    ).toBeEnabled();
  });

  it('should sort model names by their displayed names', async () => {
    const availableModels = [
      { id: 'model-a', display_name: 'Zulu', ready: true },
      { id: 'model-z', display_name: 'Alpha', ready: true },
    ];
    render(
      <FormWrapper>
        <ModelSelectionForm availableModels={availableModels} />
      </FormWrapper>,
    );

    const rows = within(screen.getByTestId('llm-models-table')).getAllByRole('row');
    expect(rows[1]).toHaveTextContent('Alpha');
    expect(rows[2]).toHaveTextContent('Zulu');
  });

  it.each([
    ['llm', 'llm-selected-count'],
    ['embedding', 'embedding-selected-count'],
  ] as const)(
    'should select all models across pages in the %s panel',
    async (modelType, countTestId) => {
      const user = userEvent.setup();
      const availableModels = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => ({
        id: `model-${id}`,
        display_name: `Model ${id.toUpperCase()}`,
        ready: true,
      }));
      render(
        <FormWrapper>
          <ModelSelectionForm availableModels={availableModels} />
        </FormWrapper>,
      );

      await user.click(
        within(screen.getByTestId(`${modelType}-models-table`)).getAllByRole('checkbox')[0],
      );

      expect(screen.getByTestId(countTestId)).toHaveTextContent('6 selected');

      await user.click(
        within(screen.getByTestId(`${modelType}-pagination`)).getByRole('button', {
          name: 'Go to next page',
        }),
      );

      expect(screen.getByTestId(`${modelType}-model-checkbox-model-f`)).toBeChecked();
    },
  );

  it('should disable a model in the opposite category after it is selected', async () => {
    const user = userEvent.setup();
    render(
      <FormWrapper>
        <ModelSelectionForm />
      </FormWrapper>,
    );

    await user.click(screen.getByTestId('llm-model-checkbox-model-a'));

    expect(screen.getByTestId('llm-selected-count')).toHaveTextContent('1 selected');
    expect(screen.queryByTestId('embedding-selected-count')).not.toBeInTheDocument();
    expect(
      screen.getByRole('checkbox', { name: 'Model A already selected in Generation models' }),
    ).toBeDisabled();
    expect(screen.getAllByText('Already selected in Generation models.')).toHaveLength(1);

    const disabledModelTooltipTrigger = screen.getByTestId(
      'embedding-disabled-model-tooltip-model-a',
    );
    expect(disabledModelTooltipTrigger).toHaveAccessibleName(
      'Model A already selected in Generation models',
    );
    await user.hover(disabledModelTooltipTrigger);
    expect(await screen.findByRole('tooltip')).toHaveTextContent(
      /^This model is already selected as a generation model\./,
    );
    await user.unhover(disabledModelTooltipTrigger);
    await waitFor(() => expect(screen.queryByRole('tooltip')).not.toBeInTheDocument());
  });

  it('should explain why a generation model is disabled when selected as an embedding model', async () => {
    const user = userEvent.setup();
    render(
      <FormWrapper>
        <ModelSelectionForm />
      </FormWrapper>,
    );

    await user.click(screen.getByTestId('embedding-model-checkbox-model-a'));

    const disabledModelTooltipTrigger = screen.getByTestId('llm-disabled-model-tooltip-model-a');
    expect(disabledModelTooltipTrigger).toHaveAccessibleName(
      'Model A already selected in Embedding models',
    );
    await user.hover(disabledModelTooltipTrigger);
    expect(await screen.findByRole('tooltip')).toHaveTextContent(
      /^This model is already selected as an embedding model\./,
    );
    expect(
      screen.getByRole('checkbox', { name: 'Model A already selected in Embedding models' }),
    ).toBeDisabled();
  });

  it('should select only models not selected in the opposite category with select all', async () => {
    const user = userEvent.setup();
    render(
      <FormWrapper>
        <ModelSelectionForm />
      </FormWrapper>,
    );

    await user.click(screen.getByTestId('llm-model-checkbox-model-a'));
    const selectAll = within(screen.getByTestId('embedding-models-table')).getAllByRole(
      'checkbox',
    )[0];
    await user.click(selectAll);

    expect(screen.getByTestId('llm-selected-count')).toHaveTextContent('1 selected');
    expect(screen.getByTestId('embedding-selected-count')).toHaveTextContent('1 selected');
    expect(selectAll).toBeChecked();
    expect(screen.getByTestId('embedding-model-checkbox-model-a')).toBeDisabled();
    expect(screen.getByTestId('embedding-model-checkbox-model-b')).toBeChecked();

    await user.click(selectAll);

    expect(screen.queryByTestId('embedding-selected-count')).not.toBeInTheDocument();
    expect(selectAll).not.toBeChecked();
  });

  it('should disable select all when every eligible model is selected in the opposite category', () => {
    render(
      <FormWrapper defaultValues={{ generation_models: ['model-a', 'model-b'] }}>
        <ModelSelectionForm availableModels={[models[0], models[1]]} />
      </FormWrapper>,
    );

    expect(
      within(screen.getByTestId('embedding-models-table')).getAllByRole('checkbox')[0],
    ).toBeDisabled();
  });

  it('should show an unready model but disable its checkbox with an explanation', () => {
    render(
      <FormWrapper>
        <ModelSelectionForm />
      </FormWrapper>,
    );

    const checkbox = screen.getAllByTestId('model-row-model-c')[0].querySelector('input');
    expect(checkbox).toBeDisabled();
    expect(checkbox).toHaveAccessibleName('Model C not ready');
    expect(screen.getAllByText('Not ready: model is not available for selection.')).toHaveLength(2);
    expect(screen.getAllByTestId('llm-model-unavailable-model-c')).toHaveLength(1);
  });

  it('should exclude unready models from select all and selected counts', async () => {
    const user = userEvent.setup();
    render(
      <FormWrapper>
        <ModelSelectionForm />
      </FormWrapper>,
    );

    await user.click(within(screen.getByTestId('llm-models-table')).getAllByRole('checkbox')[0]);

    expect(screen.getByTestId('llm-selected-count')).toHaveTextContent('2 selected');
    expect(screen.getAllByTestId('model-row-model-c')[0].querySelector('input')).not.toBeChecked();
  });

  it('should show a warning EmptyState when exactly one model is ready', () => {
    render(
      <FormWrapper>
        <AutoragExperimentSettingsModelSelection
          generationModels={[]}
          embeddingModels={[]}
          models={[{ id: 'ready-model', ready: true }]}
          modelsLoaded
          modelsLoading={false}
          onGenerationModelsChange={jest.fn()}
          onEmbeddingModelsChange={jest.fn()}
        />
      </FormWrapper>,
    );

    expect(screen.queryByTestId('model-selection-grid')).not.toBeInTheDocument();
    expect(screen.getByTestId('model-selection-empty-state')).toHaveTextContent(
      'Not enough models available',
    );
    expect(screen.getByTestId('model-selection-empty-state')).toHaveTextContent(
      'This source has only one ready model. Choose another source with at least two ready models.',
    );
  });
});
