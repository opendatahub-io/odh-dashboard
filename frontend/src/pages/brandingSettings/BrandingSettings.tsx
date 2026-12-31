import * as React from 'react';
import { EmptyState, EmptyStateBody } from '@patternfly/react-core';
import { InfoCircleIcon } from '@patternfly/react-icons';
import { ApplicationsPage } from '@odh-dashboard/ui-core';
import useFetch, { FetchStateCallbackPromise } from '@odh-dashboard/ui-core/hooks/useFetch';
import { accessAllowedRouteHoC } from '#~/concepts/userSSAR/accessAllowedRouteHoC';
import { BrandingApiError, getBrandingSettings } from '#~/services/brandingSettingsService';
import BrandingSettingsForm from './BrandingSettingsForm';
import {
  BRANDING_ACCESS_REVIEW,
  BRANDING_LOAD_ERROR_TITLE,
  BRANDING_PAGE_DESCRIPTION,
  BRANDING_PAGE_TITLE,
} from './const';
import type { BrandingSettings as StoredBrandingSettings } from './types';
import { toBrandingRefusal } from './utils';

const BrandingSettings: React.FC = () => {
  const {
    data: settings,
    loaded,
    error,
  } = useFetch<StoredBrandingSettings | null>(
    React.useCallback<FetchStateCallbackPromise<StoredBrandingSettings | null>>(
      ({ signal }) => getBrandingSettings(signal),
      [],
    ),
    null,
  );

  if (settings) {
    return <BrandingSettingsForm loadedSettings={settings} />;
  }

  const isNotAvailable = error instanceof BrandingApiError && error.status === 404;

  return (
    <ApplicationsPage
      title={BRANDING_PAGE_TITLE}
      description={BRANDING_PAGE_DESCRIPTION}
      loaded={loaded || isNotAvailable}
      empty={isNotAvailable}
      loadError={error && !isNotAvailable ? new Error(toBrandingRefusal(error).message) : undefined}
      errorMessage={BRANDING_LOAD_ERROR_TITLE}
      emptyStatePage={
        <EmptyState
          headingLevel="h2"
          icon={InfoCircleIcon}
          titleText="Branding cannot be changed here"
          data-testid="branding-not-available"
        >
          <EmptyStateBody>
            The branding of this platform cannot be changed from this dashboard.
          </EmptyStateBody>
        </EmptyState>
      }
    />
  );
};

export default accessAllowedRouteHoC(BRANDING_ACCESS_REVIEW)(BrandingSettings);
