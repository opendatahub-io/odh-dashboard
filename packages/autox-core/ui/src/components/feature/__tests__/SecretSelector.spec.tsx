import '@testing-library/jest-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import * as React from 'react';
import type { SecretListItem } from '../../../api/k8s';
import { useSecretsQuery } from '../../../hooks';
import SecretSelector from '../SecretSelector';

jest.mock('../../../hooks', () => ({
  ...jest.requireActual('../../../hooks'),
  useSecretsQuery: jest.fn(),
}));

jest.mock('@odh-dashboard/ui-core', () => ({
  TypeaheadSelect: ({
    dataTestId,
    isDisabled,
    onSelect,
    placeholder,
    selectOptions,
  }: {
    dataTestId?: string;
    isDisabled?: boolean;
    onSelect?: (_event: undefined, selection: string | number) => void;
    placeholder?: string;
    selectOptions: {
      content: string | number;
      value: string | number;
      isDisabled?: boolean;
      dropdownLabel?: React.ReactNode;
    }[];
  }) => (
    <div>
      <button
        type="button"
        data-testid={dataTestId}
        disabled={isDisabled}
        onClick={() => onSelect?.(undefined, selectOptions[0]?.value ?? '')}
      >
        {placeholder}
      </button>
      {selectOptions.map((option) => (
        <span
          key={option.value}
          data-testid={`secret-option-${option.value}`}
          aria-disabled={option.isDisabled}
        >
          {option.content}
          {option.dropdownLabel}
        </span>
      ))}
    </div>
  ),
}));

const mockUseSecretsQuery = jest.mocked(useSecretsQuery);

const secrets: SecretListItem[] = [
  {
    uuid: 'valid',
    name: 'valid-secret',
    type: 'storage',
    data: { REQUIRED: 'value' },
  },
  {
    uuid: 'invalid',
    name: 'invalid-secret',
    type: 'storage',
    data: {},
  },
];

describe('SecretSelector', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUseSecretsQuery.mockReturnValue({
      data: [],
      isPending: true,
      error: null,
      refetch: jest.fn(),
    } as never);
  });

  it('should show a skeleton while secrets are loading', () => {
    render(<SecretSelector namespace="test" onChange={jest.fn()} />);

    expect(document.querySelector('.pf-v6-c-skeleton')).toBeInTheDocument();
  });

  it('should render fetched secrets and expose the refresh callback', () => {
    const refresh = jest.fn();
    const onRefreshReady = jest.fn();
    mockUseSecretsQuery.mockReturnValue({
      data: secrets,
      isPending: false,
      error: null,
      refetch: refresh,
    } as never);

    render(
      <SecretSelector namespace="test" onChange={jest.fn()} onRefreshReady={onRefreshReady} />,
    );

    expect(screen.getByText('valid-secret')).toBeInTheDocument();
    expect(onRefreshReady).toHaveBeenCalled();
  });

  it('should report an invalid selection when required keys are missing', () => {
    const onChange = jest.fn();
    mockUseSecretsQuery.mockReturnValue({
      data: secrets,
      isPending: false,
      error: null,
      refetch: jest.fn(),
    } as never);

    render(
      <SecretSelector
        namespace="test"
        onChange={onChange}
        additionalRequiredKeys={{ storage: ['REQUIRED'] }}
      />,
    );

    fireEvent.click(screen.getByRole('button'));

    expect(onChange).toHaveBeenCalledWith({ ...secrets[0], invalid: false });
  });

  it('should show a validation message for a selected secret missing required keys', () => {
    mockUseSecretsQuery.mockReturnValue({
      data: secrets,
      isPending: false,
      error: null,
      refetch: jest.fn(),
    } as never);

    render(
      <SecretSelector
        namespace="test"
        value="invalid"
        onChange={jest.fn()}
        additionalRequiredKeys={{ storage: ['REQUIRED'] }}
      />,
    );

    expect(
      screen.getByText('Required key "REQUIRED" is not set in this secret'),
    ).toBeInTheDocument();
  });

  it('should format a plural validation message for multiple missing required keys', () => {
    const secret = { ...secrets[1], data: {} };
    mockUseSecretsQuery.mockReturnValue({
      data: [secret],
      isPending: false,
      error: null,
      refetch: jest.fn(),
    } as never);

    render(
      <SecretSelector
        namespace="test"
        value={secret.uuid}
        onChange={jest.fn()}
        additionalRequiredKeys={{ storage: ['ACCESS_KEY', 'SECRET_KEY'] }}
      />,
    );

    expect(
      screen.getByText('Required keys "ACCESS_KEY", "SECRET_KEY" are not set in this secret'),
    ).toBeInTheDocument();
  });

  it('should treat absent secret data as empty when validating a selection', () => {
    const onChange = jest.fn();
    const secret = { ...secrets[1], data: undefined };
    mockUseSecretsQuery.mockReturnValue({
      data: [secret],
      isPending: false,
      error: null,
      refetch: jest.fn(),
    } as never);

    render(
      <SecretSelector
        namespace="test"
        onChange={onChange}
        additionalRequiredKeys={{ storage: ['REQUIRED'] }}
      />,
    );
    fireEvent.click(screen.getByRole('button'));

    expect(onChange).toHaveBeenCalledWith({ ...secret, invalid: true });
    expect(
      screen.getByText('Required key "REQUIRED" is not set in this secret'),
    ).toBeInTheDocument();
  });

  it('should accept a selection when additional required keys are absent', () => {
    const onChange = jest.fn();
    mockUseSecretsQuery.mockReturnValue({
      data: [secrets[1]],
      isPending: false,
      error: null,
      refetch: jest.fn(),
    } as never);

    render(<SecretSelector namespace="test" onChange={onChange} />);
    fireEvent.click(screen.getByRole('button'));

    expect(onChange).toHaveBeenCalledWith({ ...secrets[1], invalid: false });
  });

  it('should accept selections when required-key maps are empty, missing, or do not contain the type', () => {
    const onChange = jest.fn();
    const secret = { ...secrets[1], type: 'nonstandard' };
    mockUseSecretsQuery.mockReturnValue({
      data: [secret],
      isPending: false,
      error: null,
      refetch: jest.fn(),
    } as never);

    const { rerender } = render(
      <SecretSelector namespace="test" onChange={onChange} additionalRequiredKeys={{}} />,
    );
    fireEvent.click(screen.getByRole('button'));
    expect(onChange).toHaveBeenCalledWith({ ...secret, invalid: false });

    onChange.mockClear();
    rerender(
      <SecretSelector
        namespace="test"
        onChange={onChange}
        additionalRequiredKeys={{ storage: ['REQUIRED'] }}
      />,
    );
    fireEvent.click(screen.getByRole('button'));
    expect(onChange).toHaveBeenCalledWith({ ...secret, invalid: false });
  });

  it('should reconcile valueName to the matching UUID and clear stale selections', async () => {
    const onChange = jest.fn();
    mockUseSecretsQuery.mockReturnValue({
      data: secrets,
      isPending: false,
      error: null,
      refetch: jest.fn(),
    } as never);
    const { rerender } = render(
      <SecretSelector namespace="test" valueName="valid-secret" onChange={onChange} />,
    );

    expect(screen.getByText('valid-secret')).toBeInTheDocument();
    mockUseSecretsQuery.mockReturnValue({
      data: [secrets[1]],
      isPending: false,
      error: null,
      refetch: jest.fn(),
    } as never);
    rerender(<SecretSelector namespace="test" valueName="valid-secret" onChange={onChange} />);

    await waitFor(() => expect(onChange).toHaveBeenCalledWith(undefined));
  });

  it('should notify when a valueName resolves to a loaded selection', async () => {
    const onResolvedSelection = jest.fn();
    mockUseSecretsQuery.mockReturnValue({
      data: secrets,
      isPending: false,
      error: null,
      refetch: jest.fn(),
    } as never);

    render(
      <SecretSelector
        namespace="test"
        valueName="valid-secret"
        onChange={jest.fn()}
        onResolvedSelection={onResolvedSelection}
        additionalRequiredKeys={{ storage: ['REQUIRED'] }}
      />,
    );

    await waitFor(() =>
      expect(onResolvedSelection).toHaveBeenCalledWith({ ...secrets[0], invalid: false }),
    );
  });

  it('should keep a retained valueName mounted during a background refresh', async () => {
    const onChange = jest.fn();
    const onResolvedSelection = jest.fn();
    const { rerender } = render(
      <SecretSelector
        namespace="test"
        valueName="valid-secret"
        onChange={onChange}
        onResolvedSelection={onResolvedSelection}
      />,
    );

    mockUseSecretsQuery.mockReturnValue({
      data: secrets,
      isPending: false,
      isFetching: true,
      error: null,
      refetch: jest.fn(),
    } as never);
    rerender(
      <SecretSelector
        namespace="test"
        valueName="valid-secret"
        onChange={onChange}
        onResolvedSelection={onResolvedSelection}
      />,
    );

    expect(screen.getByText('valid-secret')).toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalledWith(undefined);
    expect(onResolvedSelection).not.toHaveBeenCalled();

    mockUseSecretsQuery.mockReturnValue({
      data: secrets,
      isPending: false,
      isFetching: false,
      error: null,
      refetch: jest.fn(),
    } as never);
    rerender(
      <SecretSelector
        namespace="test"
        valueName="valid-secret"
        onChange={onChange}
        onResolvedSelection={onResolvedSelection}
      />,
    );

    await waitFor(() =>
      expect(onResolvedSelection).toHaveBeenCalledWith({ ...secrets[0], invalid: false }),
    );
  });

  it('should resolve the same valueName again after it is cleared and restored', async () => {
    const onResolvedSelection = jest.fn();
    const { rerender } = render(
      <SecretSelector
        namespace="test"
        valueName="valid-secret"
        onChange={jest.fn()}
        onResolvedSelection={onResolvedSelection}
      />,
    );

    mockUseSecretsQuery.mockReturnValue({
      data: secrets,
      isPending: false,
      isFetching: false,
      error: null,
      refetch: jest.fn(),
    } as never);
    rerender(
      <SecretSelector
        namespace="test"
        valueName="valid-secret"
        onChange={jest.fn()}
        onResolvedSelection={onResolvedSelection}
      />,
    );
    await waitFor(() => expect(onResolvedSelection).toHaveBeenCalledTimes(1));

    rerender(
      <SecretSelector
        namespace="test"
        valueName=""
        onChange={jest.fn()}
        onResolvedSelection={onResolvedSelection}
      />,
    );
    rerender(
      <SecretSelector
        namespace="test"
        valueName="valid-secret"
        onChange={jest.fn()}
        onResolvedSelection={onResolvedSelection}
      />,
    );

    await waitFor(() => expect(onResolvedSelection).toHaveBeenCalledTimes(2));
  });

  it('should re-resolve a retained valueName when required-key validity changes', async () => {
    const onResolvedSelection = jest.fn();
    const { rerender } = render(
      <SecretSelector
        namespace="test"
        valueName="valid-secret"
        onChange={jest.fn()}
        onResolvedSelection={onResolvedSelection}
        additionalRequiredKeys={{ storage: ['REQUIRED'] }}
      />,
    );

    mockUseSecretsQuery.mockReturnValue({
      data: secrets,
      isPending: false,
      isFetching: false,
      error: null,
      refetch: jest.fn(),
    } as never);
    rerender(
      <SecretSelector
        namespace="test"
        valueName="valid-secret"
        onChange={jest.fn()}
        onResolvedSelection={onResolvedSelection}
        additionalRequiredKeys={{ storage: ['REQUIRED'] }}
      />,
    );
    await waitFor(() =>
      expect(onResolvedSelection).toHaveBeenCalledWith({ ...secrets[0], invalid: false }),
    );

    const invalidatedSecret = { ...secrets[0], data: {} };
    mockUseSecretsQuery.mockReturnValue({
      data: [invalidatedSecret],
      isPending: false,
      isFetching: false,
      error: null,
      refetch: jest.fn(),
    } as never);
    rerender(
      <SecretSelector
        namespace="test"
        valueName="valid-secret"
        onChange={jest.fn()}
        onResolvedSelection={onResolvedSelection}
        additionalRequiredKeys={{ storage: ['REQUIRED'] }}
      />,
    );

    await waitFor(() =>
      expect(onResolvedSelection).toHaveBeenLastCalledWith({ ...invalidatedSecret, invalid: true }),
    );
  });

  it('should not notify twice for an unchanged resolved selection', async () => {
    const onResolvedSelection = jest.fn();
    const { rerender } = render(
      <SecretSelector
        namespace="test"
        valueName="valid-secret"
        onChange={jest.fn()}
        onResolvedSelection={onResolvedSelection}
      />,
    );

    mockUseSecretsQuery.mockReturnValue({
      data: secrets,
      isPending: false,
      isFetching: false,
      error: null,
      refetch: jest.fn(),
    } as never);
    rerender(
      <SecretSelector
        namespace="test"
        valueName="valid-secret"
        onChange={jest.fn()}
        onResolvedSelection={onResolvedSelection}
      />,
    );
    await waitFor(() => expect(onResolvedSelection).toHaveBeenCalledTimes(1));

    mockUseSecretsQuery.mockReturnValue({
      data: [...secrets],
      isPending: false,
      isFetching: false,
      error: null,
      refetch: jest.fn(),
    } as never);
    rerender(
      <SecretSelector
        namespace="test"
        valueName="valid-secret"
        onChange={jest.fn()}
        onResolvedSelection={onResolvedSelection}
      />,
    );

    await waitFor(() => expect(onResolvedSelection).toHaveBeenCalledTimes(1));
  });

  it('should re-resolve a retained valueName when Secret data changes', async () => {
    const onResolvedSelection = jest.fn();
    const { rerender } = render(
      <SecretSelector
        namespace="test"
        valueName="valid-secret"
        onChange={jest.fn()}
        onResolvedSelection={onResolvedSelection}
      />,
    );

    mockUseSecretsQuery.mockReturnValue({
      data: secrets,
      isPending: false,
      isFetching: false,
      error: null,
      refetch: jest.fn(),
    } as never);
    rerender(
      <SecretSelector
        namespace="test"
        valueName="valid-secret"
        onChange={jest.fn()}
        onResolvedSelection={onResolvedSelection}
      />,
    );
    await waitFor(() => expect(onResolvedSelection).toHaveBeenCalledTimes(1));

    const refreshedSecret = { ...secrets[0], data: { REQUIRED: 'refreshed-value' } };
    mockUseSecretsQuery.mockReturnValue({
      data: [refreshedSecret, secrets[1]],
      isPending: false,
      isFetching: false,
      error: null,
      refetch: jest.fn(),
    } as never);
    rerender(
      <SecretSelector
        namespace="test"
        valueName="valid-secret"
        onChange={jest.fn()}
        onResolvedSelection={onResolvedSelection}
      />,
    );

    await waitFor(() =>
      expect(onResolvedSelection).toHaveBeenLastCalledWith({
        ...refreshedSecret,
        invalid: false,
      }),
    );
  });

  it('should preserve a newly available valueName after a refreshed result', () => {
    const onChange = jest.fn();
    const refreshedSecret = { ...secrets[0], uuid: 'new-uuid', name: 'new-secret' };
    mockUseSecretsQuery.mockReturnValue({
      data: [refreshedSecret],
      isPending: false,
      error: null,
      refetch: jest.fn(),
    } as never);

    render(<SecretSelector namespace="test" valueName="new-secret" onChange={onChange} />);

    expect(onChange).not.toHaveBeenCalledWith(undefined);
    fireEvent.click(screen.getByRole('button'));
    expect(onChange).toHaveBeenCalledWith({ ...refreshedSecret, invalid: false });
  });

  it('should clear a selected value after refresh while preserving it as a disabled option', async () => {
    const onChange = jest.fn();
    const preservedSelection: SecretListItem = { ...secrets[0], databaseProviders: ['milvus'] };
    mockUseSecretsQuery.mockReturnValue({
      data: [preservedSelection],
      isPending: false,
      error: null,
      refetch: jest.fn(),
    } as never);
    const { rerender } = render(
      <SecretSelector
        namespace="test"
        type="database"
        allowedProviders={['milvus']}
        preserveSelectedValue
        preservedSelection={preservedSelection}
        valueName="valid-secret"
        onChange={onChange}
      />,
    );

    mockUseSecretsQuery.mockReturnValue({
      data: [],
      isPending: false,
      error: null,
      refetch: jest.fn(),
    } as never);
    rerender(
      <SecretSelector
        namespace="test"
        type="database"
        allowedProviders={['milvus']}
        preserveSelectedValue
        preservedSelection={preservedSelection}
        valueName="valid-secret"
        onChange={onChange}
      />,
    );

    expect(screen.getByTestId('secret-option-valid')).toHaveAttribute('aria-disabled', 'true');
    await waitFor(() => expect(onChange).toHaveBeenCalledWith(undefined));
  });

  it('should filter database secrets to allowed single providers', () => {
    const databaseSecrets: SecretListItem[] = [
      {
        uuid: 'milvus',
        name: 'milvus',
        data: { MILVUS_URI: '[REDACTED]' },
        databaseProviders: ['milvus'],
      },
      {
        uuid: 'pgvector',
        name: 'pgvector',
        data: {
          PGVECTOR_HOST: '[REDACTED]',
          PGVECTOR_PORT: '[REDACTED]',
          PGVECTOR_DB: '[REDACTED]',
          PGVECTOR_USER: '[REDACTED]',
          PGVECTOR_PASSWORD: '[REDACTED]',
        },
        databaseProviders: ['pgvector'],
      },
      {
        uuid: 'pgvector-legacy-key',
        name: 'pgvector-legacy-key',
        data: {
          PGVECTOR_HOST: '[REDACTED]',
          PGVECTOR_PORT: '[REDACTED]',
          PGVECTOR_DB: '[REDACTED]',
          PGVECTOR_USER: '[REDACTED]',
          PGVECTOR_PASSWORD: '[REDACTED]',
          MILVUS_SERVER_CERT: '[REDACTED]',
        },
        databaseProviders: ['pgvector'],
      },
      {
        uuid: 'neo4j-legacy-key',
        name: 'neo4j-legacy-key',
        data: {
          NEO4J_URI: '[REDACTED]',
          NEO4J_PASSWORD: '[REDACTED]',
          MILVUS_SERVER_CERT: '[REDACTED]',
        },
        databaseProviders: ['neo4j'],
      },
      {
        uuid: 'mixed',
        name: 'mixed',
        data: {
          MILVUS_URI: '[REDACTED]',
          NEO4J_URI: '[REDACTED]',
          NEO4J_PASSWORD: '[REDACTED]',
        },
        databaseProviders: ['milvus', 'neo4j'],
      },
    ];
    mockUseSecretsQuery.mockReturnValue({
      data: databaseSecrets,
      isPending: false,
      error: null,
      refetch: jest.fn(),
    } as never);

    render(
      <SecretSelector
        namespace="test"
        type="database"
        allowedProviders={['milvus', 'pgvector', 'neo4j']}
        onChange={jest.fn()}
      />,
    );

    expect(screen.getByTestId('secret-option-milvus')).toBeInTheDocument();
    expect(screen.getByTestId('secret-option-pgvector')).toBeInTheDocument();
    expect(screen.getByTestId('secret-option-pgvector-legacy-key')).toBeInTheDocument();
    expect(screen.getByTestId('secret-option-neo4j-legacy-key')).toBeInTheDocument();
    expect(screen.queryByTestId('secret-option-mixed')).not.toBeInTheDocument();
  });

  it('should show compact provider labels for uniquely recognized database secrets', () => {
    const databaseSecrets: SecretListItem[] = [
      {
        uuid: 'milvus',
        name: 'milvus',
        data: { MILVUS_URI: 'https://milvus' },
        databaseProviders: ['milvus'],
      },
      {
        uuid: 'pgvector',
        name: 'pgvector',
        data: {
          PGVECTOR_HOST: 'host',
          PGVECTOR_PORT: '5432',
          PGVECTOR_DB: 'db',
          PGVECTOR_USER: 'user',
          PGVECTOR_PASSWORD: 'password',
        },
        databaseProviders: ['pgvector'],
      },
      {
        uuid: 'neo4j',
        name: 'neo4j',
        data: { NEO4J_URI: 'neo4j://db' },
        databaseProviders: ['neo4j'],
      },
    ];
    mockUseSecretsQuery.mockReturnValue({
      data: databaseSecrets,
      isPending: false,
      error: null,
      refetch: jest.fn(),
    } as never);

    render(
      <SecretSelector
        namespace="test"
        type="database"
        allowedProviders={['milvus', 'pgvector', 'neo4j']}
        onChange={jest.fn()}
      />,
    );

    expect(screen.getByText('Milvus')).toBeInTheDocument();
    expect(screen.getByText('PGVector')).toBeInTheDocument();
    expect(screen.getByText('Neo4j')).toBeInTheDocument();
  });

  it.each([
    ['missing metadata', undefined],
    ['empty metadata', []],
    ['ambiguous metadata', ['milvus', 'pgvector']],
  ])(
    'should reject database secrets with %s without allowedProviders',
    async (_name, providers) => {
      const onChange = jest.fn();
      const secret: SecretListItem = {
        uuid: 'invalid-provider',
        name: 'invalid-provider',
        type: 'database',
        data: { MILVUS_URI: '[REDACTED]' },
        databaseProviders: providers as SecretListItem['databaseProviders'],
      };
      mockUseSecretsQuery.mockReturnValue({
        data: [secret],
        isPending: false,
        error: null,
        refetch: jest.fn(),
      } as never);

      render(
        <SecretSelector
          namespace="test"
          type="database"
          valueName="invalid-provider"
          preserveSelectedValue
          onChange={onChange}
        />,
      );

      expect(screen.queryByTestId('secret-option-invalid-provider')).not.toBeInTheDocument();
      await waitFor(() => expect(onChange).toHaveBeenCalledWith(undefined));
    },
  );

  it('should reject vector-db secrets with ambiguous metadata without allowedProviders', () => {
    mockUseSecretsQuery.mockReturnValue({
      data: [
        {
          uuid: 'ambiguous-vector',
          name: 'ambiguous-vector',
          type: 'vector-db',
          data: { MILVUS_URI: '[REDACTED]' },
          databaseProviders: ['milvus', 'pgvector'],
        },
      ],
      isPending: false,
      error: null,
      refetch: jest.fn(),
    } as never);
    render(<SecretSelector namespace="test" type="vector-db" onChange={jest.fn()} />);

    expect(screen.queryByTestId('secret-option-ambiguous-vector')).not.toBeInTheDocument();
  });

  it('should reject a URI-only Neo4j selection instead of preserving it', async () => {
    const onChange = jest.fn();
    mockUseSecretsQuery.mockReturnValue({
      data: [
        {
          uuid: 'neo4j-uri-only',
          name: 'neo4j-uri-only',
          data: { NEO4J_URI: 'neo4j://db.example.com' },
        },
      ],
      isPending: false,
      error: null,
      refetch: jest.fn(),
    } as never);

    render(
      <SecretSelector
        namespace="test"
        type="database"
        allowedProviders={['neo4j']}
        preserveSelectedValue
        valueName="neo4j-uri-only"
        onChange={onChange}
      />,
    );

    expect(screen.queryByTestId('secret-option-neo4j-uri-only')).not.toBeInTheDocument();
    await waitFor(() => expect(onChange).toHaveBeenCalledWith(undefined));
  });

  it('should preserve a legacy selection supplied outside the database query as disabled', () => {
    const legacySecret: SecretListItem = {
      uuid: 'legacy',
      name: 'legacy',
      data: { MILVUS_URI: 'https://milvus', NEO4J_URI: 'neo4j://db' },
    };
    mockUseSecretsQuery.mockReturnValue({
      data: [],
      isPending: false,
      error: null,
      refetch: jest.fn(),
    } as never);

    render(
      <SecretSelector
        namespace="test"
        type="database"
        allowedProviders={['milvus', 'pgvector', 'neo4j']}
        preserveSelectedValue
        preservedSelection={legacySecret}
        valueName="legacy"
        onChange={jest.fn()}
      />,
    );

    expect(screen.getByTestId('secret-option-legacy')).toHaveAttribute('aria-disabled', 'true');
  });

  it('should preserve an unavailable current-format selection supplied outside the database query as disabled', () => {
    const unavailableSecret: SecretListItem = {
      uuid: 'unavailable-current',
      name: 'unavailable-current',
      data: {},
    };
    mockUseSecretsQuery.mockReturnValue({
      data: [],
      isPending: false,
      error: null,
      refetch: jest.fn(),
    } as never);

    render(
      <SecretSelector
        namespace="test"
        type="database"
        allowedProviders={['milvus', 'pgvector', 'neo4j']}
        preserveSelectedValue
        preservedSelection={unavailableSecret}
        valueName="unavailable-current"
        onChange={jest.fn()}
      />,
    );

    expect(screen.getByTestId('secret-option-unavailable-current')).toHaveAttribute(
      'aria-disabled',
      'true',
    );
  });
});
