import { zodResolver } from '@hookform/resolvers/zod';
import '@testing-library/jest-dom';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import { FormProvider, useForm, type UseFormReturn } from 'react-hook-form';

import AutoragExperimentSettings from '~/app/components/configure/AutoragExperimentSettings';
import { RunTriggeredTrackingContext } from '~/app/context/RunTriggeredTrackingContext';
import { ConfigureSchema, createConfigureSchema } from '~/app/schemas/configure.schema';
import type { MaaSModelAccessSource } from '~/app/types';
import { AUTORAG_EVENTS, TrackingOutcome } from '~/app/utilities/tracking';
import { TrackingProvider } from '~/__tests__/unit/testUtils/TrackingProvider';

const trackEventMock = jest.fn();
const TrackingWrapper: React.FC<React.PropsWithChildren> = ({ children }) => (
  <TrackingProvider trackEvent={trackEventMock}>{children}</TrackingProvider>
);
const renderWithTracking = (ui: React.ReactElement) => render(ui, { wrapper: TrackingWrapper });

jest.mock('mod-arch-shared', () => ({
  DashboardPopupIconButton: (props: Record<string, unknown>) => {
    const buttonProps = { ...props };
    delete buttonProps.hasNoPadding;
    return <button {...buttonProps} />;
  },
}));

jest.mock('~/app/components/configure/AutoragExperimentSettingsModelSelection', () => {
  const MockModelSelection = ({
    generationModels,
    embeddingModels,
    onGenerationModelsChange,
    onEmbeddingModelsChange,
    modelsError,
    hasModelAccess,
    emptyState,
  }: {
    generationModels: string[];
    embeddingModels: string[];
    onGenerationModelsChange: (models: string[]) => void;
    onEmbeddingModelsChange: (models: string[]) => void;
    modelsError?: Error | null;
    hasModelAccess?: boolean;
    emptyState?: {
      title: string;
      description?: React.ReactNode;
      status?: 'danger' | 'warning';
      testId: string;
    };
  }) => (
    <div data-testid="mock-model-selection">
      <span data-testid="draft-generation-values">{generationModels.join(',')}</span>
      <span data-testid="draft-embedding-values">{embeddingModels.join(',')}</span>
      {emptyState ? (
        <div data-testid={emptyState.testId} data-status={emptyState.status}>
          <span data-testid="model-selection-empty-title">{emptyState.title}</span>
          {emptyState.description}
        </div>
      ) : null}
      {!emptyState && hasModelAccess === false ? <div data-testid="model-access-required" /> : null}
      {!emptyState && modelsError ? (
        <div data-testid="mock-model-load-error">Couldn’t load models</div>
      ) : null}
      <button
        data-testid="draft-generation-model"
        onClick={() => onGenerationModelsChange(['draft-generation'])}
      />
      <button
        data-testid="draft-both-models"
        onClick={() => {
          onGenerationModelsChange(['draft-generation']);
          onEmbeddingModelsChange(['draft-embedding']);
        }}
      />
      <button
        data-testid="draft-empty-models"
        onClick={() => {
          onGenerationModelsChange([]);
          onEmbeddingModelsChange([]);
        }}
      />
    </div>
  );
  const MockModelAccessHelpContent = () => (
    <>
      <span>--enable-auto-tool-choice --tool-call-parser=&lt;model_compatible_parser&gt;</span>
      <button type="button" aria-label="Copy tool-calling command">
        Copy to clipboard
      </button>
    </>
  );
  return {
    __esModule: true,
    default: MockModelSelection,
    ModelAccessHelpContent: MockModelAccessHelpContent,
  };
});

jest.mock('~/app/components/common/MaaSConnectionModal', () => {
  const MockMaaSConnectionModal = ({
    onClose,
    onSubmit,
  }: {
    onClose: () => void;
    onSubmit: (secretName: string) => void | Promise<void>;
  }) => (
    <div data-testid="mock-maas-connection-modal">
      <button
        type="button"
        data-testid="mock-submit-maas-connection"
        onClick={async () => {
          await onSubmit('new-connection');
          onClose();
        }}
      />
    </div>
  );

  return { __esModule: true, default: MockMaaSConnectionModal };
});

const configureSchema = createConfigureSchema();
let latestForm: UseFormReturn<ConfigureSchema>;

type FormWrapperProps = {
  children: React.ReactNode;
  defaultValues?: Partial<ConfigureSchema>;
};

const FormWrapper: React.FC<FormWrapperProps> = ({ children, defaultValues }) => {
  const form = useForm({
    mode: 'onChange',
    resolver: zodResolver(configureSchema.full),
    defaultValues: { ...configureSchema.defaults, ...defaultValues },
  });
  latestForm = form as UseFormReturn<ConfigureSchema>;

  return <FormProvider {...form}>{children}</FormProvider>;
};

const defaultProps: React.ComponentProps<typeof AutoragExperimentSettings> = {
  isOpen: true,
  onClose: jest.fn(),
  revertChanges: jest.fn(),
  models: [],
  modelsLoaded: false,
  modelsLoading: false,
  modelsFetching: false,
  namespace: undefined,
  subscriptions: [],
  subscriptionsLoading: false,
  subscriptionsError: null,
  subscriptionsLoaded: false,
  manualSecrets: [],
  connectionsLoading: false,
  connectionsError: null,
  connectionsLoaded: false,
  refreshManualSecrets: jest.fn(),
  onSourceChange: jest.fn(),
};

const ControlledExperimentSettings: React.FC<
  React.ComponentProps<typeof AutoragExperimentSettings>
> = (props) => {
  const [source, setSource] = React.useState(props.source);
  const onSourceChange = (nextSource: MaaSModelAccessSource | undefined) => {
    setSource(nextSource);
    props.onSourceChange?.(nextSource);
  };
  return <AutoragExperimentSettings {...props} source={source} onSourceChange={onSourceChange} />;
};

const renderComponent = (
  props: Partial<typeof defaultProps> = {},
  formWrapperProps: Omit<FormWrapperProps, 'children'> = {},
  options?: { onModelsConfigured?: () => void },
) => {
  const tree = (
    <FormWrapper {...formWrapperProps}>
      <ControlledExperimentSettings {...defaultProps} {...props} />
    </FormWrapper>
  );
  return renderWithTracking(
    options?.onModelsConfigured ? (
      <RunTriggeredTrackingContext.Provider
        value={{
          onKnowledgeSourceConfigured: jest.fn(),
          onEvaluationSourceConfigured: jest.fn(),
          onVectorStoreConfigured: jest.fn(),
          onModelsConfigured: options.onModelsConfigured,
        }}
      >
        {tree}
      </RunTriggeredTrackingContext.Provider>
    ) : (
      tree
    ),
  );
};

describe('AutoragExperimentSettings', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('Rendering', () => {
    it('should render the modal when isOpen is true', () => {
      renderComponent();
      expect(
        screen.getByRole('dialog', { name: 'Select generation and embedding models' }),
      ).toBeInTheDocument();
    });

    it('should render the modal header with the model selection title and description', () => {
      renderComponent();
      expect(screen.getByText('Select generation and embedding models')).toBeInTheDocument();
      expect(
        screen.getByText(
          'Choose at least one generation model and one embedding model. Each model can be selected in only one category.',
        ),
      ).toBeInTheDocument();
      expect(screen.getByTestId('model-requirements-help')).toHaveTextContent(
        'Learn about model requirements',
      );
      expect(screen.getByRole('dialog')).toHaveAttribute(
        'aria-labelledby',
        'autorag-model-selection-modal-title',
      );
      expect(screen.getByRole('dialog')).toHaveAttribute(
        'aria-describedby',
        'autorag-model-selection-modal-description',
      );
      expect(
        screen.getByRole('heading', { name: 'Select generation and embedding models' }),
      ).toHaveAttribute('id', 'autorag-model-selection-modal-title');
      expect(
        document.getElementById('autorag-model-selection-modal-description'),
      ).toHaveTextContent(
        'Choose at least one generation model and one embedding model. Each model can be selected in only one category. Learn about model requirements.',
      );
    });

    it('should render the model selection section', () => {
      renderComponent({ namespace: 'test-namespace' });
      expect(screen.getByTestId('mock-model-selection')).toBeInTheDocument();
      expect(screen.getByRole('heading', { name: 'Model access' })).toBeInTheDocument();
      expect(screen.getByTestId('autorag-model-access-select')).toHaveAttribute(
        'aria-labelledby',
        'autorag-model-access-label autorag-model-access-value',
      );
      expect(screen.getByTestId('model-requirements-help')).toBeInTheDocument();
      expect(screen.queryByText('Candidate models')).not.toBeInTheDocument();
    });

    it('should show universal tool-calling guidance from the inline model requirements link', async () => {
      const user = userEvent.setup();
      renderComponent({ namespace: 'test-namespace' });

      await user.click(screen.getByTestId('model-requirements-help'));

      expect(
        await screen.findByText(
          '--enable-auto-tool-choice --tool-call-parser=<model_compatible_parser>',
        ),
      ).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Copy tool-calling command' })).toBeInTheDocument();
    });

    it('should close model requirements help without closing the tear sheet', async () => {
      const user = userEvent.setup();
      renderComponent({ namespace: 'test-namespace' });

      await user.click(screen.getByTestId('model-requirements-help'));
      expect(
        await screen.findByText(
          '--enable-auto-tool-choice --tool-call-parser=<model_compatible_parser>',
        ),
      ).toBeInTheDocument();

      await user.keyboard('{Escape}');

      await waitFor(() =>
        expect(
          screen.queryByRole('dialog', { name: 'Model requirements' }),
        ).not.toBeInTheDocument(),
      );
      expect(
        screen.getByRole('dialog', { name: 'Select generation and embedding models' }),
      ).toBeInTheDocument();
    });

    it('should return focus to the model access toggle when the source menu closes with Escape', async () => {
      const user = userEvent.setup();
      renderComponent({
        namespace: 'test-namespace',
        subscriptions: [
          {
            name: 'enterprise',
            displayName: 'Enterprise',
            priority: 1,
            secretName: 'autorag-maas-enterprise-a1b2c3d4',
          },
        ],
        subscriptionsLoaded: true,
      });

      const toggle = screen.getByTestId('autorag-model-access-select');
      await user.click(toggle);
      const option = screen.getByTestId('autorag-subscription-option-enterprise');
      const optionButton = option.querySelector('button');
      expect(optionButton).not.toBeNull();
      optionButton?.focus();

      await user.keyboard('{Escape}');

      expect(toggle).toHaveFocus();
    });

    it('should render Save and Cancel buttons', () => {
      renderComponent();
      expect(screen.getByTestId('experiment-settings-save')).toBeInTheDocument();
      expect(screen.getByTestId('experiment-settings-cancel')).toBeInTheDocument();
    });
  });

  describe('Save and Cancel actions', () => {
    /* eslint-disable camelcase -- generation_models/embedding_models are schema field names */
    it('should disable the Save button when no changes have been made', () => {
      renderComponent();
      expect(screen.getByTestId('experiment-settings-save')).toBeDisabled();
    });

    it('should keep the Save button disabled when only generation models are selected', async () => {
      renderComponent({}, { defaultValues: { generation_models: ['gpt-4'] } });

      await waitFor(() => {
        expect(screen.getByTestId('experiment-settings-save')).toBeDisabled();
      });
    });

    it('should keep the Save button disabled when only embedding models are selected', async () => {
      renderComponent({}, { defaultValues: { embedding_models: ['minilm-v2'] } });

      await waitFor(() => {
        expect(screen.getByTestId('experiment-settings-save')).toBeDisabled();
      });
    });

    it('should enable the Save button when generation and embedding models are selected', async () => {
      renderComponent(
        {},
        {
          defaultValues: {
            generation_models: ['gpt-4'],
            embedding_models: ['minilm-v2'],
          },
        },
      );

      await waitFor(() => {
        expect(screen.getByTestId('experiment-settings-save')).toBeEnabled();
      });
    });

    it('should disable Save when a refreshed subscription list removes the selected source', async () => {
      const { rerender } = renderComponent(
        {
          namespace: 'test-namespace',
          source: { kind: 'subscription', name: 'enterprise', label: 'Enterprise' },
          subscriptions: [
            {
              name: 'enterprise',
              displayName: 'Enterprise',
              priority: 1,
              secretName: 'enterprise-secret',
            },
          ],
          subscriptionsLoaded: true,
          models: [
            { id: 'generation-model', ready: true },
            { id: 'embedding-model', ready: true },
          ],
          modelsLoaded: true,
        },
        {
          defaultValues: {
            generation_models: ['generation-model'],
            embedding_models: ['embedding-model'],
          },
        },
      );

      await waitFor(() => {
        expect(screen.getByTestId('experiment-settings-save')).toBeEnabled();
      });

      rerender(
        <FormWrapper
          defaultValues={{
            generation_models: ['generation-model'],
            embedding_models: ['embedding-model'],
          }}
        >
          <ControlledExperimentSettings
            {...defaultProps}
            namespace="test-namespace"
            source={{ kind: 'subscription', name: 'enterprise', label: 'Enterprise' }}
            subscriptions={[]}
            subscriptionsLoaded
            models={[
              { id: 'generation-model', ready: true },
              { id: 'embedding-model', ready: true },
            ]}
            modelsLoaded
          />
        </FormWrapper>,
      );

      await waitFor(() => {
        expect(screen.getByTestId('experiment-settings-save')).toBeDisabled();
        expect(screen.getByTestId('model-selection-empty-state')).toHaveTextContent(
          'Model access unavailable',
        );
      });
    });

    it('should keep a selected subscription pending instead of missing during a background refetch', () => {
      renderComponent(
        {
          namespace: 'test-namespace',
          source: { kind: 'subscription', name: 'enterprise', label: 'Enterprise' },
          subscriptions: [
            {
              name: 'enterprise',
              displayName: 'Enterprise',
              priority: 1,
              secretName: 'enterprise-secret',
            },
          ],
          subscriptionsLoaded: true,
          subscriptionsLoading: true,
          models: [
            { id: 'generation-model', ready: true },
            { id: 'embedding-model', ready: true },
          ],
          modelsLoaded: true,
        },
        {
          defaultValues: {
            generation_models: ['generation-model'],
            embedding_models: ['embedding-model'],
          },
        },
      );

      expect(screen.getByTestId('experiment-settings-save')).toBeDisabled();
      expect(screen.getByTestId('model-access-loading')).toHaveTextContent('Loading model access');
    });

    it('should keep a selected subscription blocked without calling it missing after an access-list error', () => {
      renderComponent(
        {
          namespace: 'test-namespace',
          source: { kind: 'subscription', name: 'enterprise', label: 'Enterprise' },
          subscriptions: [
            {
              name: 'enterprise',
              displayName: 'Enterprise',
              priority: 1,
              secretName: 'enterprise-secret',
            },
          ],
          subscriptionsLoaded: true,
          subscriptionsError: new Error('subscriptions unavailable'),
          models: [
            { id: 'generation-model', ready: true },
            { id: 'embedding-model', ready: true },
          ],
          modelsLoaded: true,
        },
        {
          defaultValues: {
            generation_models: ['generation-model'],
            embedding_models: ['embedding-model'],
          },
        },
      );

      expect(screen.getByTestId('experiment-settings-save')).toBeDisabled();
      expect(screen.getByTestId('model-access-error')).toHaveTextContent(
        'Unable to load subscriptions',
      );
    });

    it('should block a selected manual connection during a background refresh', () => {
      renderComponent(
        {
          namespace: 'test-namespace',
          source: { kind: 'secret', name: 'manual-maas', label: 'Manual MaaS' },
          manualSecrets: [{ uuid: 'manual-1', name: 'manual-maas', type: 'maas' }],
          connectionsLoaded: true,
          connectionsLoading: true,
          models: [
            { id: 'generation-model', ready: true },
            { id: 'embedding-model', ready: true },
          ],
          modelsLoaded: true,
        },
        {
          defaultValues: {
            generation_models: ['generation-model'],
            embedding_models: ['embedding-model'],
          },
        },
      );

      expect(screen.getByTestId('experiment-settings-save')).toBeDisabled();
      expect(screen.getByTestId('model-access-loading')).toHaveTextContent('Loading model access');
    });

    it('should block a selected manual connection after an access-list error', () => {
      renderComponent(
        {
          namespace: 'test-namespace',
          source: { kind: 'secret', name: 'manual-maas', label: 'Manual MaaS' },
          manualSecrets: [{ uuid: 'manual-1', name: 'manual-maas', type: 'maas' }],
          connectionsLoaded: true,
          connectionsError: new Error('connections unavailable'),
          models: [
            { id: 'generation-model', ready: true },
            { id: 'embedding-model', ready: true },
          ],
          modelsLoaded: true,
        },
        {
          defaultValues: {
            generation_models: ['generation-model'],
            embedding_models: ['embedding-model'],
          },
        },
      );

      expect(screen.getByTestId('experiment-settings-save')).toBeDisabled();
      expect(screen.getByTestId('model-access-error')).toHaveTextContent(
        'Unable to load MaaS connections',
      );
    });

    it('should resolve restored overlaps in favor of generation models', () => {
      renderComponent(
        {},
        {
          defaultValues: {
            generation_models: ['shared-model'],
            embedding_models: ['shared-model', 'embedding-model'],
          },
        },
      );

      expect(screen.getByTestId('draft-generation-values')).toHaveTextContent('shared-model');
      expect(screen.getByTestId('draft-embedding-values')).toHaveTextContent('embedding-model');
      expect(screen.getByTestId('draft-embedding-values')).not.toHaveTextContent('shared-model');
    });

    it('should call revertChanges and onClose when Cancel is clicked', async () => {
      const user = userEvent.setup();
      renderComponent();

      await user.click(screen.getByTestId('experiment-settings-cancel'));
      expect(defaultProps.revertChanges).toHaveBeenCalledTimes(1);
      expect(defaultProps.onClose).toHaveBeenCalledTimes(1);
    });
    /* eslint-enable camelcase */
  });

  describe('AutoRAG Models Selected tracking', () => {
    /* eslint-disable camelcase -- generation_models/embedding_models are schema field names */
    it('should fire with outcome: submit and correct counts when Save is clicked', async () => {
      const user = userEvent.setup();
      renderComponent(
        {},
        {
          defaultValues: {
            generation_models: ['gpt-4'],
            embedding_models: ['text-embedding-3', 'minilm-v2'],
          },
        },
      );

      await user.click(screen.getByTestId('experiment-settings-save'));

      expect(trackEventMock).toHaveBeenCalledWith(AUTORAG_EVENTS.MODELS_SELECTED, {
        countOfFoundationModels: 1,
        countOfEmbeddingModels: 2,
        outcome: TrackingOutcome.submit,
        success: true,
      });
      expect(defaultProps.onClose).toHaveBeenCalledTimes(1);
    });

    it('should save valid unchanged model selections when the modal opens', async () => {
      const user = userEvent.setup();
      renderComponent(
        {},
        {
          defaultValues: {
            generation_models: ['gpt-4'],
            embedding_models: ['minilm-v2'],
          },
        },
      );

      await waitFor(() => {
        expect(screen.getByTestId('experiment-settings-save')).toBeEnabled();
      });
      await user.click(screen.getByTestId('experiment-settings-save'));

      expect(trackEventMock).toHaveBeenCalledWith(
        AUTORAG_EVENTS.MODELS_SELECTED,
        expect.objectContaining({
          countOfFoundationModels: 1,
          countOfEmbeddingModels: 1,
          outcome: TrackingOutcome.submit,
        }),
      );
      expect(defaultProps.onClose).toHaveBeenCalledTimes(1);
    });

    it('should remove model selections that become unavailable while the tear sheet is open', async () => {
      const result = renderComponent(
        {
          namespace: 'test-namespace',
          modelsLoaded: true,
          models: [
            { id: 'gpt-4', ready: true },
            { id: 'minilm-v2', ready: true },
          ],
          source: { kind: 'subscription', name: 'enterprise', label: 'Enterprise' },
        },
        {
          defaultValues: {
            generation_models: ['gpt-4'],
            embedding_models: ['minilm-v2'],
          },
        },
      );

      await waitFor(() => {
        expect(screen.getByTestId('experiment-settings-save')).toBeEnabled();
      });

      result.rerender(
        <FormWrapper>
          <ControlledExperimentSettings
            {...defaultProps}
            namespace="test-namespace"
            modelsLoaded
            models={[
              { id: 'gpt-4', ready: false },
              { id: 'minilm-v2', ready: true },
            ]}
            source={{ kind: 'subscription', name: 'enterprise', label: 'Enterprise' }}
          />
        </FormWrapper>,
      );

      await waitFor(() => {
        expect(screen.getByTestId('draft-generation-values')).toBeEmptyDOMElement();
      });
      expect(screen.getByTestId('draft-embedding-values')).toHaveTextContent('minilm-v2');
      expect(screen.getByTestId('experiment-settings-save')).toBeDisabled();
    });

    it('should keep draft selections out of the parent form until Save', async () => {
      const user = userEvent.setup();
      renderComponent(
        {},
        {
          defaultValues: {
            generation_models: ['saved-generation'],
            embedding_models: ['saved-embedding'],
          },
        },
      );

      await user.click(screen.getByTestId('draft-both-models'));

      expect(latestForm.getValues('generation_models')).toEqual(['saved-generation']);
      expect(latestForm.getValues('embedding_models')).toEqual(['saved-embedding']);
    });

    it('should commit both draft selections when Save is clicked', async () => {
      const user = userEvent.setup();
      renderComponent(
        {},
        {
          defaultValues: {
            generation_models: ['saved-generation'],
            embedding_models: ['saved-embedding'],
          },
        },
      );

      await user.click(screen.getByTestId('draft-both-models'));
      await user.click(screen.getByTestId('experiment-settings-save'));

      expect(latestForm.getValues('generation_models')).toEqual(['draft-generation']);
      expect(latestForm.getValues('embedding_models')).toEqual(['draft-embedding']);
    });

    it('should not fire a submit event or close when Save is clicked with zero models selected', async () => {
      renderComponent(
        {},
        {
          defaultValues: { generation_models: ['gpt-4'], embedding_models: ['minilm-v2'] },
        },
      );

      await userEvent.setup().click(screen.getByTestId('draft-empty-models'));

      expect(trackEventMock).not.toHaveBeenCalledWith(
        AUTORAG_EVENTS.MODELS_SELECTED,
        expect.objectContaining({ outcome: TrackingOutcome.submit }),
      );
      expect(defaultProps.onClose).not.toHaveBeenCalled();

      await waitFor(() => {
        expect(screen.getByTestId('experiment-settings-save')).toBeDisabled();
      });
    });

    it('should disable Save when model loading fails', () => {
      renderComponent(
        {
          namespace: 'test-namespace',
          modelsLoaded: false,
          modelsLoading: false,
          modelsError: new Error('model request failed'),
          source: { kind: 'subscription', name: 'enterprise', label: 'Enterprise' },
        },
        {
          defaultValues: {
            generation_models: ['gpt-4'],
            embedding_models: ['minilm-v2'],
          },
        },
      );

      expect(screen.getByTestId('experiment-settings-save')).toBeDisabled();
    });

    it('should disable Save while required source models are loading', () => {
      renderComponent(
        {
          namespace: 'test-namespace',
          models: [
            { id: 'gpt-4', ready: true },
            { id: 'minilm-v2', ready: true },
          ],
          modelsLoaded: false,
          modelsLoading: true,
          source: { kind: 'subscription', name: 'enterprise', label: 'Enterprise' },
        },
        {
          defaultValues: {
            generation_models: ['gpt-4'],
            embedding_models: ['minilm-v2'],
          },
        },
      );

      expect(screen.getByTestId('experiment-settings-save')).toBeDisabled();
    });

    it('should disable Save while required source models are refreshing', () => {
      renderComponent(
        {
          namespace: 'test-namespace',
          models: [
            { id: 'gpt-4', ready: true },
            { id: 'minilm-v2', ready: true },
          ],
          modelsLoaded: true,
          modelsLoading: false,
          modelsFetching: true,
          source: { kind: 'subscription', name: 'enterprise', label: 'Enterprise' },
        },
        {
          defaultValues: {
            generation_models: ['gpt-4'],
            embedding_models: ['minilm-v2'],
          },
        },
      );

      expect(screen.getByTestId('experiment-settings-save')).toBeDisabled();
    });

    it('should keep an explicitly selected subscription out of the form until Save', async () => {
      const user = userEvent.setup();
      const onSourceChange = jest.fn();
      renderComponent(
        {
          namespace: 'test-namespace',
          models: [
            { id: 'gpt-4', ready: true },
            { id: 'minilm-v2', ready: true },
            { id: 'draft-generation', ready: true },
            { id: 'draft-embedding', ready: true },
          ],
          modelsLoaded: true,
          subscriptions: [
            {
              name: 'enterprise',
              displayName: 'Enterprise subscription',
              priority: 10,
              secretName: 'autorag-maas-enterprise-a1b2c3d4',
            },
          ],
          onSourceChange,
        },
        {
          defaultValues: {
            generation_models: ['gpt-4'],
            embedding_models: ['minilm-v2'],
          },
        },
      );

      await user.click(screen.getByTestId('autorag-model-access-select'));
      const subscriptionOption = screen.getByTestId('autorag-subscription-option-enterprise');
      await user.click(subscriptionOption.querySelector('button') ?? subscriptionOption);
      await waitFor(() => {
        expect(screen.getByTestId('autorag-model-access-select')).toHaveTextContent(
          'Enterprise subscription',
        );
      });
      expect(latestForm.getValues('maas_subscription')).toBe('');
      expect(latestForm.getValues('maas_secret_name')).toBe('');
      expect(onSourceChange).toHaveBeenCalledWith(
        expect.objectContaining({ kind: 'subscription', name: 'enterprise' }),
      );

      await user.click(screen.getByTestId('draft-both-models'));
      await user.click(screen.getByTestId('experiment-settings-save'));

      expect(latestForm.getValues('generation_models')).toEqual(['draft-generation']);
      expect(latestForm.getValues('embedding_models')).toEqual(['draft-embedding']);
      expect(latestForm.getValues('maas_subscription')).toBe('enterprise');
      expect(latestForm.getValues('maas_secret_name')).toBe('');
    });

    it('should not select a source before the user chooses one', async () => {
      const user = userEvent.setup();
      renderComponent(
        {
          namespace: 'test-namespace',
          subscriptions: [
            {
              name: 'enterprise',
              displayName: 'Enterprise subscription',
              priority: 10,
              secretName: 'autorag-maas-enterprise-a1b2c3d4',
            },
          ],
        },
        {
          defaultValues: {
            generation_models: ['gpt-4'],
            embedding_models: ['minilm-v2'],
          },
        },
      );

      expect(screen.getByTestId('autorag-model-access-select')).toHaveTextContent(
        'Select a subscription or connection',
      );
      expect(latestForm.getValues('maas_subscription')).toBe('');
      expect(latestForm.getValues('maas_secret_name')).toBe('');
      await user.click(screen.getByTestId('experiment-settings-cancel'));

      expect(latestForm.getValues('maas_subscription')).toBe('');
      expect(latestForm.getValues('maas_secret_name')).toBe('');
    });

    it('should clear draft models and commit a manually selected source on Save', async () => {
      const user = userEvent.setup();
      const onSourceChange = jest.fn();
      renderComponent(
        {
          namespace: 'test-namespace',
          models: [
            { id: 'gpt-4', ready: true },
            { id: 'minilm-v2', ready: true },
            { id: 'draft-generation', ready: true },
            { id: 'draft-embedding', ready: true },
          ],
          modelsLoaded: true,
          subscriptions: [
            {
              name: 'enterprise',
              displayName: 'Enterprise subscription',
              priority: 10,
              secretName: 'autorag-maas-enterprise-a1b2c3d4',
            },
          ],
          manualSecrets: [{ uuid: 'manual-1', name: 'manual-maas', type: 'maas' }],
          onSourceChange,
        },
        {
          defaultValues: {
            generation_models: ['gpt-4'],
            embedding_models: ['minilm-v2'],
          },
        },
      );

      await user.click(screen.getByTestId('autorag-model-access-select'));
      const manualOption = screen.getByTestId('autorag-secret-option-manual-maas');
      await user.click(manualOption.querySelector('button') ?? manualOption);

      await waitFor(() => {
        expect(screen.getByTestId('draft-generation-values')).not.toHaveTextContent('gpt-4');
        expect(screen.getByTestId('draft-embedding-values')).not.toHaveTextContent('minilm-v2');
        expect(onSourceChange).toHaveBeenLastCalledWith(
          expect.objectContaining({ kind: 'secret', name: 'manual-maas' }),
        );
      });

      await user.click(screen.getByTestId('draft-both-models'));
      await user.click(screen.getByTestId('experiment-settings-save'));

      expect(latestForm.getValues('generation_models')).toEqual(['draft-generation']);
      expect(latestForm.getValues('embedding_models')).toEqual(['draft-embedding']);
      expect(latestForm.getValues('maas_subscription')).toBe('');
      expect(latestForm.getValues('maas_secret_name')).toBe('manual-maas');
    });

    it('should select a newly added connection and clear draft models before Save', async () => {
      const user = userEvent.setup();
      const refreshManualSecrets = jest
        .fn()
        .mockResolvedValue([
          { uuid: 'new-1', name: 'new-connection', displayName: 'New connection', type: 'maas' },
        ]);
      renderComponent(
        {
          namespace: 'test-namespace',
          models: [
            { id: 'saved-generation', ready: true },
            { id: 'saved-embedding', ready: true },
            { id: 'draft-generation', ready: true },
            { id: 'draft-embedding', ready: true },
          ],
          modelsLoaded: true,
          refreshManualSecrets,
        },
        {
          defaultValues: {
            generation_models: ['saved-generation'],
            embedding_models: ['saved-embedding'],
          },
        },
      );

      await user.click(screen.getByTestId('autorag-add-connection'));
      await user.click(screen.getByTestId('mock-submit-maas-connection'));

      await waitFor(() => {
        expect(refreshManualSecrets).toHaveBeenCalledTimes(1);
        expect(screen.getByTestId('autorag-model-access-select')).toHaveTextContent(
          'New connection',
        );
        expect(screen.getByTestId('draft-generation-values')).toBeEmptyDOMElement();
        expect(screen.getByTestId('draft-embedding-values')).toBeEmptyDOMElement();
      });
      expect(latestForm.getValues('maas_secret_name')).toBe('');

      await user.click(screen.getByTestId('draft-both-models'));
      await user.click(screen.getByTestId('experiment-settings-save'));

      expect(latestForm.getValues('maas_subscription')).toBe('');
      expect(latestForm.getValues('maas_secret_name')).toBe('new-connection');
    });

    it('should clear a model-load error after another access option is selected', async () => {
      const user = userEvent.setup();
      const accessProps = {
        namespace: 'test-namespace',
        models: [
          { id: 'saved-generation', ready: true },
          { id: 'saved-embedding', ready: true },
          { id: 'draft-generation', ready: true },
          { id: 'draft-embedding', ready: true },
        ],
        modelsError: new Error('401 Unauthorized'),
        source: { kind: 'subscription' as const, name: 'enterprise', label: 'Enterprise' },
        subscriptions: [
          {
            name: 'enterprise',
            displayName: 'Enterprise subscription',
            priority: 10,
            secretName: 'autorag-maas-enterprise-a1b2c3d4',
          },
        ],
        manualSecrets: [{ uuid: 'manual-1', name: 'manual-maas', type: 'maas' as const }],
      };
      const result = renderComponent(accessProps, {
        defaultValues: {
          generation_models: ['saved-generation'],
          embedding_models: ['saved-embedding'],
        },
      });

      expect(screen.getByTestId('model-selection-empty-state')).toHaveTextContent(
        'MaaS authorization failed',
      );
      await user.click(screen.getByTestId('autorag-model-access-select'));
      const manualOption = screen.getByTestId('autorag-secret-option-manual-maas');
      await user.click(manualOption.querySelector('button') ?? manualOption);

      result.rerender(
        <FormWrapper>
          <ControlledExperimentSettings
            {...defaultProps}
            {...accessProps}
            modelsLoaded
            modelsError={null}
          />
        </FormWrapper>,
      );

      await waitFor(() => {
        expect(screen.queryByTestId('model-selection-empty-state')).not.toBeInTheDocument();
        expect(screen.getByTestId('autorag-model-access-select')).toHaveTextContent('manual-maas');
      });
      await user.click(screen.getByTestId('draft-both-models'));
      await user.click(screen.getByTestId('experiment-settings-save'));

      expect(latestForm.getValues('maas_subscription')).toBe('');
      expect(latestForm.getValues('maas_secret_name')).toBe('manual-maas');
    });

    it('should not default to a manual connection after subscription discovery completes', async () => {
      const { rerender } = renderComponent({
        namespace: 'test-namespace',
        subscriptionsLoading: true,
        manualSecrets: [{ uuid: 'manual-1', name: 'manual-maas', type: 'maas' }],
      });

      expect(screen.getByTestId('autorag-model-access-select')).toHaveTextContent(
        'Select a subscription or connection',
      );

      rerender(
        <FormWrapper>
          <ControlledExperimentSettings
            {...defaultProps}
            namespace="test-namespace"
            subscriptionsLoading={false}
            subscriptions={[
              {
                name: 'enterprise',
                displayName: 'Enterprise subscription',
                priority: 10,
                secretName: 'autorag-maas-enterprise-a1b2c3d4',
              },
            ]}
            manualSecrets={[{ uuid: 'manual-1', name: 'manual-maas', type: 'maas' }]}
          />
        </FormWrapper>,
      );

      await waitFor(() => {
        expect(screen.getByTestId('autorag-model-access-select')).toHaveTextContent(
          'Select a subscription or connection',
        );
      });
    });

    it('should preserve a manual source selected while subscriptions are loading', async () => {
      const user = userEvent.setup();
      const generatedSecretName = 'autorag-maas-enterprise-a1b2c3d4';
      const manualSecrets = [
        {
          uuid: 'generated-1',
          name: generatedSecretName,
          type: 'maas' as const,
          generatedBy: 'autorag' as const,
          maasSubscription: 'enterprise',
        },
        { uuid: 'manual-1', name: 'manual-maas', type: 'maas' as const },
      ];
      const { rerender } = renderComponent(
        {
          namespace: 'test-namespace',
          subscriptionsLoading: true,
          manualSecrets,
        },
        {
          defaultValues: {
            maas_secret_name: generatedSecretName,
            generation_models: ['gpt-4'],
            embedding_models: ['minilm-v2'],
          },
        },
      );

      await user.click(screen.getByTestId('autorag-model-access-select'));
      const manualOption = screen.getByTestId('autorag-secret-option-manual-maas');
      await user.click(manualOption.querySelector('button') ?? manualOption);

      await waitFor(() => {
        expect(screen.getByTestId('autorag-model-access-select')).toHaveTextContent('manual-maas');
      });

      rerender(
        <FormWrapper>
          <ControlledExperimentSettings
            {...defaultProps}
            namespace="test-namespace"
            subscriptionsLoading={false}
            subscriptions={[
              {
                name: 'enterprise',
                displayName: 'Enterprise subscription',
                priority: 10,
                secretName: generatedSecretName,
              },
            ]}
            manualSecrets={manualSecrets}
          />
        </FormWrapper>,
      );

      await waitFor(() => {
        expect(screen.getByTestId('autorag-model-access-select')).toHaveTextContent('manual-maas');
      });
    });

    it('should restore a persisted manual source while subscriptions are loading', async () => {
      renderComponent(
        {
          namespace: 'test-namespace',
          subscriptionsLoading: true,
          manualSecrets: [{ uuid: 'manual-1', name: 'manual-maas', type: 'maas' }],
          connectionsLoaded: true,
        },
        {
          defaultValues: {
            maas_secret_name: 'manual-maas',
            generation_models: ['gpt-4'],
            embedding_models: ['minilm-v2'],
          },
        },
      );

      await waitFor(() => {
        expect(screen.getByTestId('autorag-model-access-select')).toHaveTextContent('manual-maas');
      });
    });

    it('should keep an unmarked manual Secret selectable when its name matches a subscription Secret name', async () => {
      const user = userEvent.setup();
      renderComponent(
        {
          namespace: 'test-namespace',
          subscriptions: [
            {
              name: 'enterprise',
              displayName: 'Enterprise subscription',
              priority: 10,
              secretName: 'maas-secret',
            },
          ],
          subscriptionsLoaded: true,
          manualSecrets: [{ uuid: 'manual-1', name: 'maas-secret', type: 'maas' }],
          connectionsLoaded: true,
          models: [
            { id: 'draft-generation', ready: true },
            { id: 'draft-embedding', ready: true },
          ],
          modelsLoaded: true,
        },
        {
          defaultValues: {
            generation_models: [],
            embedding_models: [],
          },
        },
      );

      expect(latestForm.getValues('maas_secret_name')).toBe('');
      await user.click(screen.getByTestId('autorag-model-access-select'));
      const manualOption = screen.getByTestId('autorag-secret-option-maas-secret');
      expect(manualOption).toBeInTheDocument();
      await user.click(manualOption.querySelector('button') ?? manualOption);
      await user.click(screen.getByTestId('draft-both-models'));
      await user.click(screen.getByTestId('experiment-settings-save'));

      expect(latestForm.getValues('maas_secret_name')).toBe('maas-secret');
      expect(latestForm.getValues('maas_subscription')).toBe('');
    });

    it('should show disabled empty entries without unavailable warning alerts', async () => {
      const user = userEvent.setup();
      renderComponent({ namespace: 'test-namespace' });

      expect(screen.getByTestId('autorag-add-connection')).toHaveTextContent(
        'Add other model access',
      );
      expect(screen.getByTestId('autorag-add-connection')).toHaveClass('pf-m-secondary');
      expect(screen.getByTestId('autorag-model-access-controls')).toHaveClass('pf-m-gap-sm');
      await user.click(screen.getByTestId('autorag-model-access-select'));

      expect(screen.getByTestId('autorag-no-subscriptions-option')).toHaveTextContent(
        'No subscriptions available',
      );
      expect(screen.getByTestId('autorag-no-connections-option')).toHaveTextContent(
        'No connections available',
      );
      expect(
        screen.getByTestId('autorag-no-subscriptions-option').querySelector('button'),
      ).toBeDisabled();
      expect(
        screen.getByTestId('autorag-no-connections-option').querySelector('button'),
      ).toBeDisabled();
      expect(screen.queryByTestId('autorag-subscriptions-error')).not.toBeInTheDocument();
      expect(screen.queryByTestId('autorag-generated-source-unavailable')).not.toBeInTheDocument();
    });

    it('should keep the empty subscription entry when a persisted subscription is unavailable', async () => {
      const user = userEvent.setup();
      renderComponent(
        {
          namespace: 'test-namespace',
          subscriptions: [],
          subscriptionsLoaded: true,
          connectionsLoaded: true,
        },
        {
          defaultValues: {
            maas_subscription: 'enterprise',
          },
        },
      );

      await waitFor(() =>
        expect(screen.getByTestId('autorag-model-access-select')).toHaveTextContent(
          'enterprise (temporarily unavailable)',
        ),
      );
      await user.click(screen.getByTestId('autorag-model-access-select'));

      expect(screen.getByTestId('autorag-no-subscriptions-option')).toBeInTheDocument();
      expect(screen.getByTestId('autorag-subscription-option-enterprise')).toBeInTheDocument();
      expect(
        screen.getByTestId('autorag-subscription-option-enterprise').querySelector('button'),
      ).toBeDisabled();
    });

    it('should show empty access entries while their lists are loading without options', async () => {
      const user = userEvent.setup();
      renderComponent({
        namespace: 'test-namespace',
        subscriptionsLoading: true,
        manualSecrets: [
          {
            uuid: 'connection-1',
            name: 'nov-25',
            type: 'maas',
          },
        ],
      });

      await user.click(screen.getByTestId('autorag-model-access-select'));

      expect(screen.getByTestId('autorag-no-subscriptions-option')).toBeInTheDocument();
      expect(screen.queryByTestId('autorag-no-connections-option')).not.toBeInTheDocument();
      expect(screen.getByTestId('autorag-secret-option-nov-25')).toBeInTheDocument();
    });

    it('should disable cached manual options while the connection list refresh has failed', async () => {
      const user = userEvent.setup();
      renderComponent({
        namespace: 'test-namespace',
        manualSecrets: [{ uuid: 'connection-1', name: 'nov-25', type: 'maas' }],
        connectionsError: new Error('connections unavailable'),
      });

      await user.click(screen.getByTestId('autorag-model-access-select'));

      expect(
        screen.getByTestId('autorag-secret-option-nov-25').querySelector('button'),
      ).toBeDisabled();
    });

    it('should keep the default helper text and show the access-loading EmptyState', async () => {
      const { rerender } = renderComponent({
        namespace: 'test-namespace',
        subscriptionsLoading: true,
        connectionsLoading: true,
      });

      expect(screen.getByTestId('autorag-model-access-helper')).toHaveTextContent(
        'Choose a subscription or connection to load available models.',
      );
      expect(screen.getByTestId('model-access-loading')).toHaveTextContent('Loading model access');

      rerender(
        <FormWrapper>
          <ControlledExperimentSettings
            {...defaultProps}
            namespace="test-namespace"
            subscriptionsLoading={false}
            connectionsLoading
          />
        </FormWrapper>,
      );

      expect(screen.getByTestId('model-access-loading')).toHaveTextContent('Loading model access');
      expect(screen.getByTestId('autorag-model-access-helper')).toBeInTheDocument();
    });

    it('should show a categorized model error EmptyState without an Alert', () => {
      renderComponent({
        namespace: 'test-namespace',
        source: { kind: 'subscription', name: 'enterprise', label: 'Enterprise' },
        modelsLoaded: true,
        modelsError: new Error('401 Unauthorized'),
      });

      expect(screen.getByTestId('model-selection-empty-state')).toHaveTextContent(
        'MaaS authorization failed',
      );
      expect(screen.getByTestId('model-selection-empty-state')).toHaveTextContent(
        'MaaS authorization failed. If you’re using a subscription, make sure it’s active and available to you. If you’re using a connection, verify that its API key is valid and not expired, then try again.',
      );
      expect(screen.getByTestId('autorag-model-access-helper')).toBeInTheDocument();
      expect(screen.getByTestId('autorag-model-access-select')).toHaveClass('pf-m-danger');
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('should combine access-list failures in one danger EmptyState', () => {
      renderComponent({
        namespace: 'test-namespace',
        subscriptionsError: new Error('subscriptions unavailable'),
        connectionsError: new Error('connections unavailable'),
      });

      expect(screen.getByTestId('model-access-error')).toHaveTextContent(
        'Unable to load model access',
      );
      expect(screen.getByTestId('model-access-error')).toHaveTextContent(
        'MaaS subscriptions could not be loaded. Try again or choose a MaaS connection.',
      );
      expect(screen.getByTestId('model-access-error')).toHaveTextContent(
        'MaaS connections could not be loaded. Try again.',
      );
      expect(screen.getByTestId('autorag-model-access-select')).toHaveClass('pf-m-danger');
      expect(screen.getByTestId('autorag-model-access-helper')).toBeInTheDocument();
    });

    it('should refetch models when the failed source is selected again', async () => {
      const user = userEvent.setup();
      const refetchModels = jest.fn().mockResolvedValue(undefined);
      renderComponent({
        namespace: 'test-namespace',
        subscriptions: [
          {
            name: 'enterprise',
            displayName: 'Enterprise',
            priority: 1,
            secretName: 'generated-enterprise',
          },
        ],
        source: { kind: 'subscription', name: 'enterprise', label: 'Enterprise' },
        modelsLoaded: true,
        modelsError: new Error('model request failed'),
        refetchModels,
      });

      await user.click(screen.getByTestId('autorag-model-access-select'));
      const option = screen.getByTestId('autorag-subscription-option-enterprise');
      await user.click(option.querySelector('button') ?? option);

      expect(refetchModels).toHaveBeenCalledTimes(1);
    });

    it('should show a model-loading EmptyState for the selected access source', () => {
      renderComponent({
        namespace: 'test-namespace',
        source: { kind: 'subscription', name: 'enterprise', label: 'Enterprise' },
        modelsFetching: true,
      });

      expect(screen.getByTestId('model-selection-empty-state')).toHaveTextContent('Loading models');
      expect(screen.getByTestId('autorag-model-access-helper')).toBeInTheDocument();
    });

    it('should keep the default helper after a valid model result', () => {
      renderComponent({
        namespace: 'test-namespace',
        source: { kind: 'subscription', name: 'enterprise', label: 'Enterprise' },
        models: [{ id: 'ready-model', ready: true }],
        modelsLoaded: true,
      });

      expect(screen.getByTestId('autorag-model-access-helper')).toBeInTheDocument();
    });

    it('should show a warning EmptyState when a source has no selectable models', () => {
      renderComponent({
        namespace: 'test-namespace',
        source: { kind: 'subscription', name: 'enterprise', label: 'Enterprise' },
        modelsLoaded: true,
        models: [{ id: 'unready-model', ready: false }],
      });

      expect(screen.getByTestId('model-selection-empty-state')).toHaveTextContent(
        'No models available',
      );
      expect(screen.getByTestId('model-selection-empty-state')).toHaveTextContent(
        'The selected source does not currently have any models available.',
      );
      expect(screen.getByTestId('autorag-model-access-helper')).toBeInTheDocument();
      expect(screen.getByTestId('autorag-model-access-select')).toHaveClass('pf-m-warning');
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('should warn when a source cannot provide distinct generation and embedding models', () => {
      renderComponent({
        namespace: 'test-namespace',
        source: { kind: 'subscription', name: 'enterprise', label: 'Enterprise' },
        modelsLoaded: true,
        models: [{ id: 'ready-model', ready: true }],
      });

      expect(screen.getByTestId('model-selection-empty-state')).toHaveTextContent(
        'Not enough models available',
      );
      expect(screen.getByTestId('model-selection-empty-state')).toHaveTextContent(
        'This source has only one ready model. Choose another source with at least two ready models.',
      );
    });

    it('should keep generated Secrets out of manual access when subscription discovery fails', async () => {
      renderComponent(
        {
          namespace: 'test-namespace',
          subscriptionsError: new Error('subscriptions unavailable'),
          manualSecrets: [
            {
              uuid: 'generated-1',
              name: 'autorag-maas-enterprise-a1b2c3d4',
              type: 'maas',
              generatedBy: 'autorag',
              maasSubscription: 'enterprise',
            },
          ],
        },
        {
          defaultValues: {
            generation_models: ['gpt-4'],
            embedding_models: ['minilm-v2'],
          },
        },
      );

      await waitFor(() => {
        expect(screen.getByTestId('autorag-model-access-select')).toHaveTextContent(
          'Select a subscription or connection',
        );
      });
      await userEvent.setup().click(screen.getByTestId('autorag-model-access-select'));
      expect(
        screen.queryByTestId('autorag-secret-option-autorag-maas-enterprise-a1b2c3d4'),
      ).toBeNull();
      expect(screen.getByTestId('autorag-subscription-option-enterprise')).toBeInTheDocument();
      expect(screen.queryByTestId('autorag-subscriptions-error')).not.toBeInTheDocument();
      expect(screen.getByTestId('experiment-settings-save')).toBeDisabled();
    });

    it('should not restore a generated Secret from a failed subscription lookup', async () => {
      renderComponent(
        {
          namespace: 'test-namespace',
          subscriptionsError: new Error('subscriptions unavailable'),
          manualSecrets: [
            {
              uuid: 'generated-1',
              name: 'autorag-maas-enterprise-a1b2c3d4',
              type: 'maas',
              generatedBy: 'autorag',
              maasSubscription: 'enterprise',
            },
          ],
          connectionsLoaded: true,
        },
        {
          defaultValues: {
            maas_secret_name: 'autorag-maas-enterprise-a1b2c3d4',
            generation_models: ['gpt-4'],
            embedding_models: ['minilm-v2'],
          },
        },
      );

      await waitFor(() => {
        expect(screen.getByTestId('autorag-model-access-select')).toHaveTextContent(
          'Select a subscription or connection',
        );
      });
      expect(latestForm.getValues('maas_subscription')).toBe('');
      expect(screen.getByTestId('experiment-settings-save')).toBeDisabled();
    });

    it('should not restore stale subscription data after a failed lookup', async () => {
      renderComponent(
        {
          namespace: 'test-namespace',
          subscriptions: [
            {
              name: 'enterprise',
              displayName: 'Enterprise subscription',
              priority: 10,
              secretName: 'autorag-maas-enterprise-a1b2c3d4',
            },
          ],
          subscriptionsLoaded: true,
          subscriptionsError: new Error('subscriptions unavailable'),
          connectionsLoaded: true,
        },
        {
          defaultValues: {
            maas_subscription: 'enterprise',
            generation_models: ['gpt-4'],
            embedding_models: ['minilm-v2'],
          },
        },
      );

      await waitFor(() => {
        expect(screen.getByTestId('autorag-model-access-select')).toHaveTextContent(
          'Select a subscription or connection',
        );
      });
      expect(latestForm.getValues('maas_subscription')).toBe('enterprise');
    });

    it('should not select a cached subscription after a failed lookup', async () => {
      const user = userEvent.setup();
      renderComponent(
        {
          namespace: 'test-namespace',
          subscriptions: [
            {
              name: 'enterprise',
              displayName: 'Enterprise subscription',
              priority: 10,
              secretName: 'autorag-maas-enterprise-a1b2c3d4',
            },
          ],
          subscriptionsLoaded: true,
          subscriptionsError: new Error('subscriptions unavailable'),
          connectionsLoaded: true,
          models: [
            { id: 'generation-model', ready: true },
            { id: 'embedding-model', ready: true },
          ],
          modelsLoaded: true,
        },
        {
          defaultValues: {
            generation_models: ['generation-model'],
            embedding_models: ['embedding-model'],
          },
        },
      );

      await user.click(screen.getByTestId('autorag-model-access-select'));
      const option = screen.getByTestId('autorag-subscription-option-enterprise');
      const optionButton = option.querySelector('button');
      expect(optionButton).toBeDisabled();
      await user.click(optionButton ?? option);

      expect(screen.getByTestId('autorag-model-access-select')).toHaveTextContent(
        'Select a subscription or connection',
      );
      expect(screen.getByTestId('experiment-settings-save')).toBeDisabled();
      expect(latestForm.getValues('maas_subscription')).toBe('');
    });

    it('should restore a generated Secret from a successful subscription lookup', async () => {
      renderComponent(
        {
          namespace: 'test-namespace',
          subscriptions: [
            {
              name: 'enterprise',
              displayName: 'Enterprise subscription',
              priority: 10,
              secretName: 'autorag-maas-enterprise-a1b2c3d4',
            },
          ],
          subscriptionsLoaded: true,
          connectionsLoaded: true,
          manualSecrets: [
            {
              uuid: 'generated-1',
              name: 'autorag-maas-enterprise-a1b2c3d4',
              type: 'maas',
              generatedBy: 'autorag',
              maasSubscription: 'enterprise',
            },
          ],
        },
        {
          defaultValues: {
            maas_secret_name: 'autorag-maas-enterprise-a1b2c3d4',
          },
        },
      );

      await waitFor(() => {
        expect(screen.getByTestId('autorag-model-access-select')).toHaveTextContent(
          'Enterprise subscription',
        );
      });
    });

    it('should fire with outcome: cancel when Cancel is clicked', async () => {
      const user = userEvent.setup();
      renderComponent(
        {},
        {
          defaultValues: {
            generation_models: ['saved-generation'],
            embedding_models: ['saved-embedding'],
          },
        },
      );

      await user.click(screen.getByTestId('draft-both-models'));
      await user.click(screen.getByTestId('experiment-settings-cancel'));

      expect(trackEventMock).toHaveBeenCalledWith(
        AUTORAG_EVENTS.MODELS_SELECTED,
        expect.objectContaining({ outcome: TrackingOutcome.cancel }),
      );
      expect(defaultProps.revertChanges).toHaveBeenCalledTimes(1);
      expect(latestForm.getValues('generation_models')).toEqual(['saved-generation']);
      expect(latestForm.getValues('embedding_models')).toEqual(['saved-embedding']);
    });

    it('should fire with outcome: cancel when the modal is closed via the X button', async () => {
      const user = userEvent.setup();
      renderComponent(
        {},
        {
          defaultValues: {
            generation_models: ['saved-generation'],
            embedding_models: ['saved-embedding'],
          },
        },
      );

      await user.click(screen.getByTestId('draft-both-models'));
      await user.click(screen.getByLabelText('Close'));

      expect(trackEventMock).toHaveBeenCalledWith(
        AUTORAG_EVENTS.MODELS_SELECTED,
        expect.objectContaining({ outcome: TrackingOutcome.cancel }),
      );
      expect(defaultProps.revertChanges).toHaveBeenCalledTimes(1);
      expect(defaultProps.onClose).toHaveBeenCalledTimes(1);
      expect(latestForm.getValues('generation_models')).toEqual(['saved-generation']);
      expect(latestForm.getValues('embedding_models')).toEqual(['saved-embedding']);
    });
    /* eslint-enable camelcase */
  });

  describe('RunTriggeredTrackingContext reporting', () => {
    /* eslint-disable camelcase -- generation_models/embedding_models are schema field names */
    it('should report to RunTriggeredTrackingContext when Save is clicked', async () => {
      const user = userEvent.setup();
      const onModelsConfigured = jest.fn();
      renderComponent(
        {},
        {
          defaultValues: {
            generation_models: ['gpt-4'],
            embedding_models: ['minilm-v2'],
          },
        },
        { onModelsConfigured },
      );

      await user.click(screen.getByTestId('experiment-settings-save'));

      expect(onModelsConfigured).toHaveBeenCalledTimes(1);
    });

    it('should NOT report to RunTriggeredTrackingContext when Cancel is clicked', async () => {
      const user = userEvent.setup();
      const onModelsConfigured = jest.fn();
      renderComponent(
        {},
        {
          defaultValues: {
            generation_models: ['gpt-4'],
            embedding_models: ['minilm-v2'],
          },
        },
        { onModelsConfigured },
      );

      await user.click(screen.getByTestId('experiment-settings-cancel'));

      expect(onModelsConfigured).not.toHaveBeenCalled();
    });

    it('should NOT report to RunTriggeredTrackingContext when the modal is closed via the X button', async () => {
      const user = userEvent.setup();
      const onModelsConfigured = jest.fn();
      renderComponent(
        {},
        {
          defaultValues: {
            generation_models: ['gpt-4'],
            embedding_models: ['minilm-v2'],
          },
        },
        { onModelsConfigured },
      );

      await user.click(screen.getByLabelText('Close'));

      expect(onModelsConfigured).not.toHaveBeenCalled();
    });
    /* eslint-enable camelcase */
  });
});
