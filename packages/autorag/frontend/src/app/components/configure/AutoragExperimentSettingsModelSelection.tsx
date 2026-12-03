import {
  Checkbox,
  Content,
  EmptyState,
  EmptyStateBody,
  Flex,
  Grid,
  GridItem,
  Label,
  Pagination,
  Popover,
  Tooltip,
} from '@patternfly/react-core';
import { OutlinedQuestionCircleIcon } from '@patternfly/react-icons';
import { Table, Tbody, Td, Th, ThProps, Thead, Tr } from '@patternfly/react-table';
import { DashboardPopupIconButton } from 'mod-arch-shared';
import React from 'react';
import './AutoragExperimentSettingsModelSelection.scss';
import type { MaaSModel } from '~/app/types';

type ModelType = 'llm' | 'embedding';

type ModelSection = {
  modelType: ModelType;
  label: string;
  description: string;
  testId: string;
};

const MODEL_SECTIONS: ModelSection[] = [
  {
    modelType: 'llm',
    label: 'Foundation models',
    description: 'Generate responses from retrieved context.',
    testId: 'foundation-models',
  },
  {
    modelType: 'embedding',
    label: 'Embedding models',
    description: 'Convert documents and queries into vectors for retrieval.',
    testId: 'embedding-models',
  },
];

const MODEL_ALREADY_SELECTED_TOOLTIPS: Record<ModelType, string> = {
  llm: 'This model is already selected as an embedding model. A model can be selected in only one category.',
  embedding:
    'This model is already selected as a foundation model. A model can be selected in only one category.',
};

type DisabledModelTooltipProps = {
  content: string;
  label: string;
  testId: string;
  children: React.ReactNode;
};

/* Disabled checkboxes need a focusable wrapper to expose their tooltips. */
/* eslint-disable jsx-a11y/no-noninteractive-tabindex */
const DisabledModelTooltip: React.FC<DisabledModelTooltipProps> = ({
  content,
  label,
  testId,
  children,
}) => {
  const [isTriggerHovered, setIsTriggerHovered] = React.useState(false);
  const [isTooltipHovered, setIsTooltipHovered] = React.useState(false);
  const [isFocused, setIsFocused] = React.useState(false);
  const isVisible = isTriggerHovered || isTooltipHovered || isFocused;
  const hideTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearHideTimer = () => {
    if (hideTimerRef.current !== null) {
      clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
  };

  const scheduleHoverHide = () => {
    clearHideTimer();
    hideTimerRef.current = setTimeout(() => {
      setIsTriggerHovered(false);
      setIsTooltipHovered(false);
      hideTimerRef.current = null;
    }, 300);
  };

  React.useEffect(() => {
    if (!isVisible) {
      return undefined;
    }

    const handleDocumentKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      clearHideTimer();
      setIsTriggerHovered(false);
      setIsTooltipHovered(false);
      setIsFocused(false);
    };

    document.addEventListener('keydown', handleDocumentKeyDown, true);
    return () => document.removeEventListener('keydown', handleDocumentKeyDown, true);
  }, [isVisible]);

  React.useEffect(
    () => () => {
      clearHideTimer();
    },
    [],
  );

  const tooltipContent = (
    <div
      data-testid={`${testId}-content`}
      onMouseEnter={() => {
        clearHideTimer();
        setIsTooltipHovered(true);
      }}
      onMouseLeave={scheduleHoverHide}
    >
      {content}
    </div>
  );

  return (
    <Tooltip content={tooltipContent} trigger="manual" isVisible={isVisible} entryDelay={0}>
      <span
        tabIndex={0}
        role="group"
        aria-label={label}
        data-testid={testId}
        onMouseEnter={() => {
          clearHideTimer();
          setIsTriggerHovered(true);
        }}
        onMouseLeave={scheduleHoverHide}
        onFocus={() => {
          clearHideTimer();
          setIsFocused(true);
        }}
        onBlur={() => {
          setIsFocused(false);
          if (!isTriggerHovered && !isTooltipHovered) {
            scheduleHoverHide();
          }
        }}
      >
        {children}
      </span>
    </Tooltip>
  );
};
/* eslint-enable jsx-a11y/no-noninteractive-tabindex */

const MODEL_CATALOG_HELP =
  'For details such as supported languages, open the model in the Model Catalog.';

// Product decision: keep tool-calling guidance model-agnostic because parser settings vary by
// model server; do not prescribe a universal vLLM command or parser value.
const MODEL_TOOL_CALLING_HELP =
  'Some models require tool-calling support for multilingual AutoRAG runs. If you manage the model server, enable tool calling and configure a parser supported by the selected model; exact settings vary by model, so follow its deployment documentation. For organization-managed models, contact your administrator.';

const ModelsToTestHelpContent: React.FC = () => (
  <>
    <Content component="p">{MODEL_CATALOG_HELP}</Content>
    <Content component="p">{MODEL_TOOL_CALLING_HELP}</Content>
  </>
);

const DEFAULT_PER_PAGE = 5;

type AutoragExperimentSettingsModelSelectionProps = {
  generationModels: string[];
  embeddingModels: string[];
  onGenerationModelsChange: (models: string[]) => void;
  onEmbeddingModelsChange: (models: string[]) => void;
  models: MaaSModel[];
  modelsLoaded: boolean;
  modelsLoading: boolean;
  modelsError?: Error | null;
  hasModelAccess?: boolean;
};

type TableState = {
  page: number;
  perPage: number;
  sortDirection: 'asc' | 'desc';
};

type ModelSelectionPanelProps = {
  modelType: ModelType;
  label: string;
  description: string;
  testId: string;
  selectedModels: string[];
  oppositeSelectedModels: string[];
  models: MaaSModel[];
  tableState: TableState;
  onTableStateChange: (state: TableState) => void;
  onSelectAll: (isSelecting: boolean) => void;
  onToggleModel: (model: MaaSModel, isSelecting: boolean) => void;
};

const ModelSelectionPanel: React.FC<ModelSelectionPanelProps> = ({
  modelType,
  label,
  description,
  testId,
  selectedModels,
  oppositeSelectedModels,
  models,
  tableState,
  onTableStateChange,
  onSelectAll,
  onToggleModel,
}) => {
  const oppositeSelectedModelIds = React.useMemo(
    () => new Set(oppositeSelectedModels),
    [oppositeSelectedModels],
  );
  const selectedModelIds = React.useMemo(() => new Set(selectedModels), [selectedModels]);
  const selectableModels = React.useMemo(() => models.filter((model) => model.ready), [models]);
  const selectableModelsNotInOppositeCategory = React.useMemo(
    () => selectableModels.filter((model) => !oppositeSelectedModelIds.has(model.id)),
    [oppositeSelectedModelIds, selectableModels],
  );
  const selectableModelIds = React.useMemo(
    () => new Set(selectableModels.map((model) => model.id)),
    [selectableModels],
  );
  const selectedCount = selectedModels.filter((id) => selectableModelIds.has(id)).length;
  const allSelected =
    selectableModelsNotInOppositeCategory.length > 0 &&
    selectableModelsNotInOppositeCategory.every((model) => selectedModelIds.has(model.id));
  const sortedAndPaginatedModels = React.useMemo(
    () =>
      models
        .toSorted((a, b) =>
          tableState.sortDirection === 'asc' ? a.id.localeCompare(b.id) : b.id.localeCompare(a.id),
        )
        .slice((tableState.page - 1) * tableState.perPage, tableState.page * tableState.perPage),
    [models, tableState.page, tableState.perPage, tableState.sortDirection],
  );

  const getSortParams = (): ThProps['sort'] => ({
    sortBy: { index: 0, direction: tableState.sortDirection },
    onSort: (_e, _index, direction) =>
      onTableStateChange({ ...tableState, page: 1, sortDirection: direction }),
    columnIndex: 0,
  });

  return (
    <GridItem span={12} md={6} data-testid={`${testId}-panel`}>
      <Flex direction={{ default: 'column' }} gap={{ default: 'gapSm' }} data-testid={testId}>
        <Flex
          alignItems={{ default: 'alignItemsCenter' }}
          gap={{ default: 'gapSm' }}
          className="autorag-model-selection__label-row"
        >
          <Content component="h4" className="autorag-model-selection__label">
            {label}
          </Content>
          <Label
            variant="outline"
            color="blue"
            isCompact
            data-testid={`${modelType}-selected-count`}
          >
            Selected: {selectedCount} / {selectableModels.length}
          </Label>
          <Popover headerContent={label} bodyContent={description}>
            <DashboardPopupIconButton
              aria-label={`More information about ${label.toLowerCase()}`}
              icon={<OutlinedQuestionCircleIcon />}
              hasNoPadding
            />
          </Popover>
        </Flex>
        {models.length === 0 ? (
          <Content component="p">No models are available from this access option.</Content>
        ) : (
          <>
            <Pagination
              itemCount={models.length}
              perPage={tableState.perPage}
              page={tableState.page}
              onSetPage={(_e, page) => onTableStateChange({ ...tableState, page })}
              onPerPageSelect={(_e, perPage) =>
                onTableStateChange({ ...tableState, page: 1, perPage })
              }
              variant="top"
              isCompact
              data-testid={`${modelType}-pagination`}
            />
            <div className="autorag-model-selection__table-container">
              <Table
                aria-label={`${label} table`}
                data-testid={`${modelType}-models-table`}
                isStickyHeader
              >
                <Thead>
                  <Tr>
                    <Th
                      aria-label="Select models"
                      select={{
                        onSelect: (_e, isSelecting) => onSelectAll(isSelecting),
                        isSelected: allSelected,
                      }}
                    />
                    <Th sort={getSortParams()}>Model name</Th>
                  </Tr>
                </Thead>
                <Tbody>
                  {sortedAndPaginatedModels.map((model) => {
                    const selectedInOtherCategory = oppositeSelectedModelIds.has(model.id);
                    const isUnavailable = !model.ready;
                    const checkboxDisabled = isUnavailable || selectedInOtherCategory;
                    const modelName = model.display_name || model.id;
                    const disabledReason = isUnavailable
                      ? 'not ready'
                      : `already selected in ${
                          modelType === 'llm' ? 'Embedding models' : 'Foundation models'
                        }`;
                    const checkbox = (
                      <Checkbox
                        id={`select-${modelType}-${model.id}`}
                        isChecked={selectedModelIds.has(model.id)}
                        isDisabled={checkboxDisabled}
                        data-testid={`${modelType}-model-checkbox-${model.id}`}
                        aria-label={
                          checkboxDisabled
                            ? `${modelName} ${disabledReason}`
                            : `Select ${modelName}`
                        }
                        onChange={(_, isSelecting) => onToggleModel(model, isSelecting)}
                      />
                    );

                    return (
                      <Tr key={model.id} data-testid={`model-row-${model.id}`}>
                        <Td dataLabel="Select">
                          {selectedInOtherCategory ? (
                            <DisabledModelTooltip
                              content={MODEL_ALREADY_SELECTED_TOOLTIPS[modelType]}
                              label={`${modelName} ${disabledReason}`}
                              testId={`${modelType}-disabled-model-tooltip-${model.id}`}
                            >
                              {checkbox}
                            </DisabledModelTooltip>
                          ) : (
                            checkbox
                          )}
                        </Td>
                        <Td dataLabel="Model name">
                          <Flex
                            alignItems={{ default: 'alignItemsCenter' }}
                            gap={{ default: 'gapSm' }}
                          >
                            <span title={model.description || model.owned_by || undefined}>
                              {modelName}
                            </span>
                            {isUnavailable ? (
                              <Label
                                color="orange"
                                isCompact
                                data-testid={`${modelType}-model-unavailable-${model.id}`}
                              >
                                Not ready
                              </Label>
                            ) : null}
                          </Flex>
                          {(isUnavailable || selectedInOtherCategory) && (
                            <span className="pf-v6-screen-reader">
                              {isUnavailable
                                ? 'Not ready: model is not available for selection.'
                                : `Already selected in ${
                                    modelType === 'llm' ? 'Embedding models' : 'Foundation models'
                                  }.`}
                            </span>
                          )}
                        </Td>
                      </Tr>
                    );
                  })}
                </Tbody>
              </Table>
            </div>
          </>
        )}
      </Flex>
    </GridItem>
  );
};

const AutoragExperimentSettingsModelSelection: React.FC<
  AutoragExperimentSettingsModelSelectionProps
> = ({
  generationModels,
  embeddingModels,
  onGenerationModelsChange,
  onEmbeddingModelsChange,
  models,
  modelsLoaded,
  modelsLoading,
  modelsError,
  hasModelAccess = true,
}) => {
  const [tableStates, setTableStates] = React.useState<Record<ModelType, TableState>>({
    llm: { page: 1, perPage: DEFAULT_PER_PAGE, sortDirection: 'asc' },
    embedding: { page: 1, perPage: DEFAULT_PER_PAGE, sortDirection: 'asc' },
  });
  const hasSelectableModels = models.some((model) => model.ready);
  const showModelTables = hasModelAccess && modelsLoaded && !modelsError && hasSelectableModels;
  const modelAreaTitle = !hasModelAccess
    ? 'Select a model access source to view available models.'
    : modelsError
      ? 'Couldn’t load models'
      : modelsLoading || !modelsLoaded
        ? 'Loading models…'
        : 'No models available';
  const modelAreaBody = !hasModelAccess
    ? 'Select a subscription or connection above to view available models.'
    : modelsError
      ? 'Choose another access option or check the connection settings.'
      : modelsLoading || !modelsLoaded
        ? 'Available models will appear here when loading is complete.'
        : 'No selectable models are available from this subscription or connection.';

  React.useEffect(() => {
    setTableStates({
      llm: { page: 1, perPage: DEFAULT_PER_PAGE, sortDirection: 'asc' },
      embedding: { page: 1, perPage: DEFAULT_PER_PAGE, sortDirection: 'asc' },
    });
  }, [models]);

  return (
    <Flex
      direction={{ default: 'column' }}
      gap={{ default: 'gapSm' }}
      data-testid="models-to-test-section"
    >
      <Content
        component="h4"
        className="autorag-model-selection__label"
        data-testid="models-to-test-label"
      >
        <Flex
          alignItems={{ default: 'alignItemsCenter' }}
          gap={{ default: 'gapSm' }}
          className="autorag-model-selection__label-row"
          data-testid="models-to-test-label-row"
        >
          <Flex alignItems={{ default: 'alignItemsCenter' }} gap={{ default: 'gapXs' }}>
            <span>Models to evaluate</span>
            <span
              aria-hidden="true"
              className="autorag-model-selection__required-asterisk"
              data-testid="models-to-test-required"
            >
              *
            </span>
            <span className="pf-v6-screen-reader">required</span>
          </Flex>
          <Popover
            bodyContent={<ModelsToTestHelpContent />}
            aria-label="Models to evaluate help"
            maxWidth="30rem"
          >
            <DashboardPopupIconButton
              aria-label="More information about models to evaluate"
              icon={<OutlinedQuestionCircleIcon />}
              hasNoPadding
              data-testid="models-to-test-help"
            />
          </Popover>
        </Flex>
      </Content>
      <div data-testid="model-selection-section">
        {/* Product decision: source/model status is explained by the Model Access HelperText;
            the model area stays neutral when no selectable models are available. */}
        {showModelTables ? (
          <Grid hasGutter data-testid="model-selection-grid">
            {MODEL_SECTIONS.map(({ modelType, label, description, testId }) => {
              const isGeneration = modelType === 'llm';
              const selectedModels = isGeneration ? generationModels : embeddingModels;
              const oppositeSelectedModels = isGeneration ? embeddingModels : generationModels;
              const onChange = isGeneration ? onGenerationModelsChange : onEmbeddingModelsChange;
              const oppositeOnChange = isGeneration
                ? onEmbeddingModelsChange
                : onGenerationModelsChange;

              return (
                <ModelSelectionPanel
                  key={modelType}
                  modelType={modelType}
                  label={label}
                  description={description}
                  testId={testId}
                  selectedModels={selectedModels}
                  oppositeSelectedModels={oppositeSelectedModels}
                  models={models}
                  tableState={tableStates[modelType]}
                  onTableStateChange={(state) =>
                    setTableStates((current) => ({ ...current, [modelType]: state }))
                  }
                  onSelectAll={(isSelecting) => {
                    if (!isSelecting) {
                      onChange([]);
                      return;
                    }

                    const oppositeSelectedModelIds = new Set(oppositeSelectedModels);
                    const selectedIds = models
                      .filter((model) => model.ready && !oppositeSelectedModelIds.has(model.id))
                      .map((model) => model.id)
                      .toSorted((a, b) => a.localeCompare(b));
                    const selectedIdSet = new Set(selectedIds);
                    const updatedOppositeModels = oppositeSelectedModels.filter(
                      (id) => !selectedIdSet.has(id),
                    );

                    onChange(selectedIds);
                    oppositeOnChange(updatedOppositeModels);
                  }}
                  onToggleModel={(model, isSelecting) => {
                    if (!model.ready) {
                      return;
                    }
                    const updated = isSelecting
                      ? [
                          ...selectedModels.filter((selectedModel) => selectedModel !== model.id),
                          model.id,
                        ]
                      : selectedModels.filter((selectedModel) => selectedModel !== model.id);
                    onChange(updated.toSorted((a, b) => a.localeCompare(b)));
                    if (isSelecting) {
                      oppositeOnChange(oppositeSelectedModels.filter((id) => id !== model.id));
                    }
                  }}
                />
              );
            })}
          </Grid>
        ) : (
          <EmptyState
            variant="xs"
            titleText={modelAreaTitle}
            headingLevel="h5"
            data-testid={hasModelAccess ? 'model-selection-empty-state' : 'model-access-required'}
          >
            <EmptyStateBody>{modelAreaBody}</EmptyStateBody>
          </EmptyState>
        )}
      </div>
    </Flex>
  );
};

export default AutoragExperimentSettingsModelSelection;
