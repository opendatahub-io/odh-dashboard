import React from 'react';
import { SortableData, Table } from '@odh-dashboard/ui-core';
import { TrackingOutcome } from '@odh-dashboard/analytics/types';
import { useTrackEvent } from '@odh-dashboard/analytics/react';
import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import { DeploymentRow } from './row/DeploymentsTableRow';
import {
  isDataHook,
  PlatformExtensionDataLoader,
} from '../../concepts/extensionHelpers/PlatformExtensionDataLoader';
import { usePlatformExtensionDataMap } from '../../concepts/extensionHelpers/usePlatformExtensionDataMap';
import { deploymentNameSort, deploymentLastDeployedSort } from '../../concepts/deploymentUtils';
import {
  Deployment,
  isDeployedModelServingDetails,
  type DeploymentsTableColumn,
} from '../../../extension-points';
import { AccessReviewCacheProvider } from '../../concepts/accessReviewCache';
import DeleteModelServingModal from '../deleteModal/DeleteModelServingModal';

const expandedInfoColumn: SortableData<Deployment> = {
  field: 'expand',
  label: '',
  sortable: false,
};

const capabilitiesColumn: SortableData<Deployment> = {
  label: 'Capabilities',
  field: 'capabilities',
  sortable: false,
};

const genericColumns: SortableData<Deployment>[] = [
  // Platform can enable expanded view of the deployment
  {
    label: 'Model deployment name',
    field: 'name',
    sortable: deploymentNameSort,
  },
  // Platform specific columns go here
  {
    field: 'servingRuntime',
    label: 'Deployment resource',
    sortable: false,
  },
  {
    label: 'Inference endpoints',
    field: 'inferenceEndpoint',
    sortable: false,
  },
  {
    field: 'hardwareProfile',
    label: 'Hardware profile',
    sortable: false,
  },
  {
    label: 'Last deployed',
    field: 'lastDeployed',
    sortable: deploymentLastDeployedSort,
  },
  {
    label: 'Status',
    field: 'status',
    sortable: false,
  },
  {
    label: '',
    field: 'kebab',
    sortable: false,
  },
];

type DeploymentsTableProps = {
  deployments: Deployment[];
  showExpandedToggleColumn?: boolean;
  platformColumns?: DeploymentsTableColumn<Deployment>[];
  loaded: boolean;
  alertContent?: React.ReactNode;
} & Partial<
  Pick<
    React.ComponentProps<typeof Table>,
    'enablePagination' | 'toolbarContent' | 'onClearFilters' | 'emptyTableView'
  >
>;

const DeploymentsTable: React.FC<DeploymentsTableProps> = ({
  deployments,
  showExpandedToggleColumn,
  platformColumns,
  loaded = true,
  alertContent,
  ...tableProps
}) => {
  const trackEvent = useTrackEvent();
  const [deleteDeployment, setDeleteDeployment] = React.useState<Deployment | undefined>(undefined);
  const isCapabilitiesEnabled = useIsAreaAvailable(SupportedArea.MODEL_CAPABILITIES).status;
  const allColumns: SortableData<Deployment>[] = React.useMemo(
    () => [
      ...(showExpandedToggleColumn ? [expandedInfoColumn] : []),
      genericColumns[0],
      ...(platformColumns ?? []),
      ...genericColumns.slice(1, -3),
      ...(isCapabilitiesEnabled ? [capabilitiesColumn] : []),
      ...genericColumns.slice(-3),
    ],
    [platformColumns, showExpandedToggleColumn, isCapabilitiesEnabled],
  );
  const lastDeployedColumnIndex = React.useMemo(() => {
    return allColumns.findIndex((column) => column.field === 'lastDeployed');
  }, [allColumns]);

  const { extensionDataMap, onLoad } = usePlatformExtensionDataMap(
    isDeployedModelServingDetails,
    deployments,
  );

  return (
    <AccessReviewCacheProvider>
      <PlatformExtensionDataLoader
        predicate={isDeployedModelServingDetails}
        platformIds={Object.keys(extensionDataMap)}
        onLoad={onLoad}
        getDataHook={(ext) => {
          const { dataHook } = ext.properties;
          return isDataHook(dataHook) ? dataHook : undefined;
        }}
      />
      <Table
        data-testid="deployments-table"
        columns={allColumns}
        defaultSortColumn={lastDeployedColumnIndex}
        data={deployments}
        disableRowRenderSupport={showExpandedToggleColumn}
        rowRenderer={(row: Deployment, rowIndex: number) => (
          <DeploymentRow
            key={row.model.metadata.uid}
            rowIndex={rowIndex}
            deployment={row}
            platformColumns={platformColumns ?? []}
            onDelete={() => setDeleteDeployment(row)}
            showExpandedToggle={showExpandedToggleColumn}
            showCapabilities={isCapabilitiesEnabled}
            servingDetailsEntry={extensionDataMap[row.modelServingPlatformId]}
          />
        )}
        loading={!loaded}
        alertContent={alertContent}
        {...tableProps}
      />
      {deleteDeployment && (
        <DeleteModelServingModal
          deployment={deleteDeployment}
          onClose={(deleted: boolean) => {
            trackEvent('Model Deleted', {
              outcome: deleted ? TrackingOutcome.submit : TrackingOutcome.cancel,
              type: 'single',
            });
            setDeleteDeployment(undefined);
          }}
        />
      )}
    </AccessReviewCacheProvider>
  );
};

export default DeploymentsTable;
