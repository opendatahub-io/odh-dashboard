import '@testing-library/jest-dom';
import { renderHook, act } from '@testing-library/react';
import * as React from 'react';
import { MemoryRouter, useNavigationType, useSearchParams } from 'react-router-dom';
import { useMcpUrlSync } from '~/app/pages/mcpCatalog/hooks/useMcpUrlSync';

const searchParamsRef = { current: new URLSearchParams() };
const navigationTypeRef = { current: 'POP' as ReturnType<typeof useNavigationType> };

function SearchParamsCapture({ children }: { children: React.ReactNode }) {
  const [params] = useSearchParams();
  searchParamsRef.current = params;
  return React.createElement(React.Fragment, null, children);
}

function NavigationTypeCapture({ children }: { children: React.ReactNode }) {
  navigationTypeRef.current = useNavigationType();
  return React.createElement(React.Fragment, null, children);
}

function createWrapper(initialEntry = '/') {
  const Wrapper = ({ children }: { children: React.ReactNode }) =>
    React.createElement(
      MemoryRouter,
      { initialEntries: [initialEntry] },
      React.createElement(
        NavigationTypeCapture,
        null,
        React.createElement(SearchParamsCapture, null, children),
      ),
    );
  Wrapper.displayName = 'TestRouterWrapper';
  return Wrapper;
}

function getSearchParams(): URLSearchParams {
  return searchParamsRef.current;
}

describe('useMcpUrlSync', () => {
  it('returns empty initial state when URL has no params', () => {
    const { result } = renderHook(() => useMcpUrlSync(), {
      wrapper: createWrapper('/'),
    });
    expect(result.current.initialState).toEqual({
      searchQuery: '',
      filters: {},
      selectedSourceLabel: undefined,
    });
  });

  it('reads search query from URL', () => {
    const { result } = renderHook(() => useMcpUrlSync(), {
      wrapper: createWrapper('/?q=test-search'),
    });
    expect(result.current.initialState.searchQuery).toBe('test-search');
  });

  it('reads source label from URL', () => {
    const { result } = renderHook(() => useMcpUrlSync(), {
      wrapper: createWrapper('/?source=my-source'),
    });
    expect(result.current.initialState.selectedSourceLabel).toBe('my-source');
  });

  it('reads filter params from URL', () => {
    const { result } = renderHook(() => useMcpUrlSync(), {
      wrapper: createWrapper('/?deploymentMode=Local,Remote&license=MIT'),
    });
    expect(result.current.initialState.filters).toEqual({
      deploymentMode: ['Local', 'Remote'],
      license: ['MIT'],
    });
  });

  it('reads combined params from URL', () => {
    const { result } = renderHook(() => useMcpUrlSync(), {
      wrapper: createWrapper('/?q=hello&source=src1&labels=gpu,cpu'),
    });
    expect(result.current.initialState).toEqual({
      searchQuery: 'hello',
      selectedSourceLabel: 'src1',
      filters: { labels: ['gpu', 'cpu'] },
    });
  });

  it('syncToUrl writes state to URL params', () => {
    const { result } = renderHook(() => useMcpUrlSync(), {
      wrapper: createWrapper('/'),
    });
    act(() => {
      result.current.syncToUrl({
        searchQuery: 'my-query',
        selectedSourceLabel: 'source-1',
        filters: { deploymentMode: ['Local'] },
      });
    });
    const params = getSearchParams();
    expect(params.get('q')).toBe('my-query');
    expect(params.get('source')).toBe('source-1');
    expect(params.get('deploymentMode')).toBe('Local');
  });

  it('syncToUrl removes empty params', () => {
    const { result } = renderHook(() => useMcpUrlSync(), {
      wrapper: createWrapper('/?q=old&source=old-src&deploymentMode=Local'),
    });
    act(() => {
      result.current.syncToUrl({
        searchQuery: '',
        selectedSourceLabel: undefined,
        filters: {},
      });
    });
    const params = getSearchParams();
    expect(params.get('q')).toBeNull();
    expect(params.get('source')).toBeNull();
    expect(params.get('deploymentMode')).toBeNull();
  });

  it('pushes history when source changes', () => {
    const { result } = renderHook(() => useMcpUrlSync(), {
      wrapper: createWrapper('/'),
    });
    act(() => {
      result.current.syncToUrl({
        searchQuery: '',
        selectedSourceLabel: 'partners',
        filters: {},
      });
    });
    expect(navigationTypeRef.current).toBe('PUSH');
    expect(getSearchParams().get('source')).toBe('partners');
  });

  it('pushes history when source is cleared', () => {
    const { result } = renderHook(() => useMcpUrlSync(), {
      wrapper: createWrapper('/?source=partners'),
    });
    act(() => {
      result.current.syncToUrl({
        searchQuery: '',
        selectedSourceLabel: undefined,
        filters: {},
      });
    });
    expect(navigationTypeRef.current).toBe('PUSH');
    expect(getSearchParams().get('source')).toBeNull();
  });

  it('pushes history when switching source', () => {
    const { result } = renderHook(() => useMcpUrlSync(), {
      wrapper: createWrapper('/?source=partners'),
    });
    act(() => {
      result.current.syncToUrl({
        searchQuery: '',
        selectedSourceLabel: 'other',
        filters: {},
      });
    });
    expect(navigationTypeRef.current).toBe('PUSH');
    expect(getSearchParams().get('source')).toBe('other');
  });

  it('replaces history when only search changes', () => {
    const { result } = renderHook(() => useMcpUrlSync(), {
      wrapper: createWrapper('/?source=partners'),
    });
    act(() => {
      result.current.syncToUrl({
        searchQuery: 'nginx',
        selectedSourceLabel: 'partners',
        filters: {},
      });
    });
    expect(navigationTypeRef.current).toBe('REPLACE');
    expect(getSearchParams().get('q')).toBe('nginx');
    expect(getSearchParams().get('source')).toBe('partners');
  });

  it('replaces history when only filters change', () => {
    const { result } = renderHook(() => useMcpUrlSync(), {
      wrapper: createWrapper('/?source=partners'),
    });
    act(() => {
      result.current.syncToUrl({
        searchQuery: '',
        selectedSourceLabel: 'partners',
        filters: { deploymentMode: ['Local'] },
      });
    });
    expect(navigationTypeRef.current).toBe('REPLACE');
    expect(getSearchParams().get('deploymentMode')).toBe('Local');
    expect(getSearchParams().get('source')).toBe('partners');
  });
});
