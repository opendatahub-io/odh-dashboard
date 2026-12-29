export enum ServiceTemplatesFilterOptions {
  model = 'model',
}

export const serviceTemplatesFilterOptions = {
  [ServiceTemplatesFilterOptions.model]: 'Model',
};

export type ServiceTemplatesFilterSelection = { label: string; value: string };

export type ServiceTemplatesFilterDataType = Record<
  ServiceTemplatesFilterOptions,
  string | ServiceTemplatesFilterSelection | undefined
>;

export const initialServiceTemplatesFilterData: ServiceTemplatesFilterDataType = {
  [ServiceTemplatesFilterOptions.model]: undefined,
};
