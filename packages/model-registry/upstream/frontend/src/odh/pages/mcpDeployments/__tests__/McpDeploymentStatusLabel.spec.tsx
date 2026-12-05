import '@testing-library/jest-dom';
import * as React from 'react';
import { render, screen, within } from '@testing-library/react';
import { McpVerifiedReason } from '~/odh/types/mcpDeploymentTypes';
import McpDeploymentStatusLabel from '~/odh/pages/mcpDeployments/McpDeploymentStatusLabel';
import {
  mockMcpAcceptedCondition,
  mockMcpAvailableCondition,
  mockMcpVerifiedCondition,
} from '~/__mocks__/mockMcpDeployment';
import {
  createFailedConditions,
  createInitializingConditions,
  createReadyConditions,
} from './mcpDeploymentTestUtils';

const label = () => screen.getByTestId('mcp-deployment-status-label');

describe('McpDeploymentStatusLabel', () => {
  it('should render a success label with an icon for a running server', () => {
    render(<McpDeploymentStatusLabel conditions={createReadyConditions()} />);
    expect(label()).toHaveTextContent('Available');
    expect(label()).toHaveClass('pf-m-success');
    expect(within(label()).getByRole('img', { hidden: true })).toBeInTheDocument();
  });

  it('should render a plain label with no status colour and no icon when the handshake was skipped', () => {
    render(
      <McpDeploymentStatusLabel
        conditions={[
          mockMcpAcceptedCondition(),
          mockMcpAvailableCondition(),
          mockMcpVerifiedCondition({ reason: McpVerifiedReason.AUTH_SKIPPED }),
        ]}
      />,
    );
    expect(label()).toHaveTextContent('Available, not verified');
    expect(label().className).not.toMatch(/pf-m-(success|danger|warning|info)/);
    expect(within(label()).queryByRole('img', { hidden: true })).not.toBeInTheDocument();
  });

  it('should render an info label with an icon for a starting server', () => {
    render(<McpDeploymentStatusLabel conditions={createInitializingConditions()} />);
    expect(label()).toHaveTextContent('Initializing');
    expect(label()).toHaveClass('pf-m-info');
    expect(within(label()).getByRole('img', { hidden: true })).toBeInTheDocument();
  });

  it('should render a danger label for a crash looping server', () => {
    render(<McpDeploymentStatusLabel conditions={createFailedConditions()} />);
    expect(label()).toHaveTextContent('Unavailable');
    expect(label()).toHaveClass('pf-m-danger');
  });
});
