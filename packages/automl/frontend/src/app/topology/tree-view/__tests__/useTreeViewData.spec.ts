/* eslint-disable camelcase -- test data matches AutomlModel API field names */
import { renderHook } from '@testing-library/react';
import { useTreeViewData } from '~/app/topology/tree-view/useTreeViewData';
import type { AutomlModel } from '~/app/context/AutomlResultsContext';

const createModel = (name: string): AutomlModel => ({
  name,
  location: {
    model_directory: '/models',
    predictor: 'predictor.pkl',
    notebook: 'notebook.ipynb',
  },
  metrics: { test_data: {} },
});

describe('useTreeViewData', () => {
  it('should select the rank-one model key when provided', () => {
    const models = {
      model_a: createModel('Model A'),
      model_b: createModel('Model B'),
    };

    const { result } = renderHook(() => useTreeViewData(models, [], 'model_b'));

    expect(result.current.selectedModel).toBe('model_b');
    expect(result.current.winnerModelLabel).toBe('Model B');
    expect(result.current.stageMapNodes).toEqual([]);
  });

  it('should preserve an exact rank-one record key when a FULL variant also exists', () => {
    const models = {
      foo: createModel('Base Model'),
      foo_FULL: createModel('Full Model'),
    };

    const { result } = renderHook(() => useTreeViewData(models, [], 'foo'));

    expect(result.current.selectedModel).toBe('foo');
    expect(result.current.winnerModelLabel).toBe('Base Model');
  });

  it('should leave selectedModel undefined when rank-one metadata is unavailable', () => {
    const models = {
      model_a: createModel('Model A'),
      model_b: createModel('Model B'),
    };

    const { result } = renderHook(() => useTreeViewData(models, undefined, undefined));

    expect(result.current.selectedModel).toBeUndefined();
  });

  it('should handle unavailable models without throwing', () => {
    const { result } = renderHook(() => useTreeViewData(undefined));

    expect(result.current.selectedModel).toBeUndefined();
    expect(result.current.stageMapNodes).toBeUndefined();
  });

  it('should leave selectedModel undefined when models are unavailable', () => {
    const { result } = renderHook(() => useTreeViewData(undefined, [], 'fallback-model'));

    expect(result.current.selectedModel).toBeUndefined();
  });

  it('should not use stage-map best model metadata to resolve the topology winner', () => {
    const models = {
      model_a: createModel('Model A'),
      model_b: createModel('Model B'),
    };

    const { result } = renderHook(() => useTreeViewData(models, [], undefined));

    expect(result.current.selectedModel).toBeUndefined();
  });

  it('should not select an invalid stage-map best model', () => {
    const models = {
      model_a: createModel('Model A'),
      model_b: createModel('Model B'),
    };

    const { result } = renderHook(() => useTreeViewData(models, [], undefined));

    expect(result.current.selectedModel).toBeUndefined();
  });

  it('should not fall back to stage-map metadata when rank-one metadata is stale', () => {
    const models = {
      model_a: createModel('Model A'),
      model_b: createModel('Model B'),
    };

    const { result } = renderHook(() => useTreeViewData(models, [], 'stale_best_model'));

    expect(result.current.selectedModel).toBeUndefined();
  });

  it('should preserve the models-record key when display names collide', () => {
    const models = {
      model_a: createModel('Shared Name'),
      model_b: createModel('Shared Name'),
    };

    const { result } = renderHook(() => useTreeViewData(models, [], 'model_b'));

    expect(result.current.selectedModel).toBe('model_b');
  });

  it('should alias ranks by display name without replacing existing model-key ranks', () => {
    const models = {
      model_a: { ...createModel('model_b'), metrics: { test_data: { accuracy: 0.9 } } },
      model_b: { ...createModel('Display Name B'), metrics: { test_data: { accuracy: 0.8 } } },
      model_c: { ...createModel('   '), metrics: { test_data: { accuracy: 0.7 } } },
    };

    const { result } = renderHook(() => useTreeViewData(models));

    expect(result.current.modelRanks).toEqual({
      model_a: 1,
      model_b: 2,
      model_c: 3,
      'Display Name B': 2,
    });
  });

  it('should preserve model-key ranks when display names are missing or non-string', () => {
    const models = {
      model_a: {
        ...createModel('Model A'),
        name: 42,
        metrics: { test_data: { accuracy: 0.9 } },
      },
      model_b: {
        ...createModel('Model B'),
        name: undefined,
        metrics: { test_data: { accuracy: 0.8 } },
      },
    } as unknown as Record<string, AutomlModel>;

    const { result } = renderHook(() => useTreeViewData(models));

    expect(result.current.modelRanks).toEqual({ model_a: 1, model_b: 2 });
  });

  it('should preserve provided backend ranks independently of topology nodes', () => {
    const models = {
      model_a: createModel('Model A'),
      model_b: createModel('Model B'),
    };

    const { result } = renderHook(() =>
      useTreeViewData(models, [], undefined, 'binary', undefined, {
        model_a: 2,
        model_b: 1,
      }),
    );

    expect(result.current.modelRanks).toEqual({
      model_a: 2,
      model_b: 1,
      'Model A': 2,
      'Model B': 1,
    });
    expect(result.current.selectedModel).toBeUndefined();
  });

  it('should skip null models when adding name aliases and preserve their key ranks', () => {
    const models = {
      model_a: null,
      model_b: { ...createModel('Model B'), metrics: { test_data: { accuracy: 0.9 } } },
    } as unknown as Record<string, AutomlModel>;

    const { result } = renderHook(() => useTreeViewData(models));

    expect(result.current.modelRanks).toEqual({ model_b: 1, model_a: 2, 'Model B': 1 });
  });
});
