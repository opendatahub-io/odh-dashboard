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
    // The same model name can be in several templates and namespaces. It gets one option, which
    // can be found by every display name and description.
    const textsByModel = new Map<
      string,
      { displayNames: Set<string>; descriptions: Set<string> }
    >();
    serviceTemplates.forEach(({ models: [model], modelDescription }) => {
      const texts = textsByModel.get(model.name) ?? {
        displayNames: new Set<string>(),
        descriptions: new Set<string>(),
      };
      if (model.displayName) {
        texts.displayNames.add(model.displayName);
      }
      if (modelDescription) {
        texts.descriptions.add(modelDescription);
      }
      textsByModel.set(model.name, texts);
    });
    return Array.from(
      textsByModel,
      ([name, { displayNames, descriptions }]): TypeaheadFilterOption => {
        const [content = name, ...otherNames] = displayNames;
        return { value: name, content, searchAliases: [...otherNames, ...descriptions] };
      },
    ).toSorted((a, b) => String(a.content).localeCompare(String(b.content)));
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
