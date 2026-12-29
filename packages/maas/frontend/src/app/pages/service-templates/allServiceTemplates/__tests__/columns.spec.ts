import { mockServiceTemplate } from '~/__mocks__/mockServiceTemplates';
import { getServiceTemplatesColumns } from '~/app/pages/service-templates/allServiceTemplates/columns';
import type { ServiceTemplate } from '~/app/types/service-templates';

const compare = (field: string, a: Partial<ServiceTemplate>, b: Partial<ServiceTemplate>) => {
  const column = getServiceTemplatesColumns(true).find((c) => c.field === field);
  if (typeof column?.sortable !== 'function') {
    throw new Error(`Column ${field} cannot be sorted`);
  }
  return column.sortable(mockServiceTemplate(a), mockServiceTemplate(b), field);
};

describe('getServiceTemplatesColumns', () => {
  const labels = ['Name', 'Model', 'Status', 'Token limits'];

  it('should have the inference priority column only when it is asked for', () => {
    expect(getServiceTemplatesColumns(false).map(({ label }) => label)).toEqual(labels);
    expect(getServiceTemplatesColumns(true).map(({ label }) => label)).toEqual([
      ...labels,
      'Inference priority',
    ]);
  });

  it('should sort by name', () => {
    expect(compare('displayName', { displayName: 'a' }, { displayName: 'b' })).toBeLessThan(0);
  });

  it('should sort by model, with the ID when there is no display name', () => {
    expect(
      compare(
        'model',
        { models: [{ name: 'z', namespace: 'maas-models', displayName: 'Alpha' }] },
        { models: [{ name: 'beta', namespace: 'maas-models' }] },
      ),
    ).toBeLessThan(0);
  });

  it('should sort by status', () => {
    expect(
      compare('status', { enabledOrganizationCount: 0 }, { enabledOrganizationCount: 1 }),
    ).toBeLessThan(0);
    expect(
      compare('status', { enabledOrganizationCount: 1 }, { enabledOrganizationCount: 3 }),
    ).toBe(0);
  });

  it('should sort a missing inference priority like the default value 0', () => {
    expect(
      compare('inferencePriority', { inferencePriority: undefined }, { inferencePriority: 1 }),
    ).toBeLessThan(0);
    expect(
      compare('inferencePriority', { inferencePriority: undefined }, { inferencePriority: -1 }),
    ).toBeGreaterThan(0);
  });
});
