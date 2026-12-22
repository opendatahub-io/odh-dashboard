import * as React from 'react';
import {
  Button,
  EmptyState,
  EmptyStateBody,
  EmptyStateFooter,
  EmptyStateActions,
} from '@patternfly/react-core';
import { Link } from 'react-router-dom';
import { CubesIcon, PlusCircleIcon } from '@patternfly/react-icons';
import {
  getAuthPolicyCreateUrl,
  getSubscriptionCreateUrl,
} from '~/app/utilities/maasGovernanceNavigation';

type EmptyStatePageProps = {
  title?: string;
  cubeIcon?: boolean;
  bodyText?: string;
  returnTo?: string;
  showSubsButton?: boolean;
  showPoliciesButton?: boolean;
  footerContent?: React.ReactNode;
  testId?: string;
};

const EmptyStatePage: React.FC<EmptyStatePageProps> = ({
  title,
  cubeIcon = false,
  bodyText,
  returnTo,
  showSubsButton = false,
  showPoliciesButton = false,
  footerContent,
  testId,
}) => {
  const navState = returnTo ? { returnTo } : undefined;

  return (
    <>
      <EmptyState
        titleText={title}
        headingLevel="h3"
        variant="lg"
        data-testid={testId}
        icon={cubeIcon ? CubesIcon : PlusCircleIcon}
      >
        <EmptyStateBody>{bodyText}</EmptyStateBody>
        <EmptyStateFooter>
          <EmptyStateActions>
            {showSubsButton && (
              <Button
                variant="primary"
                component={(props) => (
                  <Link {...props} to={getSubscriptionCreateUrl()} state={navState} />
                )}
                data-testid="create-subscription-button"
              >
                Create subscription
              </Button>
            )}
            {showPoliciesButton && (
              <Button
                variant="primary"
                component={(props) => (
                  <Link {...props} to={getAuthPolicyCreateUrl()} state={navState} />
                )}
                data-testid="create-auth-policy-button"
              >
                Create authorization policy
              </Button>
            )}
          </EmptyStateActions>
          {footerContent}
        </EmptyStateFooter>
      </EmptyState>
    </>
  );
};

export default EmptyStatePage;
