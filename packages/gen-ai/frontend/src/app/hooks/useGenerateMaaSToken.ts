import { useTrackEvent } from '@odh-dashboard/analytics/react';
import * as React from 'react';
import { NotReadyError } from 'mod-arch-core';
import { errorCategory } from '@odh-dashboard/internal/concepts/analyticsTracking/errorTrackingUtils';
import { TrackingOutcome } from '@odh-dashboard/analytics/types';
import { useMaaSTenant } from '~/app/context/MaaSTenantContext';
import { MaaSTokenRequest, MaaSTokenResponse } from '~/app/types';
import { useGenAiAPI } from './useGenAiAPI';

type UseGenerateMaaSTokenReturn = {
  isGenerating: boolean;
  tokenData: MaaSTokenResponse | null;
  error: string | null;
  generateToken: (expiration?: string, subscription?: string) => Promise<void>;
  resetToken: () => void;
};

const useGenerateMaaSToken = (): UseGenerateMaaSTokenReturn => {
  const trackEvent = useTrackEvent();
  const [isGenerating, setIsGenerating] = React.useState(false);
  const [tokenData, setTokenData] = React.useState<MaaSTokenResponse | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const { api, apiAvailable } = useGenAiAPI();
  const { requestOptions: tenantOptions } = useMaaSTenant();

  const generateToken = React.useCallback(
    async (expiration?: string, subscription?: string) => {
      setIsGenerating(true);
      setError(null);
      setTokenData(null);
      if (!apiAvailable) {
        setIsGenerating(false);
        throw new NotReadyError('API not yet available');
      }

      try {
        const request: MaaSTokenRequest = {};
        if (expiration) {
          request.expiresIn = expiration;
        }
        if (subscription) {
          request.subscription = subscription;
        }
        const response = await api.generateMaaSToken(request, tenantOptions);
        setTokenData(response);
        try {
          trackEvent('Available Endpoints MaaS Token Generated', {
            outcome: TrackingOutcome.submit,
            success: true,
            assetType: 'maas_model',
            copyTarget: 'service_token',
          });
        } catch {
          // Swallow tracking errors to prevent them from affecting hook state
        }
      } catch (err) {
        const errorMessage = err instanceof Error ? err.message : 'Failed to generate MaaS token';
        setError(errorMessage);
        try {
          trackEvent('Available Endpoints MaaS Token Generated', {
            outcome: TrackingOutcome.submit,
            success: false,
            error: errorCategory(err),
            assetType: 'maas_model',
            copyTarget: 'service_token',
          });
        } catch {
          // Swallow tracking errors to prevent them from affecting hook state
        }
      } finally {
        setIsGenerating(false);
      }
    },
    [api, apiAvailable, tenantOptions, trackEvent],
  );

  const resetToken = React.useCallback(() => {
    setTokenData(null);
    setError(null);
    setIsGenerating(false);
  }, []);

  return {
    isGenerating,
    tokenData,
    error,
    generateToken,
    resetToken,
  };
};

export default useGenerateMaaSToken;
