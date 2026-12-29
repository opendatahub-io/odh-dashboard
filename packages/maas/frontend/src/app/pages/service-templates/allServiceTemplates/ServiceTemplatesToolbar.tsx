import * as React from 'react';
import FilterToolbar from '@odh-dashboard/ui-core/components/FilterToolbar';
import TypeaheadFilterField, { TypeaheadFilterOption } from '~/app/components/TypeaheadFilterField';
import {
  ServiceTemplatesFilterDataType,
  serviceTemplatesFilterOptions,
  ServiceTemplatesFilterOptions,
  ServiceTemplatesFilterSelection,
} from './const';
import { ServiceTemplateListItem } from './utils';

type ServiceTemplatesToolbarProps = {
  /** Source of the model options. */
  serviceTemplates: ServiceTemplateListItem[];
  filterData: ServiceTemplatesFilterDataType;
  onFilterUpdate: (
    key: ServiceTemplatesFilterOptions,
    value?: string | ServiceTemplatesFilterSelection,
  ) => void;
};

const ServiceTemplatesToolbar: React.FC<ServiceTemplatesToolbarProps> = ({
  serviceTemplates,
  filterData,
  onFilterUpdate,
}) => {
  const modelOptions = React.useMemo(() => {
    // Several service templates can have the same model.
    const optionsByModel = new Map<string, TypeaheadFilterOption>();
    serviceTemplates.forEach(({ models: [model], modelDescription }) =>
      optionsByModel.set(model.name, {
        value: model.name,
        content: model.displayName ?? model.name,
        ...(modelDescription ? { searchAliases: [modelDescription] } : {}),
      }),
    );
    return Array.from(optionsByModel.values()).toSorted((a, b) =>
      String(a.content).localeCompare(String(b.content)),
    );
  }, [serviceTemplates]);

  return (
    <FilterToolbar<ServiceTemplatesFilterOptions>
      testId="service-templates-table-toolbar"
      filterOptions={serviceTemplatesFilterOptions}
      filterOptionRenders={{
        [ServiceTemplatesFilterOptions.model]: ({ onChange, value, label }) => (
          <TypeaheadFilterField
            options={modelOptions}
            placeholder="Filter by model name, ID, or description"
            testId="service-templates-model-filter-toggle"
            onChange={onChange}
            value={value}
            label={label}
          />
        ),
      }}
      filterData={filterData}
      onFilterUpdate={onFilterUpdate}
    />
  );
};

export default ServiceTemplatesToolbar;
