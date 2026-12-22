import * as React from 'react';
import { Button, Content } from '@patternfly/react-core';
import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import { DeploymentMode, useModularArchContext } from 'mod-arch-core';
import { Link, useSearchParams } from 'react-router-dom';
import { isMaaSPortalHost } from '~/app/utilities/maasGovernanceNavigation';

const OverviewModelDeploymentsLink: React.FC = () => {
  const { config } = useModularArchContext();
  const { status: modelServingAvailable } = useIsAreaAvailable(SupportedArea.MODEL_SERVING);
  const [searchParams] = useSearchParams();

  if (
    config.deploymentMode !== DeploymentMode.Federated ||
    !modelServingAvailable ||
    isMaaSPortalHost() ||
    searchParams.get('view') === 'groups'
  ) {
    return null;
  }

  return (
    <Content component="p" className="pf-v6-u-mt-md">
      <Button
        variant="link"
        isInline
        component={(props) => <Link {...props} to="/ai-hub/models/deployments/internal" />}
        data-testid="view-model-deployments-link"
        aria-label="Don't see the model you're looking for? View model deployments"
      >
        Don&apos;t see the model you&apos;re looking for?
      </Button>
    </Content>
  );
};

export default OverviewModelDeploymentsLink;
