import {
  Checkbox,
  Card,
  CardBody,
  Content,
  ClipboardCopyButton,
  CodeBlock,
  CodeBlockAction,
  CodeBlockCode,
  EmptyState,
  EmptyStateBody,
  Flex,
  FlexItem,
  Grid,
  GridItem,
  Label,
  Pagination,
  Popover,
  Spinner,
  Tooltip,
} from '@patternfly/react-core';
import {
  CubesIcon,
  ExclamationCircleIcon,
  ExclamationTriangleIcon,
  OutlinedQuestionCircleIcon,
} from '@patternfly/react-icons';
import { Table, Tbody, Td, Th, ThProps, Thead, Tr } from '@patternfly/react-table';
import { DashboardPopupIconButton } from 'mod-arch-shared';
import React from 'react';
import './AutoragExperimentSettingsModelSelection.scss';
import type { MaaSModel } from '~/app/types';
import { getMaaSModelsErrorDetails } from '~/app/utilities/maasErrorMessages';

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
    label: 'Generation models',
    description: 'Generate responses from retrieved context.',
    testId: 'generation-models',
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
    'This model is already selected as a generation model. A model can be selected in only one category.',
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
  'To learn more about a model’s supported languages and capabilities, open it in the Model Catalog.';
const MODEL_ACCESS_EMPTY_STATE_TITLE = 'Select a model access source to view available models';
const MODEL_ACCESS_EMPTY_STATE_BODY =
  'Select a subscription or connection above to view available models.';
const MODEL_SELECTION_EMPTY_STATE_TITLE = 'No models available';
const MODEL_SELECTION_EMPTY_STATE_BODY =
  'The selected source does not currently have any models available.';
const MODEL_SELECTION_INSUFFICIENT_TITLE = 'Not enough models available';
const MODEL_SELECTION_INSUFFICIENT_BODY =
  'This source has only one ready model. Choose another source with at least two ready models.';

// Product decision: keep tool-calling guidance model-agnostic because parser settings vary by
// model server; do not prescribe a universal vLLM command or parser value.
const MODEL_TOOL_CALLING_HELP =
  'Before using a model for multilingual AutoRAG runs, check whether it requires tool-calling support. If you manage the model server, enable tool calling and configure a parser supported by the model. Follow the model’s deployment documentation for exact settings. For organization-managed models, contact your administrator.';
const MODEL_TOOL_CALLING_COMMAND =
  '--enable-auto-tool-choice --tool-call-parser=<model_compatible_parser>';

export const ModelAccessHelpContent: React.FC = () => {
  const [copied, setCopied] = React.useState(false);
  const copyAttemptRef = React.useRef(0);
  const copiedFeedbackTimerRef = React.useRef<number>();

  React.useEffect(
    () => () => {
      copyAttemptRef.current += 1;
      if (copiedFeedbackTimerRef.current !== undefined) {
        window.clearTimeout(copiedFeedbackTimerRef.current);
      }
    },
    [],
  );

  return (
    <>
      <Content component="p">{MODEL_CATALOG_HELP}</Content>
      <Content component="p">{MODEL_TOOL_CALLING_HELP}</Content>
      <CodeBlock
        className="pf-v6-u-w-100"
        actions={
          <CodeBlockAction>
            <>
              <ClipboardCopyButton
                id="autorag-model-tool-calling-copy"
                aria-label="Copy tool-calling command"
                variant="plain"
                exitDelay={600}
                onClick={async () => {
                  const copyAttempt = ++copyAttemptRef.current;
                  setCopied(false);
                  if (copiedFeedbackTimerRef.current !== undefined) {
                    window.clearTimeout(copiedFeedbackTimerRef.current);
                    copiedFeedbackTimerRef.current = undefined;
                  }
                  try {
                    if (!('clipboard' in navigator)) {
                      return;
                    }
                    await navigator.clipboard.writeText(MODEL_TOOL_CALLING_COMMAND);
                    if (copyAttempt === copyAttemptRef.current) {
                      setCopied(true);
                      copiedFeedbackTimerRef.current = window.setTimeout(() => {
                        if (copyAttempt === copyAttemptRef.current) {
                          setCopied(false);
                        }
                      }, 600);
                    }
                  } catch {
                    // Copy failed; leave the helper content unchanged.
                  }
                }}
              >
                {copied ? 'Copied!' : 'Copy to clipboard'}
              </ClipboardCopyButton>
              {copied ? <span role="status">Copied!</span> : null}
            </>
          </CodeBlockAction>
        }
      >
        <CodeBlockCode>{MODEL_TOOL_CALLING_COMMAND}</CodeBlockCode>
      </CodeBlock>
    </>
  );
};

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
  emptyState?: ModelSelectionEmptyState;
};

export type ModelSelectionEmptyState = {
  kind:
    | 'no-source'
    | 'access-loading'
    | 'access-error'
    | 'model-loading'
    | 'model-error'
    | 'source-unavailable'
    | 'no-models'
    | 'insufficient-models';
  title: string;
  description?: React.ReactNode;
  icon: React.ComponentType;
  status?: 'danger' | 'warning';
  testId: string;
};

const getFallbackEmptyState = ({
  hasModelAccess,
  modelsLoaded,
  modelsLoading,
  modelsError,
  readyModelCount,
}: {
  hasModelAccess: boolean;
  modelsLoaded: boolean;
  modelsLoading: boolean;
  modelsError?: Error | null;
  readyModelCount: number;
}): ModelSelectionEmptyState | undefined => {
  if (!hasModelAccess) {
    return {
      kind: 'no-source',
      title: MODEL_ACCESS_EMPTY_STATE_TITLE,
      description: MODEL_ACCESS_EMPTY_STATE_BODY,
      icon: CubesIcon,
      testId: 'model-access-required',
    };
  }

  if (modelsLoading || (!modelsLoaded && !modelsError)) {
    return {
      kind: 'model-loading',
      title: 'Loading models',
      icon: Spinner,
      testId: 'model-selection-empty-state',
    };
  }

  if (modelsError) {
    const { title, message } = getMaaSModelsErrorDetails(modelsError);
    return {
      kind: 'model-error',
      title,
      description: message,
      icon: ExclamationCircleIcon,
      status: 'danger',
      testId: 'model-selection-empty-state',
    };
  }

  if (readyModelCount === 0) {
    return {
      kind: 'no-models',
      title: MODEL_SELECTION_EMPTY_STATE_TITLE,
      description: MODEL_SELECTION_EMPTY_STATE_BODY,
      icon: ExclamationTriangleIcon,
      status: 'warning',
      testId: 'model-selection-empty-state',
    };
  }

  if (readyModelCount === 1) {
    return {
      kind: 'insufficient-models',
      title: MODEL_SELECTION_INSUFFICIENT_TITLE,
      description: MODEL_SELECTION_INSUFFICIENT_BODY,
      icon: ExclamationTriangleIcon,
      status: 'warning',
      testId: 'model-selection-empty-state',
    };
  }

  return undefined;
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
  const [isHelpPopoverOpen, setIsHelpPopoverOpen] = React.useState(false);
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
          tableState.sortDirection === 'asc'
            ? (a.display_name || a.id).localeCompare(b.display_name || b.id)
            : (b.display_name || b.id).localeCompare(a.display_name || a.id),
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

  React.useEffect(() => {
    if (!isHelpPopoverOpen) {
      return undefined;
    }
    const handleDocumentKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      setIsHelpPopoverOpen(false);
    };
    document.addEventListener('keydown', handleDocumentKeyDown, true);
    return () => document.removeEventListener('keydown', handleDocumentKeyDown, true);
  }, [isHelpPopoverOpen]);

  return (
    <GridItem span={12} md={6} className="pf-v6-u-min-height" data-testid={`${testId}-panel`}>
      <Card isFullHeight data-testid={`${modelType}-models-card`}>
        <CardBody className="pf-v6-u-display-flex pf-v6-u-flex-direction-column pf-v6-u-min-height">
          <Flex
            direction={{ default: 'column' }}
            gap={{ default: 'gapSm' }}
            flexWrap={{ default: 'nowrap' }}
            flex={{ default: 'flex_1' }}
            className="pf-v6-u-min-height"
            data-testid={testId}
          >
            <Flex
              alignItems={{ default: 'alignItemsCenter' }}
              justifyContent={{ default: 'justifyContentSpaceBetween' }}
              flexWrap={{ default: 'nowrap' }}
              fullWidth={{ default: 'fullWidth' }}
              className="autorag-model-selection__label-row"
            >
              <Flex gap={{ default: 'gapXs' }}>
                <Content component="h4" className="autorag-model-selection__label">
                  {label}
                </Content>
                <Popover
                  headerContent={label}
                  bodyContent={description}
                  isVisible={isHelpPopoverOpen}
                  shouldOpen={() => setIsHelpPopoverOpen(true)}
                  shouldClose={() => setIsHelpPopoverOpen(false)}
                >
                  <DashboardPopupIconButton
                    aria-label={`More information about ${label.toLowerCase()}`}
                    icon={<OutlinedQuestionCircleIcon />}
                    hasNoPadding
                  />
                </Popover>
              </Flex>
              <Flex
                alignItems={{ default: 'alignItemsCenter' }}
                gap={{ default: 'gapMd' }}
                data-testid={`${modelType}-selection-controls`}
              >
                {selectedCount > 0 ? (
                  <Label variant="filled" isCompact data-testid={`${modelType}-selected-count`}>
                    {selectedCount} selected
                  </Label>
                ) : null}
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
                  widgetId={`autorag-${modelType}-pagination`}
                  titles={{ paginationAriaLabel: `${label} pagination` }}
                  data-testid={`${modelType}-pagination`}
                />
              </Flex>
            </Flex>
            <div
              className="pf-v6-u-flex-fill pf-v6-u-min-height pf-v6-u-min-width pf-v6-u-overflow-auto"
              data-testid={`${modelType}-models-table-container`}
            >
              <Table
                aria-label={`${label} table`}
                data-testid={`${modelType}-models-table`}
                isStickyHeader
              >
                <Thead>
                  <Tr>
                    <Th aria-label={`Select all ${label.toLowerCase()}`}>
                      <Checkbox
                        id={`select-all-${modelType}`}
                        name={`select-all-${modelType}`}
                        aria-label={`Select all ${label.toLowerCase()}`}
                        isChecked={allSelected}
                        isDisabled={selectableModelsNotInOppositeCategory.length === 0}
                        onChange={(_, isSelecting) => onSelectAll(isSelecting)}
                      />
                    </Th>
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
                          modelType === 'llm' ? 'Embedding models' : 'Generation models'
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
                                    modelType === 'llm' ? 'Embedding models' : 'Generation models'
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
          </Flex>
        </CardBody>
      </Card>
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
  emptyState,
}) => {
  const [tableStates, setTableStates] = React.useState<Record<ModelType, TableState>>({
    llm: { page: 1, perPage: DEFAULT_PER_PAGE, sortDirection: 'asc' },
    embedding: { page: 1, perPage: DEFAULT_PER_PAGE, sortDirection: 'asc' },
  });
  const readyModelCount = models.filter((model) => model.ready).length;
  const resolvedEmptyState =
    emptyState ??
    getFallbackEmptyState({
      hasModelAccess,
      modelsLoaded,
      modelsLoading,
      modelsError,
      readyModelCount,
    });
  const showModelTables = !resolvedEmptyState && readyModelCount >= 2;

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
      flex={{ default: 'flex_1' }}
      className="pf-v6-u-flex-fill pf-v6-u-min-height pf-v6-u-mt-md"
      data-testid="models-to-test-section"
    >
      <FlexItem
        flex={{ default: 'flex_1' }}
        className="pf-v6-u-min-height"
        data-testid="model-selection-section"
      >
        {/* Product decision: source/model status is represented by this EmptyState while the
            access dropdown keeps one persistent instructional helper. */}
        {showModelTables ? (
          /* Keep model cards in the same full-height body layout as the EmptyState. */
          <Flex
            direction={{ default: 'column' }}
            flex={{ default: 'flex_1' }}
            fullWidth={{ default: 'fullWidth' }}
            className="pf-v6-u-h-100 pf-v6-u-min-height"
            data-testid="model-selection-grid-container"
          >
            <Grid
              hasGutter
              className="pf-v6-u-flex-fill pf-v6-u-min-height"
              data-testid="model-selection-grid"
            >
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
          </Flex>
        ) : (
          <Flex
            flex={{ default: 'flex_1' }}
            alignItems={{ default: 'alignItemsCenter' }}
            justifyContent={{ default: 'justifyContentCenter' }}
            fullWidth={{ default: 'fullWidth' }}
            className="pf-v6-u-h-100 pf-v6-u-min-height"
            data-testid="model-selection-empty-state-container"
          >
            {resolvedEmptyState ? (
              <EmptyState
                variant="xs"
                titleText={resolvedEmptyState.title}
                headingLevel="h5"
                icon={resolvedEmptyState.icon}
                status={resolvedEmptyState.status}
                data-testid={resolvedEmptyState.testId}
              >
                {resolvedEmptyState.description ? (
                  <EmptyStateBody>{resolvedEmptyState.description}</EmptyStateBody>
                ) : null}
              </EmptyState>
            ) : null}
          </Flex>
        )}
      </FlexItem>
    </Flex>
  );
};

export default AutoragExperimentSettingsModelSelection;
