import type { ServiceTemplate } from '~/app/types/service-templates';
import type { MaaSModelRefSummary } from '~/app/types/subscriptions';
import { ServiceTemplatesFilterDataType, ServiceTemplatesFilterOptions } from './const';

/** The service template itself does not have the description of its model. */
export type ServiceTemplateListItem = ServiceTemplate & { modelDescription?: string };

export enum ServiceTemplateStatus {
  READY = 'Ready',
  NOT_ENABLED = 'Not enabled',
}

export const getServiceTemplateStatus = ({
  enabledOrganizationCount,
}: ServiceTemplate): ServiceTemplateStatus =>
  enabledOrganizationCount > 0 ? ServiceTemplateStatus.READY : ServiceTemplateStatus.NOT_ENABLED;

export const toServiceTemplateListItems = (
  serviceTemplates: ServiceTemplate[],
  modelRefs: MaaSModelRefSummary[],
): ServiceTemplateListItem[] =>
  serviceTemplates.map((serviceTemplate) => {
    const [model] = serviceTemplate.models;
    return {
      ...serviceTemplate,
      modelDescription: modelRefs.find(
        (ref) => ref.name === model.name && ref.namespace === model.namespace,
      )?.description,
    };
  });

/** A selected option matches the model ID exactly, typed text matches a part of any model text. */
export const filterServiceTemplates = (
  serviceTemplates: ServiceTemplateListItem[],
  filterData: ServiceTemplatesFilterDataType,
): ServiceTemplateListItem[] => {
  const modelFilter = filterData[ServiceTemplatesFilterOptions.model];
  if (typeof modelFilter === 'object') {
    return serviceTemplates.filter(({ models: [model] }) => model.name === modelFilter.value);
  }
  const fragment = modelFilter?.trim().toLowerCase();
  if (!fragment) {
    return serviceTemplates;
  }
  return serviceTemplates.filter(({ models: [model], modelDescription }) =>
    [model.name, model.displayName, modelDescription].some((text) =>
      text?.toLowerCase().includes(fragment),
    ),
  );
};
