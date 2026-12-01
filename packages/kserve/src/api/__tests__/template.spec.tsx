import * as React from 'react';
import { renderHook } from '@odh-dashboard/jest-config/hooks';
import { act, waitFor } from '@testing-library/react';
import type { TemplateKind } from '@odh-dashboard/k8s-core';
import { HostApiContext, useTemplates } from '@odh-dashboard/plugin-core/host-api';
import { ModelServingDataContext } from '@odh-dashboard/model-serving/shared/contexts/ModelServingDataContext';
import { k8sGetResource, k8sListResourceItems } from '@openshift/dynamic-plugin-sdk-utils';
import { useFetchTemplate, useFetchTemplates } from '../template';

jest.mock('@openshift/dynamic-plugin-sdk-utils', () => ({
  k8sGetResource: jest.fn(),
  k8sListResourceItems: jest.fn(),
}));

const mockK8sListResourceItems = jest.mocked(k8sListResourceItems);

const mockUseTemplates = jest.fn<
  ReturnType<typeof useTemplates>,
  Parameters<typeof useTemplates>
>();
const mockK8sGetResource = jest.mocked(k8sGetResource);

const makeTemplate = (name: string): TemplateKind =>
  ({
    apiVersion: 'template.openshift.io/v1',
    kind: 'Template',
    metadata: { name, namespace: 'test-project' },
    objects: [{ metadata: { name } }],
  } as unknown as TemplateKind);

const makeWrapper = (supportsTemplates?: boolean) => {
  const servingData = { deploymentPolicy: { supportsTemplates } };
  const TestWrapper: React.FC<React.PropsWithChildren> = ({ children }) => {
    const hostApi = React.useContext(HostApiContext);
    const value = React.useMemo(() => ({ ...hostApi, useTemplates: mockUseTemplates }), [hostApi]);
    return (
      <HostApiContext.Provider value={value}>
        <ModelServingDataContext.Provider value={servingData}>
          {children}
        </ModelServingDataContext.Provider>
      </HostApiContext.Provider>
    );
  };
  return TestWrapper;
};

describe('useFetchTemplate', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('should fetch the exact object name even when another template embeds a runtime with that name', async () => {
    const template = makeTemplate('my-template');
    const other = { ...makeTemplate('other-template'), objects: template.objects };
    mockUseTemplates.mockReturnValue([[other, template], true, undefined]);
    mockK8sGetResource.mockResolvedValue(template);

    const { result } = renderHook(() => useFetchTemplate('my-template', 'test-project', true), {
      wrapper: makeWrapper(true),
    });

    await waitFor(() => expect(result.current.data).toEqual(template));
    expect(mockK8sGetResource).toHaveBeenCalledWith(
      expect.objectContaining({ queryOptions: { ns: 'test-project', name: 'my-template' } }),
    );
    expect(mockUseTemplates).not.toHaveBeenCalled();
  });

  it('should fetch a project template even while the host watch is unloaded', async () => {
    const template = makeTemplate('my-template');
    mockUseTemplates.mockReturnValue([[], false, undefined]);
    mockK8sGetResource.mockResolvedValue(template);

    const { result } = renderHook(() => useFetchTemplate('my-template', 'test-project', true), {
      wrapper: makeWrapper(true),
    });

    await waitFor(() => expect(result.current.data).toEqual(template));
    expect(mockUseTemplates).not.toHaveBeenCalled();
  });

  it('issues no direct request and stays unloaded when the host does not support templates', async () => {
    mockUseTemplates.mockReturnValue([[], true, undefined]);

    const { result } = renderHook(() => useFetchTemplate('my-template', 'test-project', true), {
      wrapper: makeWrapper(false),
    });

    // Give the hook time to settle — it must NOT transition to loaded.
    await act(() => Promise.resolve());
    expect(mockUseTemplates).not.toHaveBeenCalled();
    expect(result.current.loaded).toBe(false);
    expect(result.current.data).toBeUndefined();
    expect(mockK8sGetResource).not.toHaveBeenCalled();
  });

  it('defaults supportsTemplates to true when the host does not set it', async () => {
    const otherTemplate = makeTemplate('other-template');
    const directTemplate = makeTemplate('my-template');
    mockUseTemplates.mockReturnValue([[otherTemplate], true, undefined]);
    mockK8sGetResource.mockResolvedValue(directTemplate);

    const { result } = renderHook(() => useFetchTemplate('my-template', 'test-project', true), {
      wrapper: makeWrapper(undefined),
    });

    await waitFor(() => expect(result.current.loaded).toBe(true));
    expect(result.current.data).toEqual(directTemplate);
    expect(mockK8sGetResource).toHaveBeenCalledTimes(1);
  });

  it('does not fetch when shouldFetch is false', async () => {
    mockUseTemplates.mockReturnValue([[], true, undefined]);

    const { result } = renderHook(() => useFetchTemplate('my-template', 'test-project', false), {
      wrapper: makeWrapper(true),
    });

    await act(() => Promise.resolve());
    expect(mockUseTemplates).not.toHaveBeenCalled();
    expect(mockK8sGetResource).not.toHaveBeenCalled();
    expect(result.current.loaded).toBe(false);
  });
});

describe('useFetchTemplates identity churn (RHAII stub shape)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('should return bridge data on refresh only after a successful load', async () => {
    const templates: TemplateKind[] = [];
    const error = new Error('Template bridge unavailable');
    mockUseTemplates.mockReturnValue([templates, true, error]);
    const { result, rerender } = renderHook(() => useFetchTemplates('test-project'), {
      wrapper: makeWrapper(false),
    });

    expect(result.current.error).toBe(error);
    await expect(result.current.refresh()).resolves.toBeUndefined();
    mockUseTemplates.mockReturnValue([templates, false, undefined]);
    rerender();
    await expect(result.current.refresh()).resolves.toBeUndefined();
    mockUseTemplates.mockReturnValue([templates, true, undefined]);
    rerender();
    expect(result.current.error).toBeUndefined();
    await expect(result.current.refresh()).resolves.toBe(templates);
    expect(mockK8sListResourceItems).not.toHaveBeenCalled();
  });

  it('RHAII-like stub: fresh [] per render must not loop', async () => {
    let calls = 0;
    // Mimic the RHAII host: useTemplates returns a NEW empty array every render.
    // A stable mockReturnValue would hide the identity-churn loop this test guards against.
    mockUseTemplates.mockImplementation(() => {
      calls += 1;
      return [[], true, undefined] as unknown as ReturnType<typeof useTemplates>;
    });

    const { result } = renderHook(() => useFetchTemplates('opendatahub'), {
      wrapper: makeWrapper(false),
    });

    // Let any pending microtasks/effect loops run
    await new Promise((r) => {
      setTimeout(r, 200);
    });

    expect(result.current.data).toEqual([]);
    expect(result.current.loaded).toBe(true);
    // If a re-render loop exists, calls grows unboundedly during the wait window.
    // A healthy mount settles at a handful of renders.
    expect(calls).toBeLessThan(50);
    expect(mockK8sListResourceItems).not.toHaveBeenCalled();
  });

  it('ODH-like host: direct list is the authoritative source when supportsTemplates is true', async () => {
    mockUseTemplates.mockImplementation(
      () => [[], true, undefined] as unknown as ReturnType<typeof useTemplates>,
    );
    mockK8sListResourceItems.mockResolvedValue([makeTemplate('direct-template')]);

    const { result } = renderHook(() => useFetchTemplates('test-project'), {
      wrapper: makeWrapper(true),
    });

    await waitFor(() => expect(result.current.loaded).toBe(true));
    expect(result.current.data).toEqual([makeTemplate('direct-template')]);
    expect(mockK8sListResourceItems).toHaveBeenCalled();
  });
});
