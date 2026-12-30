import { mockServiceTemplate } from '~/__mocks__/mockServiceTemplates';
import {
  filterServiceTemplates,
  getServiceTemplateStatus,
  toServiceTemplateListItems,
} from '~/app/pages/service-templates/allServiceTemplates/utils';
import type { MaaSModelRefSummary } from '~/app/types/subscriptions';

const modelRef = (name: string, namespace: string, description?: string): MaaSModelRefSummary => ({
  name,
  namespace,
  description,
  modelRef: { kind: 'LLMInferenceService', name },
});

describe('getServiceTemplateStatus', () => {
  it.each([
    [0, 'Not enabled'],
    [1, 'Ready'],
    [3, 'Ready'],
  ])('should return the status for %s organizations', (enabledOrganizationCount, status) => {
    expect(getServiceTemplateStatus(mockServiceTemplate({ enabledOrganizationCount }))).toBe(
      status,
    );
  });
});

describe('toServiceTemplateListItems', () => {
  it('should add the description of the model with the same name and namespace', () => {
    const [listItem] = toServiceTemplateListItems(
      [mockServiceTemplate()],
      [
        modelRef('granite-3-8b-instruct', 'team-sandbox', 'In another namespace'),
        modelRef('granite-3-8b-instruct', 'maas-models', 'Follows instructions'),
      ],
    );

    expect(listItem).toEqual({
      ...mockServiceTemplate(),
      modelDescription: 'Follows instructions',
    });
  });

  it('should leave the description out when the model is not known', () => {
    const [listItem] = toServiceTemplateListItems([mockServiceTemplate()], []);

    expect(listItem.modelDescription).toBeUndefined();
  });
});

describe('filterServiceTemplates', () => {
  const granite = { ...mockServiceTemplate(), modelDescription: 'Follows instructions' };
  const flan = mockServiceTemplate({
    id: 'flan-standard',
    displayName: 'Flan Standard',
    models: [{ name: 'flan-t5', namespace: 'maas-models', unlimited: true }],
  });
  const flanSmall = mockServiceTemplate({
    id: 'flan-small-standard',
    displayName: 'Flan Small Standard',
    models: [{ name: 'flan-t5-small', namespace: 'maas-models', unlimited: true }],
  });
  const all = [granite, flan, flanSmall];

  it.each([undefined, '', '   '])('should return all service templates for %p', (model) => {
    expect(filterServiceTemplates(all, { model })).toEqual(all);
  });

  it.each([
    ['model name', 'Granite 3 8B'],
    ['model ID', '8b-instruct'],
    ['model description', 'follows'],
    ['text with spaces around it', '  GRANITE  '],
  ])('should match typed text by %s', (_name, model) => {
    expect(filterServiceTemplates(all, { model })).toEqual([granite]);
  });

  it('should match typed text that is a part of several model IDs', () => {
    expect(filterServiceTemplates(all, { model: 'flan-t5' })).toEqual([flan, flanSmall]);
  });

  it('should match a selected model by its exact ID', () => {
    expect(filterServiceTemplates(all, { model: { label: 'flan-t5', value: 'flan-t5' } })).toEqual([
      flan,
    ]);
  });

  it('should not match the name or description of the service template', () => {
    expect(filterServiceTemplates(all, { model: 'production workloads' })).toEqual([]);
    expect(filterServiceTemplates(all, { model: 'Flan Standard' })).toEqual([]);
  });
});
