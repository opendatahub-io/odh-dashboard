import * as React from 'react';
import { IAction, Td } from '@patternfly/react-table';
import {
  Flex,
  FlexItem,
  Label,
  Skeleton,
  Content,
  Tooltip,
  Truncate,
} from '@patternfly/react-core';
import { ExclamationTriangleIcon, HddIcon } from '@patternfly/react-icons';
import type { PersistentVolumeClaimKind } from '@odh-dashboard/k8s-core';
import { ResourceTr, ResourceActionsColumn } from '@odh-dashboard/ui-core';
import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import type { ConnectedResourceLabel } from '@odh-dashboard/plugin-core/extension-points';
import {
  getDescriptionFromK8sResource,
  getDisplayNameFromK8sResource,
  getPvcAccessMode,
} from '@odh-dashboard/k8s-core';
import StorageSizeBar from '#~/pages/projects/components/StorageSizeBars';
import { TableRowTitleDescription } from '#~/components/table';
import { getStorageClassConfig } from '#~/pages/storageClasses/utils';
import AccessModeFullName from '#~/pages/projects/screens/detail/storage/AccessModeFullName';
import ConnectedResources from '#~/pages/projects/screens/detail/connections/ConnectedResources';
import { useInferenceServicesForConnection } from '#~/pages/projects/useInferenceServicesForConnection';
import useIsRootVolume from './useIsRootVolume';
import StorageWarningStatus from './StorageWarningStatus';
import { StorageTableData } from './types';
import { getPVCContextStorageType, StorageContextType } from './useStorageContextType';

type StorageTableRowProps = {
  rowIndex: number;
  obj: StorageTableData;
  storageContextTypes?: StorageContextType[];
  storageContextTypesLoaded?: boolean;
  storageClassesLoaded: boolean;
  showConnectedResources: boolean;
  additionalResourcesLoaded: boolean;
  getConnectedResourceLabels: (pvc: PersistentVolumeClaimKind) => ConnectedResourceLabel[];
  onDeletePVC: (pvc: PersistentVolumeClaimKind) => void;
  onEditPVC: (pvc: PersistentVolumeClaimKind) => void;
  onAddPVC: () => void;
};

const StorageTableRow: React.FC<StorageTableRowProps> = ({
  rowIndex,
  obj,
  storageContextTypes,
  storageContextTypesLoaded,
  storageClassesLoaded,
  showConnectedResources,
  additionalResourcesLoaded,
  getConnectedResourceLabels,
  onDeletePVC,
  onEditPVC,
  onAddPVC,
}) => {
  const isRootVolume = useIsRootVolume(obj.pvc);
  const isStorageClassesAvailable = useIsAreaAvailable(SupportedArea.STORAGE_CLASSES).status;
  const storageClassConfig = obj.storageClass && getStorageClassConfig(obj.storageClass);
  const actions: IAction[] = [
    {
      title: <span data-testid="edit-storage-action">Edit storage</span>,
      onClick: () => {
        onEditPVC(obj.pvc);
      },
    },
  ];

  if (!isRootVolume) {
    actions.push({ isSeparator: true });
    actions.push({
      title: <span data-testid="delete-storage-action">Delete storage</span>,
      onClick: () => {
        onDeletePVC(obj.pvc);
      },
    });
  }

  // Temporary workaround until we implement using the connected resources extension point for PVCs
  const legacyConnectedModels = useInferenceServicesForConnection(obj.pvc);

  const extensionResources = getConnectedResourceLabels(obj.pvc);

  // Prevent duplicates by combining the extension resources and the legacy connected models
  const connectedResources = [
    ...extensionResources,
    ...legacyConnectedModels
      .filter(
        (model) => !extensionResources.some((resource) => resource.key === model.metadata.name),
      )
      .map((model) => ({
        key: model.metadata.name,
        title: getDisplayNameFromK8sResource(model),
        kind: 'connected-models' as const,
      })),
  ];

  return (
    <ResourceTr resource={obj.pvc} {...(rowIndex % 2 === 0 && { isStriped: true })}>
      <Td dataLabel="Name">
        <Flex spaceItems={{ default: 'spaceItemsSm' }} alignItems={{ default: 'alignItemsCenter' }}>
          <FlexItem>
            <TableRowTitleDescription
              title={getDisplayNameFromK8sResource(obj.pvc)}
              resource={obj.pvc}
            />
          </FlexItem>
          <FlexItem>
            <StorageWarningStatus obj={obj.pvc} onEditPVC={onEditPVC} onAddPVC={onAddPVC} />
          </FlexItem>
        </Flex>
        <Content component="p">{getDescriptionFromK8sResource(obj.pvc)}</Content>
      </Td>

      {isStorageClassesAvailable && (
        <Td dataLabel="Storage class">
          <Flex
            spaceItems={{ default: 'spaceItemsSm' }}
            alignItems={{ default: 'alignItemsCenter' }}
          >
            <FlexItem>
              <TableRowTitleDescription
                title={
                  <Truncate
                    content={
                      storageClassConfig?.displayName ??
                      obj.storageClass?.metadata.name ??
                      obj.pvc.spec.storageClassName ??
                      ''
                    }
                  />
                }
                resource={obj.storageClass}
                description={storageClassesLoaded ? storageClassConfig?.description : <Skeleton />}
                truncateDescriptionLines={1}
              />
            </FlexItem>
            {storageClassesLoaded && (
              <FlexItem>
                {!obj.storageClass ? (
                  <Tooltip content="This storage class is deleted.">
                    <Label
                      data-testid="storage-class-deleted"
                      isCompact
                      icon={<ExclamationTriangleIcon />}
                      status="warning"
                    >
                      Deleted
                    </Label>
                  </Tooltip>
                ) : (
                  storageClassConfig?.isEnabled === false && (
                    <Tooltip
                      data-testid="storage-class-deprecated-tooltip"
                      content="This storage class is deprecated, but the cluster storage is still active."
                    >
                      <Label
                        data-testid="storage-class-deprecated"
                        isCompact
                        icon={<ExclamationTriangleIcon />}
                        status="warning"
                      >
                        Deprecated
                      </Label>
                    </Tooltip>
                  )
                )}
              </FlexItem>
            )}
          </Flex>
        </Td>
      )}
      <Td dataLabel="Access Mode">
        <Content component="p">
          <AccessModeFullName accessModeString={getPvcAccessMode(obj.pvc)} />
        </Content>
      </Td>
      <Td dataLabel="Storage context">
        {storageContextTypesLoaded ? (
          <Content component="p">
            <Flex>
              <FlexItem spacer={{ default: 'spacerSm' }}>
                <HddIcon />
              </FlexItem>
              <FlexItem>{` ${
                getPVCContextStorageType(obj.pvc, storageContextTypes).title
              }`}</FlexItem>
            </Flex>
          </Content>
        ) : (
          <Skeleton />
        )}
      </Td>
      <Td dataLabel="Storage size">
        <StorageSizeBar pvc={obj.pvc} />
      </Td>
      {showConnectedResources && (
        <Td dataLabel="Connected resources">
          <ConnectedResources
            pvc={obj.pvc}
            additionalResources={connectedResources}
            additionalResourcesLoaded={additionalResourcesLoaded}
          />
        </Td>
      )}
      <Td isActionCell>
        <ResourceActionsColumn resource={obj.pvc} items={actions} />
      </Td>
    </ResourceTr>
  );
};

export default StorageTableRow;
