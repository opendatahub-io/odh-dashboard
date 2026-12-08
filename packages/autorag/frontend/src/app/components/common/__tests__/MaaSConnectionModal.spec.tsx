import '@testing-library/jest-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import React, { act } from 'react';
import { useCreateSecretMutation } from '@odh-dashboard/autox-core/ui/hooks';
import MaaSConnectionModal from '~/app/components/common/MaaSConnectionModal';

const TEST_NAMESPACE = 'my-namespace';

jest.mock('@odh-dashboard/autox-core/ui/hooks', () => ({
  useCreateSecretMutation: jest.fn(),
}));

const createSecretMock = jest.fn();
const useCreateSecretMutationMock = jest.mocked(useCreateSecretMutation);

describe('MaaSConnectionModal', () => {
  const onCloseMock = jest.fn();
  const onSubmitMock = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    createSecretMock.mockResolvedValue({});
    useCreateSecretMutationMock.mockReturnValue({ mutateAsync: createSecretMock } as never);
  });

  const renderModal = () =>
    render(
      <MaaSConnectionModal
        namespace={TEST_NAMESPACE}
        onClose={onCloseMock}
        onSubmit={onSubmitMock}
      />,
    );

  it('should render MaaS fields', () => {
    renderModal();

    expect(screen.getByRole('heading', { name: 'Add a MaaS connection' })).toBeInTheDocument();
    expect(
      screen.getByText(
        'Connect to a Model-as-a-Service endpoint. Models available through this connection will appear in the model list.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByTestId('maas-connection-name')).toBeInTheDocument();
    expect(screen.getByTestId('maas-connection-base-url')).toBeInTheDocument();
    expect(screen.getByTestId('maas-connection-api-key')).toBeInTheDocument();
    expect(screen.getByText('Connection name')).toBeInTheDocument();
    expect(screen.getByText('Endpoint URL')).toBeInTheDocument();
    expect(screen.getByText('API key')).toBeInTheDocument();
    expect(
      screen.getByText('Use a name you will recognize when selecting model access.'),
    ).toBeInTheDocument();
    expect(screen.getByText('API key used to access this endpoint.')).toBeInTheDocument();
  });

  it('should require the base URL and API key', async () => {
    renderModal();
    const addButton = screen.getByRole('button', { name: 'Add connection' });
    expect(addButton).toBeDisabled();

    await act(async () => {
      fireEvent.change(screen.getByTestId('maas-connection-name'), {
        target: { value: 'MaaS connection' },
      });
      fireEvent.change(screen.getByTestId('maas-connection-base-url'), {
        target: { value: 'https://maas.example.com' },
      });
    });
    expect(addButton).toBeDisabled();

    await act(async () => {
      fireEvent.change(screen.getByTestId('maas-connection-api-key'), {
        target: { value: 'test-key' },
      });
    });
    expect(addButton).toBeEnabled();
    expect(
      screen.getByText(
        'Enter the MaaS gateway origin without /maas-api. HTTP is supported only for local development.',
      ),
    ).toBeInTheDocument();
  });

  it.each(['https://maas.example.com/maas-api', 'https://maas.example.com/maas-api/'])(
    'should reject a MaaS management path in the endpoint URL: %s',
    async (baseUrl) => {
      renderModal();

      await act(async () => {
        fireEvent.change(screen.getByTestId('maas-connection-name'), {
          target: { value: 'MaaS connection' },
        });
        fireEvent.change(screen.getByTestId('maas-connection-base-url'), {
          target: { value: baseUrl },
        });
        fireEvent.change(screen.getByTestId('maas-connection-api-key'), {
          target: { value: 'test-key' },
        });
        fireEvent.blur(screen.getByTestId('maas-connection-base-url'));
      });

      expect(screen.getByRole('button', { name: 'Add connection' })).toBeDisabled();
      expect(
        screen.getByText(
          'Enter the MaaS gateway origin without /maas-api, or an HTTP origin for localhost.',
        ),
      ).toBeInTheDocument();
    },
  );

  it.each([
    'https://maas.example.com/?region=west',
    'https://maas.example.com/#details',
    'https://user:password@maas.example.com',
  ])('should reject a non-origin endpoint URL: %s', async (baseUrl) => {
    renderModal();

    await act(async () => {
      fireEvent.change(screen.getByTestId('maas-connection-name'), {
        target: { value: 'MaaS connection' },
      });
      fireEvent.change(screen.getByTestId('maas-connection-base-url'), {
        target: { value: baseUrl },
      });
      fireEvent.change(screen.getByTestId('maas-connection-api-key'), {
        target: { value: 'test-key' },
      });
      fireEvent.blur(screen.getByTestId('maas-connection-base-url'));
    });

    expect(screen.getByRole('button', { name: 'Add connection' })).toBeDisabled();
  });

  it('should create a MaaS Secret and submit its name', async () => {
    renderModal();

    await act(async () => {
      fireEvent.change(screen.getByTestId('maas-connection-name'), {
        target: { value: 'MaaS connection' },
      });
      fireEvent.change(screen.getByTestId('maas-connection-base-url'), {
        target: { value: 'https://maas.example.com/' },
      });
      fireEvent.change(screen.getByTestId('maas-connection-api-key'), {
        target: { value: 'test-key' },
      });
      screen.getByRole('button', { name: 'Add connection' }).click();
    });

    expect(createSecretMock).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({ name: 'maas-connection', namespace: TEST_NAMESPACE }),
        stringData: {
          MAAS_BASE_URL: 'https://maas.example.com',
          MAAS_API_KEY: 'test-key',
        },
      }),
    );
    expect(onSubmitMock).toHaveBeenCalledWith('maas-connection');
    expect(onCloseMock).toHaveBeenCalled();
  });

  it('should freeze connection fields while Secret creation is pending', async () => {
    let resolveCreate: () => void = () => undefined;
    createSecretMock.mockReturnValue(
      new Promise<void>((resolve) => {
        resolveCreate = resolve;
      }),
    );
    renderModal();

    await act(async () => {
      fireEvent.change(screen.getByTestId('maas-connection-name'), {
        target: { value: 'MaaS connection' },
      });
      fireEvent.change(screen.getByTestId('maas-connection-base-url'), {
        target: { value: 'https://maas.example.com' },
      });
      fireEvent.change(screen.getByTestId('maas-connection-api-key'), {
        target: { value: 'test-key' },
      });
      screen.getByRole('button', { name: 'Add connection' }).click();
    });

    await waitFor(() => {
      expect(screen.getByTestId('maas-connection-name')).toHaveAttribute('aria-readonly', 'true');
      expect(screen.getByTestId('maas-connection-base-url')).toBeDisabled();
      expect(screen.getByTestId('maas-connection-api-key')).toBeDisabled();
    });

    await act(async () => {
      resolveCreate();
    });
  });

  it('should explain how to retry selection after the Secret is created', async () => {
    onSubmitMock.mockRejectedValueOnce(new Error('connection list refresh failed'));
    renderModal();

    await act(async () => {
      fireEvent.change(screen.getByTestId('maas-connection-name'), {
        target: { value: 'MaaS connection' },
      });
      fireEvent.change(screen.getByTestId('maas-connection-base-url'), {
        target: { value: 'https://maas.example.com' },
      });
      fireEvent.change(screen.getByTestId('maas-connection-api-key'), {
        target: { value: 'test-key' },
      });
      screen.getByRole('button', { name: 'Add connection' }).click();
    });

    await waitFor(() => {
      expect(
        screen.getByText(
          'The connection was added, but AutoRAG could not select it. Retry selection.',
        ),
      ).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Retry selection' })).toBeEnabled();
    });
    expect(screen.getByTestId('maas-connection-base-url')).toBeDisabled();
    expect(screen.getByTestId('maas-connection-api-key')).toBeDisabled();
    expect(screen.getByTestId('maas-connection-name')).toHaveAttribute('aria-readonly', 'true');
    expect(createSecretMock).toHaveBeenCalledTimes(1);
    expect(onCloseMock).not.toHaveBeenCalled();

    onSubmitMock.mockResolvedValueOnce(undefined);
    fireEvent.click(screen.getByRole('button', { name: 'Retry selection' }));
    await waitFor(() => expect(onCloseMock).toHaveBeenCalledTimes(1));
    expect(onSubmitMock).toHaveBeenNthCalledWith(2, 'maas-connection');
    expect(createSecretMock).toHaveBeenCalledTimes(1);
  });

  it('should reject an invalid URL', async () => {
    renderModal();

    await act(async () => {
      fireEvent.change(screen.getByTestId('maas-connection-name'), {
        target: { value: 'MaaS connection' },
      });
      fireEvent.change(screen.getByTestId('maas-connection-base-url'), {
        target: { value: 'not-a-url' },
      });
      fireEvent.change(screen.getByTestId('maas-connection-api-key'), {
        target: { value: 'test-key' },
      });
    });

    expect(screen.getByRole('button', { name: 'Add connection' })).toBeDisabled();
  });

  it.each(['http://maas.example.com', 'http://maas.namespace.svc.cluster.local'])(
    'should reject non-local HTTP URL %s',
    async (url) => {
      renderModal();

      await act(async () => {
        fireEvent.change(screen.getByTestId('maas-connection-name'), {
          target: { value: 'MaaS connection' },
        });
        fireEvent.change(screen.getByTestId('maas-connection-base-url'), {
          target: { value: url },
        });
        fireEvent.change(screen.getByTestId('maas-connection-api-key'), {
          target: { value: 'test-key' },
        });
        fireEvent.blur(screen.getByTestId('maas-connection-base-url'));
      });

      expect(screen.getByRole('button', { name: 'Add connection' })).toBeDisabled();
      expect(
        screen.getByText(
          'Enter the MaaS gateway origin without /maas-api, or an HTTP origin for localhost.',
        ),
      ).toBeInTheDocument();
    },
  );

  it.each(['http://localhost:8080', 'http://127.0.0.1:8080', 'http://[::1]:8080'])(
    'should allow local HTTP URL %s',
    async (url) => {
      renderModal();

      await act(async () => {
        fireEvent.change(screen.getByTestId('maas-connection-name'), {
          target: { value: 'MaaS connection' },
        });
        fireEvent.change(screen.getByTestId('maas-connection-base-url'), {
          target: { value: url },
        });
        fireEvent.change(screen.getByTestId('maas-connection-api-key'), {
          target: { value: 'test-key' },
        });
      });

      expect(screen.getByRole('button', { name: 'Add connection' })).toBeEnabled();
    },
  );
});
