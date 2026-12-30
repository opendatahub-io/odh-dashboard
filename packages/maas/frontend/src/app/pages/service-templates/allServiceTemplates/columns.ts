import { SortableData } from '@odh-dashboard/ui-core';
import { getServiceTemplateStatus, ServiceTemplateListItem } from './utils';

const serviceTemplatesColumns: SortableData<ServiceTemplateListItem>[] = [
  {
    label: 'Name',
    field: 'displayName',
    width: 25,
    sortable: (a, b) => a.displayName.localeCompare(b.displayName),
  },
  {
    label: 'Model',
    field: 'model',
    width: 25,
    sortable: ({ models: [a] }, { models: [b] }) =>
      (a.displayName ?? a.name).localeCompare(b.displayName ?? b.name),
  },
  {
    label: 'Status',
    field: 'status',
    sortable: (a, b) => getServiceTemplateStatus(a).localeCompare(getServiceTemplateStatus(b)),
  },
  {
    label: 'Token limits',
    field: 'tokenLimits',
    sortable: false,
  },
];

const inferencePriorityColumn: SortableData<ServiceTemplateListItem> = {
  label: 'Inference priority',
  field: 'inferencePriority',
  // A template without a priority gets the default value 0.
  sortable: (a, b) => (a.inferencePriority ?? 0) - (b.inferencePriority ?? 0),
  info: {
    popover:
      'Inference priority determines the scheduling order of inference requests. Requests with a higher priority value are scheduled first. If not specified, the default value of 0 is used.',
  },
};

export const getServiceTemplatesColumns = (
  showInferencePriority: boolean,
): SortableData<ServiceTemplateListItem>[] =>
  showInferencePriority
    ? [...serviceTemplatesColumns, inferencePriorityColumn]
    : serviceTemplatesColumns;
