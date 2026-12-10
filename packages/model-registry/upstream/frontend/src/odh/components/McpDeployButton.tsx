import React from 'react';
import { Button, ButtonVariant, Tooltip } from '@patternfly/react-core';

/** What the Deploy button shows: whether it is enabled and, if not, why. */
export type DeployButtonState = {
  enabled: boolean;
  loading: boolean;
  tooltip?: string;
};

/** The states both deploy actions show before deploying is known to be available. */
export const getDeployUnavailableState = (
  loaded: boolean,
  available: boolean,
): DeployButtonState | undefined => {
  if (!loaded) {
    return { enabled: false, loading: true, tooltip: 'Checking deploy availability...' };
  }
  if (!available) {
    return {
      enabled: false,
      loading: false,
      tooltip: 'The MCP lifecycle operator is not available on this cluster.',
    };
  }
  return undefined;
};

type McpDeployButtonProps = {
  state: DeployButtonState;
  onDeploy: () => void;
  testId: string;
  id?: string;
  ariaLabel?: string;
  children: React.ReactNode;
};

/** The Deploy button of the MCP catalog and MCP registry detail pages. */
const McpDeployButton: React.FC<McpDeployButtonProps> = ({
  state,
  onDeploy,
  testId,
  id,
  ariaLabel,
  children,
}) => {
  const button = (
    <Button
      id={id}
      aria-label={ariaLabel}
      variant={ButtonVariant.primary}
      onClick={() => {
        if (state.enabled) {
          onDeploy();
        }
      }}
      isAriaDisabled={!state.enabled}
      isLoading={state.loading}
      data-testid={testId}
    >
      {children}
    </Button>
  );

  return state.tooltip ? <Tooltip content={state.tooltip}>{button}</Tooltip> : button;
};

export default McpDeployButton;
