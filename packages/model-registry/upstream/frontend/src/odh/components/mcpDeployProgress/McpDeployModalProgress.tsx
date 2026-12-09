import React from 'react';
import { Link } from 'react-router';
import { Button, ModalBody, ModalFooter, ModalHeader } from '@patternfly/react-core';
import McpDeployProgress from '~/odh/components/mcpDeployProgress/McpDeployProgress';
import useMcpDeploymentProgress from '~/odh/components/mcpDeployProgress/useMcpDeploymentProgress';
import { getStatusInfo } from '~/odh/pages/mcpDeployments/utils';
import type { McpDeployment } from '~/odh/types/mcpDeploymentTypes';
import {
  getMcpDeployProgressPhase,
  getMcpDeploySteps,
} from '~/odh/components/mcpDeployProgress/utils';
import {
  MCP_DEPLOY_PROGRESS_BUTTON_LABELS,
  MCP_DEPLOY_PROGRESS_TITLES,
  McpDeployProgressPhase,
} from '~/odh/components/mcpDeployProgress/const';

type McpDeployModalProgressProps = {
  created?: McpDeployment;
  description: string;
  version?: string;
  deploymentsUrl: string;
  onClose: () => void;
};

const McpDeployModalProgress: React.FC<McpDeployModalProgressProps> = ({
  created,
  description,
  version,
  deploymentsUrl,
  onClose,
}) => {
  const { deployment, details, timedOut, readFailure } = useMcpDeploymentProgress(created);
  const phase = getMcpDeployProgressPhase({ created, deployment, timedOut, readFailure });
  const steps = React.useMemo(
    () => getMcpDeploySteps({ deployment, details }),
    [deployment, details],
  );
  const status = React.useMemo(() => getStatusInfo(deployment?.conditions ?? []), [deployment]);
  // Stable, so a poll doesn't remount the link and drop its focus.
  const DeploymentsLink = React.useCallback(
    (props: Omit<React.ComponentProps<typeof Link>, 'to'>) => (
      <Link {...props} to={deploymentsUrl} />
    ),
    [deploymentsUrl],
  );

  return (
    <>
      <ModalHeader title={MCP_DEPLOY_PROGRESS_TITLES[phase]} data-testid="mcp-deploy-modal-title" />
      <ModalBody>
        <McpDeployProgress
          phase={phase}
          steps={steps}
          status={status}
          description={description}
          version={version}
        />
      </ModalBody>
      <ModalFooter>
        {phase === McpDeployProgressPhase.CREATING ? (
          <Button
            variant="primary"
            isAriaDisabled
            isLoading
            data-testid="mcp-deploy-working-button"
          >
            {MCP_DEPLOY_PROGRESS_BUTTON_LABELS.WORKING}
          </Button>
        ) : (
          <>
            <Button
              variant="primary"
              component={DeploymentsLink}
              onClick={onClose}
              data-testid="mcp-deploy-view-deployments-button"
            >
              {MCP_DEPLOY_PROGRESS_BUTTON_LABELS.VIEW_DEPLOYMENTS}
            </Button>
            <Button variant="link" onClick={onClose} data-testid="mcp-deploy-close-button">
              {MCP_DEPLOY_PROGRESS_BUTTON_LABELS.CLOSE}
            </Button>
          </>
        )}
      </ModalFooter>
    </>
  );
};

export default McpDeployModalProgress;
