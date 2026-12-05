import * as React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import {
  CollectionsContextProvider,
  useCollectionsContext,
} from '~/app/context/CollectionsContext';

const mockUseCollectionsQuery = jest.fn();

jest.mock('~/app/hooks/collections', () => ({
  useCollectionsQuery: (...args: unknown[]) => mockUseCollectionsQuery(...args),
}));

const ContextConsumer: React.FC = () => {
  const { loaded } = useCollectionsContext();
  return <span data-testid="collections-loaded">{String(loaded)}</span>;
};

describe('CollectionsContextProvider', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUseCollectionsQuery.mockReturnValue({
      data: { items: [] },
      isSuccess: true,
      error: null,
      refetch: jest.fn(),
    });
  });

  it('should fetch the unfiltered shared collection set', () => {
    render(
      <MemoryRouter initialEntries={['/evaluations?scope=system&domains=trustworthiness']}>
        <CollectionsContextProvider namespace="test-ns">
          <ContextConsumer />
        </CollectionsContextProvider>
      </MemoryRouter>,
    );

    expect(screen.getByTestId('collections-loaded')).toHaveTextContent('true');
    // No limit: the context prefetch uses the BFF fetch-all mode.
    expect(mockUseCollectionsQuery).toHaveBeenCalledWith('test-ns');
  });

  it('should mark the context loaded when fetching collections fails', () => {
    mockUseCollectionsQuery.mockReturnValue({
      data: undefined,
      isSuccess: false,
      error: new Error('Unable to load collections'),
      refetch: jest.fn(),
    });

    render(
      <MemoryRouter>
        <CollectionsContextProvider namespace="test-ns">
          <ContextConsumer />
        </CollectionsContextProvider>
      </MemoryRouter>,
    );

    expect(screen.getByTestId('collections-loaded')).toHaveTextContent('true');
  });
});
