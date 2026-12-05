import React from 'react';
import { Link } from 'react-router';
import { Button, ModalBody, ModalFooter, ModalHeader } from '@patternfly/react-core';
import McpDeployProgress from '~/odh/components/McpDeployProgress';
import useMcpDeploymentProgress from '~/odh/hooks/useMcpDeploymentProgress';
import type { McpDeployment } from '~/odh/types/mcpDeploymentTypes';
import {
  getMcpDeployProgressPhase,
  getMcpDeploySteps,
  McpDeployProgressPhase,
} from '~/odh/utils/mcpDeployProgress';

const TITLES: Record<McpDeployProgressPhase, string> = {
  [McpDeployProgressPhase.CREATING]: 'Deploying MCP server',
  [McpDeployProgressPhase.STARTING]: 'Deploying MCP server',
  [McpDeployProgressPhase.COMPLETE]: 'Deployment complete',
  [McpDeployProgressPhase.TIMED_OUT]: 'Deployment created',
  [McpDeployProgressPhase.REJECTED]: 'Deployment created',
};

type McpDeployModalProgressProps = {
  /** The deployment once it exists; unset while the create request is out. */
  created?: McpDeployment;
  hasGateway: boolean;
  /** Shown once the server is running. */
  description: string;
  version?: string;
  deploymentsUrl: string;
  onClose: () => void;
};

/** The deploy modal's header, body and footer from the click on Deploy until the server runs. */
const McpDeployModalProgress: React.FC<McpDeployModalProgressProps> = ({
  created,
  hasGateway,
  description,
  version,
  deploymentsUrl,
  onClose,
}) => {
  const { deployment, details, timedOut, checkedAt } = useMcpDeploymentProgress(
    created,
    hasGateway,
  );
  const phase = getMcpDeployProgressPhase({ created, deployment, hasGateway, timedOut });
  const steps = React.useMemo(
    () => getMcpDeploySteps({ deployment, hasGateway, created, details, now: checkedAt }),
    [deployment, hasGateway, created, details, checkedAt],
  );
  // Kept the same across the progress checks, so the link is not replaced while it has focus.
  const DeploymentsLink = React.useCallback(
    (props: Omit<React.ComponentProps<typeof Link>, 'to'>) => (
      <Link {...props} to={deploymentsUrl} />
    ),
    [deploymentsUrl],
  );

  return (
    <>
      <ModalHeader title={TITLES[phase]} data-testid="mcp-deploy-modal-title" />
      <ModalBody>
        <McpDeployProgress
          phase={phase}
          steps={steps}
          description={description}
          version={version}
        />
      </ModalBody>
      <ModalFooter>
        {phase === McpDeployProgressPhase.CREATING ? (
          <Button variant="primary" isDisabled data-testid="mcp-deploy-working-button">
            Working...
          </Button>
        ) : (
          <>
            <Button
              variant="primary"
              component={DeploymentsLink}
              onClick={onClose}
              data-testid="mcp-deploy-view-deployments-button"
            >
              View deployments
            </Button>
            <Button variant="link" onClick={onClose} data-testid="mcp-deploy-close-button">
              Close
            </Button>
          </>
        )}
      </ModalFooter>
    </>
  );
};

export default McpDeployModalProgress;
