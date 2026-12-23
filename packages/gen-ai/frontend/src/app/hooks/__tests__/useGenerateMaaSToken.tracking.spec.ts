import { renderHook, waitFor } from '@testing-library/react';
import { TrackingOutcome } from '@odh-dashboard/analytics/types';
import { T2_TENANT_OPTIONS, T2TenantProvider } from '~/__tests__/unit/testUtils/T2TenantProvider';
import { createTrackingWrapper } from '~/__tests__/unit/testUtils/TrackingProvider';
import useGenerateMaaSToken from '~/app/hooks/useGenerateMaaSToken';
import { useGenAiAPI } from '~/app/hooks/useGenAiAPI';

const trackEvent = jest.fn();

// Mock useGenAiAPI
const mockGenerateMaaSToken = jest.fn();

jest.mock('~/app/hooks/useGenAiAPI', () => ({
  useGenAiAPI: jest.fn(() => ({
    api: {
      generateMaaSToken: mockGenerateMaaSToken,
    },
    apiAvailable: true,
  })),
}));

const mockUseGenAiAPI = jest.mocked(useGenAiAPI);

describe('useGenerateMaaSToken - Event Tracking', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('Successful Token Generation', () => {
    it('should fire tracking event when token is generated successfully', async () => {
      const mockResponse = {
        key: 'generated-token-123',
        expiresAt: '2024-12-31',
      };

      mockGenerateMaaSToken.mockResolvedValue(mockResponse);

      const { result } = renderHook(() => useGenerateMaaSToken(), {
        wrapper: createTrackingWrapper(trackEvent),
      });

      await result.current.generateToken();

      await waitFor(() => {
        expect(trackEvent).toHaveBeenCalledWith('Available Endpoints MaaS Token Generated', {
          outcome: TrackingOutcome.submit,
          success: true,
          assetType: 'maas_model',
          copyTarget: 'service_token',
        });
      });
    });

    it('should track token generation with custom expiration', async () => {
      const mockResponse = {
        key: 'generated-token-456',
        expiresAt: '2025-06-30',
      };

      mockGenerateMaaSToken.mockResolvedValue(mockResponse);

      const { result } = renderHook(() => useGenerateMaaSToken(), {
        wrapper: createTrackingWrapper(trackEvent),
      });

      await result.current.generateToken('2025-06-30');

      await waitFor(() => {
        expect(trackEvent).toHaveBeenCalledWith('Available Endpoints MaaS Token Generated', {
          outcome: TrackingOutcome.submit,
          success: true,
          assetType: 'maas_model',
          copyTarget: 'service_token',
        });
      });
    });

    it('should pass subscription to API when provided', async () => {
      mockGenerateMaaSToken.mockResolvedValue({ key: 'token-123' });
      const { result } = renderHook(() => useGenerateMaaSToken(), {
        wrapper: createTrackingWrapper(trackEvent),
      });

      await result.current.generateToken(undefined, 'premium-sub');

      await waitFor(() => {
        expect(mockGenerateMaaSToken).toHaveBeenCalledWith({ subscription: 'premium-sub' }, {});
      });
    });

    it('should pass both expiration and subscription to API when provided', async () => {
      mockGenerateMaaSToken.mockResolvedValue({ key: 'token-456' });
      const { result } = renderHook(() => useGenerateMaaSToken(), {
        wrapper: createTrackingWrapper(trackEvent),
      });

      await result.current.generateToken('2025-06-30', 'basic-sub');

      await waitFor(() => {
        expect(mockGenerateMaaSToken).toHaveBeenCalledWith(
          { expiresIn: '2025-06-30', subscription: 'basic-sub' },
          {},
        );
      });
    });

    it('should not include subscription in API call when not provided', async () => {
      mockGenerateMaaSToken.mockResolvedValue({ key: 'token-789' });
      const { result } = renderHook(() => useGenerateMaaSToken(), {
        wrapper: createTrackingWrapper(trackEvent),
      });

      await result.current.generateToken();

      await waitFor(() => {
        expect(mockGenerateMaaSToken).toHaveBeenCalledWith({}, {});
      });
    });

    it('should send the MaaS tenant header', async () => {
      mockGenerateMaaSToken.mockResolvedValue({ key: 'token-789' });
      const { result } = renderHook(() => useGenerateMaaSToken(), {
        wrapper: createTrackingWrapper(trackEvent, T2TenantProvider),
      });

      await result.current.generateToken();

      await waitFor(() => {
        expect(mockGenerateMaaSToken).toHaveBeenCalledWith({}, T2_TENANT_OPTIONS);
      });
    });

    it('should call tracking exactly once per generation', async () => {
      const mockResponse = {
        key: 'token-abc',
        expiresAt: '2024-12-31',
      };

      mockGenerateMaaSToken.mockResolvedValue(mockResponse);

      const { result } = renderHook(() => useGenerateMaaSToken(), {
        wrapper: createTrackingWrapper(trackEvent),
      });

      await result.current.generateToken();

      await waitFor(() => {
        expect(trackEvent).toHaveBeenCalledTimes(1);
      });
    });
  });

  describe('Failed Token Generation', () => {
    it('should fire tracking event with a controlled error category when token generation fails', async () => {
      const errorMessage = 'Failed to generate token: Unauthorized';
      mockGenerateMaaSToken.mockRejectedValue(new Error(errorMessage));

      const { result } = renderHook(() => useGenerateMaaSToken(), {
        wrapper: createTrackingWrapper(trackEvent),
      });

      await result.current.generateToken();

      await waitFor(() => {
        expect(trackEvent).toHaveBeenCalledWith('Available Endpoints MaaS Token Generated', {
          outcome: TrackingOutcome.submit,
          success: false,
          error: 'unknown_error',
          assetType: 'maas_model',
          copyTarget: 'service_token',
        });
      });
    });

    it('should track the controlled error category for non-Error objects', async () => {
      mockGenerateMaaSToken.mockRejectedValue('String error');

      const { result } = renderHook(() => useGenerateMaaSToken(), {
        wrapper: createTrackingWrapper(trackEvent),
      });

      await result.current.generateToken();

      await waitFor(() => {
        expect(trackEvent).toHaveBeenCalledWith('Available Endpoints MaaS Token Generated', {
          outcome: TrackingOutcome.submit,
          success: false,
          error: 'unknown_error',
          assetType: 'maas_model',
          copyTarget: 'service_token',
        });
      });
    });

    it('should track network errors with the controlled error category', async () => {
      const networkError = new Error('Network request failed');
      mockGenerateMaaSToken.mockRejectedValue(networkError);

      const { result } = renderHook(() => useGenerateMaaSToken(), {
        wrapper: createTrackingWrapper(trackEvent),
      });

      await result.current.generateToken();

      await waitFor(() => {
        expect(trackEvent).toHaveBeenCalledWith('Available Endpoints MaaS Token Generated', {
          outcome: TrackingOutcome.submit,
          success: false,
          error: 'unknown_error',
          assetType: 'maas_model',
          copyTarget: 'service_token',
        });
      });
    });

    it('should track authorization errors with the controlled error category', async () => {
      const authError = new Error('Unauthorized: Invalid credentials');
      mockGenerateMaaSToken.mockRejectedValue(authError);

      const { result } = renderHook(() => useGenerateMaaSToken(), {
        wrapper: createTrackingWrapper(trackEvent),
      });

      await result.current.generateToken();

      await waitFor(() => {
        expect(trackEvent).toHaveBeenCalledWith('Available Endpoints MaaS Token Generated', {
          outcome: TrackingOutcome.submit,
          success: false,
          error: 'unknown_error',
          assetType: 'maas_model',
          copyTarget: 'service_token',
        });
      });
    });
  });

  describe('Multiple Generation Attempts', () => {
    it('should track each generation attempt independently', async () => {
      const mockResponse = {
        key: 'token-xyz',
        expiresAt: '2024-12-31',
      };

      mockGenerateMaaSToken.mockResolvedValue(mockResponse);

      const { result } = renderHook(() => useGenerateMaaSToken(), {
        wrapper: createTrackingWrapper(trackEvent),
      });

      // First generation
      await result.current.generateToken();

      await waitFor(() => {
        expect(trackEvent).toHaveBeenCalledTimes(1);
      });

      // Reset token
      result.current.resetToken();

      // Second generation
      await result.current.generateToken();

      await waitFor(() => {
        expect(trackEvent).toHaveBeenCalledTimes(2);
      });

      // Both calls should have same parameters
      expect(trackEvent).toHaveBeenCalledWith('Available Endpoints MaaS Token Generated', {
        outcome: TrackingOutcome.submit,
        success: true,
        assetType: 'maas_model',
        copyTarget: 'service_token',
      });
    });

    it('should track success after previous failure', async () => {
      const { result } = renderHook(() => useGenerateMaaSToken(), {
        wrapper: createTrackingWrapper(trackEvent),
      });

      // First attempt - failure
      mockGenerateMaaSToken.mockRejectedValueOnce(new Error('Server error'));
      await result.current.generateToken();

      await waitFor(() => {
        expect(trackEvent).toHaveBeenCalledWith('Available Endpoints MaaS Token Generated', {
          outcome: TrackingOutcome.submit,
          success: false,
          error: 'unknown_error',
          assetType: 'maas_model',
          copyTarget: 'service_token',
        });
      });

      // Second attempt - success
      mockGenerateMaaSToken.mockResolvedValueOnce({
        key: 'success-token',
        expiresAt: '2024-12-31',
      });

      result.current.resetToken();
      await result.current.generateToken();

      await waitFor(() => {
        expect(trackEvent).toHaveBeenLastCalledWith('Available Endpoints MaaS Token Generated', {
          outcome: TrackingOutcome.submit,
          success: true,
          assetType: 'maas_model',
          copyTarget: 'service_token',
        });
      });

      expect(trackEvent).toHaveBeenCalledTimes(2);
    });
  });

  describe('No Tracking for Other Operations', () => {
    it('should not fire tracking when resetToken is called', () => {
      const { result } = renderHook(() => useGenerateMaaSToken(), {
        wrapper: createTrackingWrapper(trackEvent),
      });

      result.current.resetToken();

      expect(trackEvent).not.toHaveBeenCalled();
    });

    it('should not fire tracking on initial render', () => {
      renderHook(() => useGenerateMaaSToken(), { wrapper: createTrackingWrapper(trackEvent) });

      expect(trackEvent).not.toHaveBeenCalled();
    });
  });

  describe('API Unavailable', () => {
    it('should not fire tracking when API is not available', async () => {
      // Mock API as unavailable
      mockUseGenAiAPI.mockReturnValueOnce({
        api: {
          generateMaaSToken: mockGenerateMaaSToken,
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
        } as any,
        apiAvailable: false,
        refreshAllAPI: jest.fn(),
      });

      const { result } = renderHook(() => useGenerateMaaSToken(), {
        wrapper: createTrackingWrapper(trackEvent),
      });

      // Should throw NotReadyError
      await expect(result.current.generateToken()).rejects.toThrow('API not yet available');

      // Should not fire tracking event
      expect(trackEvent).not.toHaveBeenCalled();
    });
  });
});
