import { createExternalModelsColumns } from '~/app/pages/external-models/columns';
import type { ExternalModel } from '~/app/types/external-models';

const noop = jest.fn();

describe('createExternalModelsColumns', () => {
  it('forwards the provider-references header popover to the injected tracker', () => {
    const trackEvent = jest.fn();
    const columns = createExternalModelsColumns(trackEvent);

    const providerRefsColumn = columns.find((column) => column.field === 'providerRefs');
    providerRefsColumn?.info?.popoverProps?.onShow?.(new MouseEvent('show'));

    expect(trackEvent).toHaveBeenCalledTimes(1);
    expect(trackEvent).toHaveBeenCalledWith('External Models Info Popover Viewed', {
      infoTarget: 'column-external-provider',
      location: 'table-header',
    });
  });

  it('forwards the status header popover to the injected tracker', () => {
    const trackEvent = jest.fn();
    const columns = createExternalModelsColumns(trackEvent);

    const phaseColumn = columns.find((column) => column.field === 'phase');
    phaseColumn?.info?.popoverProps?.onShow?.(new MouseEvent('show'));

    expect(trackEvent).toHaveBeenCalledTimes(1);
    expect(trackEvent).toHaveBeenCalledWith('External Models Info Popover Viewed', {
      infoTarget: 'column-status',
      location: 'table-header',
    });
  });

  it('uses the current callback when the tracker is replaced', () => {
    const first = jest.fn();
    const replacement = jest.fn();
    const firstColumns = createExternalModelsColumns(first);
    firstColumns
      .find((column) => column.field === 'providerRefs')
      ?.info?.popoverProps?.onShow?.(new MouseEvent('show'));
    expect(first).toHaveBeenCalledTimes(1);
    expect(replacement).not.toHaveBeenCalled();

    const replacementColumns = createExternalModelsColumns(replacement);
    replacementColumns
      .find((column) => column.field === 'providerRefs')
      ?.info?.popoverProps?.onShow?.(new MouseEvent('show'));
    expect(first).toHaveBeenCalledTimes(1);
    expect(replacement).toHaveBeenCalledTimes(1);
  });

  it('places Status after Model and User access just before the row actions', () => {
    const columns = createExternalModelsColumns(noop);
    expect(columns.map((column) => column.field)).toEqual([
      'expand',
      'model',
      'phase',
      'providerRefs',
      'userAccess',
      'kebab',
    ]);
    expect(columns.map((column) => column.label)).toEqual([
      '',
      'Model',
      'Status',
      'Provider references',
      'User access',
      '',
    ]);
  });

  it('should sort by the displayed status and treat Active as Ready', () => {
    const sortByStatus = createExternalModelsColumns(noop).find(
      (column) => column.field === 'phase',
    )?.sortable;
    if (typeof sortByStatus !== 'function') {
      throw new Error('The Status column must be sortable');
    }

    const ready: ExternalModel = {
      name: 'ready-model',
      namespace: 'models',
      providerRefs: [],
      phase: 'Ready',
    };
    const active = { ...ready, name: 'active-model', phase: 'Active' };
    const pending = { ...ready, name: 'pending-model', phase: 'Pending' };

    expect([ready, active, pending].toSorted((a, b) => sortByStatus(a, b, 'phase'))).toEqual([
      pending,
      ready,
      active,
    ]);
  });
});
