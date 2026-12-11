import * as React from 'react';
import { useNavigate } from 'react-router-dom';
import { ResourceTr, SortableData } from '@odh-dashboard/ui-core';
import { useTrackEvent } from '@odh-dashboard/analytics/react';
import ModelUserAccess, {
  userAccessColumn,
} from '@odh-dashboard/model-serving/shared/components/ModelUserAccess';
import TableRowTitleDescription from '@odh-dashboard/internal/components/table/TableRowTitleDescription';
import { ActionsColumn, Tbody, Td, Tr } from '@patternfly/react-table';
import { Button, Flex, FlexItem, Icon, Label, Stack, StackItem } from '@patternfly/react-core';
import { ExclamationCircleIcon } from '@patternfly/react-icons';
import { convertStringToPhaseStatus, PhaseResourceType } from '~/app/utilities/phaseLabelUtils';
import { ExternalModel, ProviderRef } from '~/app/types/external-models';
import {
  ExternalModelsInfoPopoverLocation,
  ExternalModelsInfoPopoverTarget,
  ExternalModelsProviderLabelsExpandedProperties,
  ExternalModelRowExpandedProperties,
  MaaSEvents,
  ExternalModelsInfoPopoverViewedProperties,
  ExternalModelEditClickedProperties,
} from '~/app/types/event-tracking';
import PhaseLabel from '~/app/shared/Phase/PhaseLabel';
import MaaSAccessPending from '~/app/shared/MaaSAccessPending';
import { convertStringToProviderType } from '~/app/pages/external-providers/utils';
import { editExternalModelPath } from './const';
import {
  getExternalModelResource,
  isAwaitingGovernancePairing,
  isMissingMaaSModelRef,
  isProviderRefMissing,
} from './utils';
import PathModal from './modals/ExternalModelsPathModal';
import ProviderURLModal from './modals/ExternalModelsProviderModal';
import ExternalModelsExpandedTableRow from './expanded/ExternalModelsExpandedTableRow';

const VISIBLE_LABEL_ROWS = 2;
const enum ToggleLocation {
  ARROW = 'arrow',
  PROVIDER_LABELS = 'provider-labels',
}

type ExternalModelTableRowProps = {
  externalModel: ExternalModel;
  rowIndex: number;
  /** Shared column factory result from ExternalModelsTable, for labels and length/colSpan. */
  columns: SortableData<ExternalModel>[];
  setDeleteExternalModel: (externalModel: ExternalModel) => void;
};

const ExternalModelTableRow: React.FC<ExternalModelTableRowProps> = ({
  externalModel,
  rowIndex,
  columns,
  setDeleteExternalModel,
}) => {
  const navigate = useNavigate();
  const trackEvent = useTrackEvent();
  const [isExpanded, setIsExpanded] = React.useState(false);
  const [hasOverflow, setHasOverflow] = React.useState(false);
  const [visibleLabelCount, setVisibleLabelCount] = React.useState(
    externalModel.providerRefs.length,
  );
  const labelsContainerRef = React.useRef<HTMLDivElement>(null);
  const [providerURLModalRef, setProviderURLModalRef] = React.useState<ProviderRef | null>(null);
  const [pathModalRef, setPathModalRef] = React.useState<ProviderRef | null>(null);

  const toggleExpanded = (toggleLocation: ToggleLocation) => {
    if (!isExpanded) {
      if (toggleLocation === ToggleLocation.ARROW) {
        trackEvent(MaaSEvents.EXTERNAL_MODEL_ROW_EXPANDED, {
          modelStatus: convertStringToPhaseStatus(externalModel.phase ?? ''),
          providerCount: externalModel.providerRefs.length,
        } satisfies ExternalModelRowExpandedProperties);
      } else {
        trackEvent(MaaSEvents.EXTERNAL_MODELS_PROVIDER_LABELS_EXPANDED, {
          visibleProviderCount: visibleLabelCount,
        } satisfies ExternalModelsProviderLabelsExpandedProperties);
      }
    }

    setIsExpanded((prev) => !prev);
  };

  const onEditExternalModel = (externalModelsNamespace: string, externalModelName: string) => {
    navigate(editExternalModelPath(externalModelsNamespace, externalModelName));
  };

  React.useLayoutEffect(() => {
    const container = labelsContainerRef.current;
    if (!container) {
      return undefined;
    }

    const updateClamp = () => {
      // Measure unconstrained layout first, then clip to the first N label rows.
      container.style.maxHeight = 'none';
      container.style.overflow = 'visible';

      const labels = Array.from(container.querySelectorAll<HTMLElement>('.pf-v6-c-label'));
      if (labels.length === 0) {
        container.style.maxHeight = '';
        container.style.overflow = '';
        setHasOverflow(false);
        setVisibleLabelCount(0);
        return;
      }

      const containerTop = container.getBoundingClientRect().top;
      const rowTops = [
        ...new Set(labels.map((label) => Math.round(label.getBoundingClientRect().top))),
      ].toSorted((a, b) => a - b);

      const nextHasOverflow = rowTops.length > VISIBLE_LABEL_ROWS;
      const visibleRowTops = new Set(rowTops.slice(0, VISIBLE_LABEL_ROWS));
      const nextVisibleCount = labels.filter((label) =>
        visibleRowTops.has(Math.round(label.getBoundingClientRect().top)),
      ).length;
      setHasOverflow((prev) => (prev === nextHasOverflow ? prev : nextHasOverflow));
      setVisibleLabelCount((prev) => (prev === nextVisibleCount ? prev : nextVisibleCount));

      if (rowTops.length >= VISIBLE_LABEL_ROWS) {
        const lastVisibleRowTop = rowTops[VISIBLE_LABEL_ROWS - 1];
        const lastVisibleRowBottom = Math.max(
          ...labels
            .filter((label) => Math.round(label.getBoundingClientRect().top) === lastVisibleRowTop)
            .map((label) => label.getBoundingClientRect().bottom),
        );
        container.style.maxHeight = `${lastVisibleRowBottom - containerTop}px`;
      } else {
        container.style.maxHeight = '';
      }
      container.style.overflow = 'hidden';
    };

    updateClamp();

    // Observe the cell width, not the clamped container (avoids ResizeObserver re-entry).
    const resizeRoot = container.parentElement;
    const observer = new ResizeObserver(updateClamp);
    if (resizeRoot) {
      observer.observe(resizeRoot);
    }
    window.addEventListener('resize', updateClamp);

    return () => {
      observer.disconnect();
      window.removeEventListener('resize', updateClamp);
    };
  }, [externalModel.providerRefs]);

  const showMoreToggle = hasOverflow || isExpanded;
  const hasDeletedProviderRefs = externalModel.providerRefs.some(isProviderRefMissing);

  const nameCell = (
    <Td dataLabel={columns[1].label}>
      <TableRowTitleDescription
        data-testid="external-model-name-cell"
        title={
          <span data-testid="external-model-name">
            {externalModel.displayName ?? externalModel.name}
          </span>
        }
        titleIcon={
          hasDeletedProviderRefs ? (
            <Icon
              status="danger"
              className="pf-v6-u-ml-sm"
              data-testid="external-model-deleted-provider-icon"
              aria-label="One or more referenced providers have been deleted"
            >
              <ExclamationCircleIcon />
            </Icon>
          ) : undefined
        }
        description={externalModel.description ?? ''}
        truncateDescriptionLines={2}
        wrapResourceTitle={false}
        resource={getExternalModelResource(externalModel)}
        onShowPopover={() => {
          trackEvent(MaaSEvents.EXTERNAL_MODELS_INFO_POPOVER_VIEWED, {
            infoTarget: ExternalModelsInfoPopoverTarget.MODEL_REFERENCE,
            location: ExternalModelsInfoPopoverLocation.TABLE_CELL,
          } satisfies ExternalModelsInfoPopoverViewedProperties);
        }}
      />
    </Td>
  );

  const externalProviderCell = (
    <Td dataLabel={columns[2].label}>
      <Stack hasGutter>
        <StackItem>
          <div ref={labelsContainerRef}>
            <Flex
              gap={{ default: 'gapSm' }}
              flexWrap={{ default: 'wrap' }}
              alignItems={{ default: 'alignItemsFlexStart' }}
              data-testid="external-model-providers-container"
            >
              {externalModel.providerRefs.map((providerRef) => (
                <FlexItem key={providerRef.providerName}>
                  <Label
                    color="blue"
                    data-testid={`external-model-provider-name-${providerRef.providerName}`}
                  >
                    {providerRef.provider?.displayName ?? providerRef.providerName}
                  </Label>
                </FlexItem>
              ))}
            </Flex>
          </div>
        </StackItem>
        {showMoreToggle && (
          <StackItem>
            <Button
              variant="link"
              isInline
              onClick={() => toggleExpanded(ToggleLocation.PROVIDER_LABELS)}
              data-testid="external-model-providers-show-more-button"
            >
              {isExpanded ? 'Show less' : 'Show more'}
            </Button>
          </StackItem>
        )}
      </Stack>
    </Td>
  );

  const isMaaSAccessPending =
    externalModel.maaSModelRef?.phase !== 'Ready' || isAwaitingGovernancePairing(externalModel);

  const phaseCell = (
    <Td dataLabel={columns[3].label}>
      <Flex gap={{ default: 'gapSm' }} alignItems={{ default: 'alignItemsCenter' }}>
        <FlexItem>
          <PhaseLabel
            phase={externalModel.phase}
            resourceType={PhaseResourceType.EXTERNAL_MODEL}
            resourceName={externalModel.displayName ?? externalModel.name}
            statusMessage={externalModel.statusMessage}
            status={externalModel.status}
            conditionType={externalModel.conditionType}
            lastTransitionTime={externalModel.lastTransitionTime}
            reason={externalModel.reason}
            onClick={() => {
              trackEvent(MaaSEvents.EXTERNAL_MODELS_INFO_POPOVER_VIEWED, {
                infoTarget: ExternalModelsInfoPopoverTarget.STATUS_LABEL,
                location: ExternalModelsInfoPopoverLocation.TABLE_CELL,
              } satisfies ExternalModelsInfoPopoverViewedProperties);
            }}
          />
        </FlexItem>
      </Flex>
    </Td>
  );

  const actionsCell = (
    <Td isActionCell>
      <ActionsColumn
        data-testid="external-model-actions"
        items={[
          {
            title: 'Edit',
            onClick: () => {
              trackEvent(MaaSEvents.EXTERNAL_MODEL_EDIT_CLICKED, {
                modelStatus: convertStringToPhaseStatus(externalModel.phase ?? ''),
                providerCount: externalModel.providerRefs.length,
              } satisfies ExternalModelEditClickedProperties);
              onEditExternalModel(externalModel.namespace, externalModel.name);
            },
          },
          {
            title: 'Delete',
            onClick: () => setDeleteExternalModel(externalModel),
          },
        ]}
      />
    </Td>
  );

  return (
    <>
      <Tbody isExpanded={isExpanded} data-testid="external-model-row">
        <ResourceTr resource={getExternalModelResource(externalModel)} isControlRow>
          <Td
            data-testid="expand-external-model"
            expand={{
              rowIndex,
              isExpanded,
              onToggle: () => toggleExpanded(ToggleLocation.ARROW),
            }}
          />
          {nameCell}
          {externalProviderCell}
          {phaseCell}
          <Td dataLabel={userAccessColumn.label} data-testid="model-user-access">
            <ModelUserAccess isSubscribed>
              {isMaaSAccessPending && (
                <MaaSAccessPending
                  isMissingModelRef={isMissingMaaSModelRef(externalModel)}
                  onOpen={() => {
                    trackEvent(MaaSEvents.EXTERNAL_MODELS_INFO_POPOVER_VIEWED, {
                      infoTarget: ExternalModelsInfoPopoverTarget.SECONDARY_STATUS,
                      location: ExternalModelsInfoPopoverLocation.TABLE_CELL,
                    } satisfies ExternalModelsInfoPopoverViewedProperties);
                  }}
                />
              )}
            </ModelUserAccess>
          </Td>
          {actionsCell}
        </ResourceTr>
        <Tr isExpanded={isExpanded}>
          <Td colSpan={columns.length}>
            <ExternalModelsExpandedTableRow
              externalModel={externalModel}
              setProviderURLModalRef={setProviderURLModalRef}
              setPathModalRef={setPathModalRef}
            />
          </Td>
        </Tr>
      </Tbody>
      <PathModal
        path={pathModalRef?.path ?? ''}
        isOpen={!!pathModalRef}
        onClose={() => {
          setPathModalRef(null);
        }}
        title="Path"
        description="The request path appended to the provider URL. If path variables were configured, they're shown with resolved values."
        subContentTitle="Provider"
        subContent={convertStringToProviderType(pathModalRef?.provider?.provider ?? '')}
      />
      <ProviderURLModal
        isOpen={!!providerURLModalRef}
        onClose={() => {
          setProviderURLModalRef(null);
        }}
        providerURL={providerURLModalRef?.provider?.endpointUrl ?? ''}
        providerRef={providerURLModalRef?.provider?.provider ?? ''}
        targetModelId={providerURLModalRef?.targetModel ?? ''}
      />
    </>
  );
};

export default ExternalModelTableRow;
