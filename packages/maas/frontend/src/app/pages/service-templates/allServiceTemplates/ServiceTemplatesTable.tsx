import * as React from 'react';
import { DashboardEmptyTableView, Table } from '@odh-dashboard/ui-core';
import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import { getServiceTemplatesColumns } from './columns';
import ServiceTemplatesTableRow from './ServiceTemplatesTableRow';
import { ServiceTemplateListItem } from './utils';

type ServiceTemplatesTableProps = {
  serviceTemplates: ServiceTemplateListItem[];
  toolbarContent: React.ReactElement;
  onClearFilters: () => void;
};

const ServiceTemplatesTable: React.FC<ServiceTemplatesTableProps> = ({
  serviceTemplates,
  toolbarContent,
  onClearFilters,
}) => {
  const showInferencePriority = useIsAreaAvailable(SupportedArea.INFERENCE_PRIORITY_FIELD).status;

  return (
    <Table
      aria-label="Service templates"
      data-testid="service-templates-table"
      data={serviceTemplates}
      columns={getServiceTemplatesColumns(showInferencePriority)}
      enablePagination
      rowRenderer={(serviceTemplate) => (
        <ServiceTemplatesTableRow
          key={serviceTemplate.id}
          serviceTemplate={serviceTemplate}
          showInferencePriority={showInferencePriority}
        />
      )}
      emptyTableView={<DashboardEmptyTableView onClearFilters={onClearFilters} />}
      toolbarContent={toolbarContent}
      onClearFilters={onClearFilters}
    />
  );
};

export default ServiceTemplatesTable;
