import React from 'react';
import { Alert, AlertActionLink, PageSection } from '@patternfly/react-core';
import { useMatch } from 'react-router-dom';
import { useBootstrapState, useDiscoveryRetry } from '../context/AppBootstrapProvider';
import { SERVING_PLATFORMS } from '../context/fetchServingCapabilities';
import { ServingDiscoveryUpdateContext } from '../context/RhaiiAreaProvider';
import { DEPLOYMENTS_ROUTE_PATTERN, DEPLOYMENT_WIZARD_ROUTE_PATTERN } from '../routes';

const servingPlatformNames = { llmdServing: 'LLM-d', kServe: 'KServe' };
const pendingTitle = 'New serving platforms are available';
const pendingMessage = 'New serving platforms will be enabled when you leave this view.';

const ModelsServingDiscoveryBanner: React.FC = () => {
  const { capabilities, unverifiedPlatforms } = useBootstrapState();
  const { retryDiscovery, retryingDiscovery } = useDiscoveryRetry();
  const { initialDiscoveryPending, wizardAvailability, pending, applyNow } = React.useContext(
    ServingDiscoveryUpdateContext,
  );
  const deployments = useMatch(DEPLOYMENTS_ROUTE_PATTERN);
  const wizard = useMatch(DEPLOYMENT_WIZARD_ROUTE_PATTERN);
  const showPartialListMessage = deployments && !wizard && wizardAvailability === 'available';
  const hasUnverifiedPlatforms = unverifiedPlatforms.length > 0;
  const absentPlatforms = SERVING_PLATFORMS.filter(
    (platform) => !capabilities[platform] && !unverifiedPlatforms.includes(platform),
  );
  const hasAbsentPlatforms = absentPlatforms.length > 0;
  const canRecheck = hasUnverifiedPlatforms || hasAbsentPlatforms;
  const recheckLabel = hasUnverifiedPlatforms ? 'Retry' : 'Recheck serving platforms';
  const recheckingLabel = hasUnverifiedPlatforms ? 'Retrying…' : 'Rechecking…';
  const retryButton = React.useRef<HTMLButtonElement | null>(null);
  const applyButton = React.useRef<HTMLButtonElement | null>(null);
  const status = React.useRef<HTMLDivElement | null>(null);
  const restoreFocus = React.useRef(false);
  const previousDiscovery = React.useRef({ hasUnverifiedPlatforms, pending, retryingDiscovery });
  const [completionMessage, setCompletionMessage] = React.useState('');

  // Check focus before React removes either action from the DOM.
  const setRetryButton = React.useCallback((button: HTMLButtonElement | null) => {
    const previousButton = retryButton.current;
    if (!button && previousButton) {
      restoreFocus.current ||= previousButton.ownerDocument.activeElement === previousButton;
    }
    retryButton.current = button;
  }, []);

  const setApplyButton = React.useCallback((button: HTMLButtonElement | null) => {
    const previousButton = applyButton.current;
    if (!button && previousButton) {
      restoreFocus.current ||= previousButton.ownerDocument.activeElement === previousButton;
    }
    applyButton.current = button;
  }, []);

  React.useLayoutEffect(() => {
    if (restoreFocus.current) {
      restoreFocus.current = false;
      const focusTarget =
        applyButton.current ?? retryButton.current ?? status.current?.closest('main');
      focusTarget?.focus();
    }
  }, [applyNow, canRecheck, initialDiscoveryPending]);

  React.useEffect(() => {
    const previous = previousDiscovery.current;
    previousDiscovery.current = { hasUnverifiedPlatforms, pending, retryingDiscovery };

    if (previous.retryingDiscovery && !retryingDiscovery && hasUnverifiedPlatforms) {
      setCompletionMessage(
        'Retry finished. Model serving availability could still not be verified.',
      );
    } else if (!pending && previous.pending) {
      setCompletionMessage('Serving platform update applied.');
    } else if (!pending && !hasUnverifiedPlatforms && previous.hasUnverifiedPlatforms) {
      setCompletionMessage('Model serving availability verified.');
    } else if (previous.retryingDiscovery && !retryingDiscovery && !pending) {
      setCompletionMessage('Serving platform check finished.');
    } else if (pending || retryingDiscovery) {
      setCompletionMessage('');
    }
  }, [hasUnverifiedPlatforms, pending, retryingDiscovery]);

  const announcement = [completionMessage, pending && `${pendingTitle}. ${pendingMessage}`]
    .filter(Boolean)
    .join(' ');
  const notice = hasUnverifiedPlatforms
    ? {
        title: 'Model serving availability could not be verified',
        testId: 'capabilities-degraded-notice',
      }
    : pending
    ? { title: pendingTitle, testId: 'capabilities-pending-notice' }
    : { title: 'Serving platforms unavailable', testId: 'capabilities-absent-notice' };

  return (
    <>
      <div ref={status} role="status" aria-atomic="true" className="pf-v6-u-screen-reader">
        {announcement}
      </div>
      {initialDiscoveryPending && (
        <PageSection>
          <Alert variant="info" isInline title="Checking model serving availability">
            {showPartialListMessage && (
              <p>More deployments may appear as additional serving platforms are verified.</p>
            )}
          </Alert>
        </PageSection>
      )}
      {!initialDiscoveryPending && (canRecheck || pending) && (
        <PageSection>
          <Alert
            variant={hasUnverifiedPlatforms ? 'warning' : 'info'}
            isInline
            title={notice.title}
            data-testid={notice.testId}
            actionLinks={
              <>
                {canRecheck && (
                  <AlertActionLink
                    innerRef={setRetryButton}
                    onClick={retryDiscovery}
                    isAriaDisabled={retryingDiscovery}
                  >
                    {retryingDiscovery ? recheckingLabel : recheckLabel}
                  </AlertActionLink>
                )}
                {applyNow && (
                  <AlertActionLink innerRef={setApplyButton} onClick={applyNow}>
                    Apply now
                  </AlertActionLink>
                )}
              </>
            }
          >
            {hasUnverifiedPlatforms && (
              <p>
                Serving API discovery failed for{' '}
                {unverifiedPlatforms.map((platform) => servingPlatformNames[platform]).join(', ')}.
                Click Retry to check again.
              </p>
            )}
            {hasAbsentPlatforms && (
              <p>
                This cluster does not serve the required APIs for{' '}
                {absentPlatforms.map((platform) => servingPlatformNames[platform]).join(', ')}.
              </p>
            )}
            {pending && (
              <p>
                {pendingMessage}
                {applyNow && ' Applying them now resets the Deployments table filters.'}
              </p>
            )}
          </Alert>
        </PageSection>
      )}
    </>
  );
};

export default ModelsServingDiscoveryBanner;
