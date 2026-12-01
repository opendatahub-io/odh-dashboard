import * as React from 'react';
import { renderHook } from '@odh-dashboard/jest-config/hooks';
import { waitFor } from '@testing-library/react';
import type { TemplateKind } from '@odh-dashboard/k8s-core';
import { HostApiContext, useTemplates } from '@odh-dashboard/plugin-core/host-api';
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
  const TestWrapper: React.FC<React.PropsWithChildren> = ({ children }) => {
    const hostApi = React.useContext(HostApiContext);
    const value = React.useMemo(
      () => ({ ...hostApi, supportsTemplates, useTemplates: mockUseTemplates }),
      [hostApi],
    );
    return <HostApiContext.Provider value={value}>{children}</HostApiContext.Provider>;
  };
  return TestWrapper;
};

describe('useFetchTemplate', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('returns the bridged template without issuing a direct k8sGetResource', async () => {
    const template = makeTemplate('my-template');
    mockUseTemplates.mockReturnValue([[template], true, undefined]);

    const { result } = renderHook(() => useFetchTemplate('my-template', 'test-project', true), {
      wrapper: makeWrapper(true),
    });

    await waitFor(() => expect(result.current.loaded).toBe(true));
    expect(result.current.data).toEqual(template);
    expect(mockK8sGetResource).not.toHaveBeenCalled();
  });

  it.each([undefined, new Error('Template watch failed')])(
    'falls back to a direct lookup when the bridge misses the template (%s)',
    async (error) => {
      const otherTemplate = { ...makeTemplate('other-template'), objects: [] };
      const directTemplate = makeTemplate('my-template');
      mockUseTemplates.mockReturnValue([[otherTemplate], !error, error]);
      mockK8sGetResource.mockResolvedValue(directTemplate);

      const { result } = renderHook(() => useFetchTemplate('my-template', 'test-project', true), {
        wrapper: makeWrapper(true),
      });

      await waitFor(() => expect(result.current.loaded).toBe(true));
      expect(result.current.data).toEqual(directTemplate);
      expect(mockK8sGetResource).toHaveBeenCalledTimes(1);
      expect(mockK8sGetResource).toHaveBeenCalledWith(
        expect.objectContaining({
          queryOptions: { ns: 'test-project', name: 'my-template' },
        }),
      );
    },
  );

  it('issues no direct request and stays unloaded when the host does not support templates', async () => {
    mockUseTemplates.mockReturnValue([[], true, undefined]);

    const { result } = renderHook(() => useFetchTemplate('my-template', 'test-project', true), {
      wrapper: makeWrapper(false),
    });

    // Give the hook time to settle — it must NOT transition to loaded.
    await waitFor(() => expect(mockUseTemplates).toHaveBeenCalled());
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

    await waitFor(() => expect(mockUseTemplates).toHaveBeenCalled());
    expect(mockK8sGetResource).not.toHaveBeenCalled();
    expect(result.current.loaded).toBe(false);
  });
});

describe('useFetchTemplates identity churn (RHAII stub shape)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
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
