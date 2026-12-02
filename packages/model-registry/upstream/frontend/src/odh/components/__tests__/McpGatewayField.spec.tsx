import * as React from 'react';
import '@testing-library/jest-dom';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { mockMcpAvailableGateway, mockMcpGatewayListener } from '~/__mocks__/mockMcpDeployment';
import McpGatewayField from '~/odh/components/McpGatewayField';
import { McpDeployReadinessReason } from '~/odh/types/mcpDeploymentTypes';
import {
  getBlockedGatewayText,
  getGatewayOptionDescription,
  McpGatewayBlockedReason,
  McpGatewayState,
} from '~/odh/utils/mcpGatewaySelection';

const teamA = mockMcpGatewayListener({ name: 'team-a', hostname: '*.a.mcp.local' });
const teamB = mockMcpGatewayListener({ name: 'team-b', hostname: '*.b.mcp.local' });

const prod = mockMcpAvailableGateway({ extensionName: 'prod', gatewayName: 'mcp-gateway-prod' });
const dev = mockMcpAvailableGateway({ extensionName: 'dev', gatewayName: 'mcp-gateway-dev' });
const shared = mockMcpAvailableGateway({
  extensionName: 'shared',
  gatewayName: 'mcp-gateway-shared',
  listeners: [teamA, teamB],
});

const selectionOf = (extensionName: string, listener?: string) => ({
  extensionName,
  extensionNamespace: 'gateway-system',
  listener,
});

const renderField = (state: McpGatewayState, isProjectFixed = false): jest.Mock => {
  const onSelect = jest.fn();
  render(<McpGatewayField state={state} isProjectFixed={isProjectFixed} onSelect={onSelect} />);
  return onSelect;
};

const getGatewaySelect = () => screen.getByTestId('mcp-deploy-gateway-select');
const getListenerSelect = () => screen.getByTestId('mcp-deploy-listener-select');

describe('McpGatewayField', () => {
  describe('when there is nothing to show', () => {
    it.each<[string, McpGatewayState]>([
      ['the image needs no gateway', { type: 'not-applicable' }],
      [
        'it is not known yet whether the image needs a gateway',
        { type: 'checking', isGatewayExpected: false },
      ],
    ])('should render nothing when %s', (_name, state) => {
      renderField(state);
      expect(screen.queryByTestId('mcp-deploy-gateway-group')).not.toBeInTheDocument();
      expect(screen.queryByTestId('mcp-deploy-listener-group')).not.toBeInTheDocument();
    });
  });

  describe('while gateways are being checked', () => {
    it('should say so in place of a gateway and show no listener', () => {
      renderField({ type: 'checking', isGatewayExpected: true });

      expect(screen.getByTestId('mcp-deploy-gateway-checking')).toBeDisabled();
      expect(screen.getByTestId('mcp-deploy-gateway-checking')).toHaveTextContent(
        'Checking MCP gateways...',
      );
      expect(screen.queryByTestId('mcp-deploy-listener-group')).not.toBeInTheDocument();
    });
  });

  describe('when deploying is blocked', () => {
    const noGateway: McpGatewayBlockedReason = {
      type: 'unavailable',
      reason: McpDeployReadinessReason.NO_GATEWAY_AVAILABLE,
    };
    const forbidden: McpGatewayBlockedReason = {
      type: 'forbidden',
      missingPermission: { verb: 'create', resource: 'configmaps' },
    };
    const checkFailed: McpGatewayBlockedReason = { type: 'check-failed' };

    it.each([
      ['no gateway can be used', noGateway, 'mcp-deploy-gateway-unavailable'],
      ['the user may not deploy', forbidden, 'mcp-deploy-gateway-forbidden'],
      ['the check failed', checkFailed, 'mcp-deploy-gateway-check-failed'],
    ])(
      'should show the reason in a disabled select and as its description when %s',
      (_name, reason, testId) => {
        renderField({ type: 'blocked', reason });
        const text = getBlockedGatewayText(reason, false);
        const select = screen.getByTestId(testId);

        expect(select).toBeDisabled();
        expect(select).toHaveTextContent(text.value);
        expect(screen.getByTestId('mcp-deploy-gateway-helper-text')).toHaveTextContent(text.helper);
        expect(select).toHaveAccessibleDescription(expect.stringContaining(text.helper));
        expect(screen.queryByTestId('mcp-deploy-listener-group')).not.toBeInTheDocument();
      },
    );

    it('should link to the gateway setup documentation only when no gateway can be used', () => {
      const view = render(
        <McpGatewayField state={{ type: 'blocked', reason: noGateway }} onSelect={jest.fn()} />,
      );
      expect(screen.getByTestId('mcp-deploy-gateway-docs-link')).toHaveTextContent(
        'How to set up an MCP gateway',
      );

      view.rerender(
        <McpGatewayField state={{ type: 'blocked', reason: forbidden }} onSelect={jest.fn()} />,
      );
      expect(screen.queryByTestId('mcp-deploy-gateway-docs-link')).not.toBeInTheDocument();
    });

    it('should use the text for a fixed project when the project cannot be changed', () => {
      renderField({ type: 'blocked', reason: forbidden }, true);
      expect(screen.getByTestId('mcp-deploy-gateway-helper-text')).toHaveTextContent(
        getBlockedGatewayText(forbidden, true).helper,
      );
    });
  });

  describe('with one gateway', () => {
    it('should show the gateway and its only listener as selected and not open to change', () => {
      const onSelect = renderField({
        type: 'selectable',
        gateways: [prod],
        selection: selectionOf('prod', 'mcps'),
      });

      expect(getGatewaySelect()).toBeDisabled();
      expect(getGatewaySelect()).toHaveTextContent('mcp-gateway-prod');
      expect(screen.getByTestId('mcp-deploy-gateway-selected-icon')).toBeInTheDocument();
      expect(getListenerSelect()).toBeDisabled();
      expect(getListenerSelect()).toHaveTextContent('mcps');
      expect(onSelect).not.toHaveBeenCalled();
    });

    it('should ask for a listener when the gateway has several', async () => {
      const onSelect = renderField({
        type: 'selectable',
        gateways: [shared],
        selection: selectionOf('shared'),
      });
      expect(getListenerSelect()).toBeEnabled();
      expect(getListenerSelect()).toHaveTextContent('Select a listener');

      await userEvent.click(getListenerSelect());
      await userEvent.click(
        within(await screen.findByTestId('mcp-deploy-listener-option-team-b')).getByRole('option'),
      );

      expect(onSelect).toHaveBeenCalledTimes(1);
      expect(onSelect).toHaveBeenCalledWith(selectionOf('shared', 'team-b'));
    });

    it('should not report the gateway already selected as a new choice', () => {
      // The select reports its only option when it mounts. Taking that as a choice would
      // reset the listener.
      const onSelect = renderField({
        type: 'selectable',
        gateways: [shared],
        selection: selectionOf('shared', 'team-b'),
      });

      expect(getListenerSelect()).toHaveTextContent('team-b');
      expect(onSelect).not.toHaveBeenCalled();
    });
  });

  describe('with several gateways', () => {
    it('should ask for a gateway before a listener', () => {
      renderField({ type: 'selectable', gateways: [prod, dev] });

      expect(getGatewaySelect()).toBeEnabled();
      expect(getGatewaySelect()).toHaveTextContent('Select a gateway');
      expect(screen.queryByTestId('mcp-deploy-gateway-selected-icon')).not.toBeInTheDocument();
      expect(getListenerSelect()).toBeDisabled();
      expect(getListenerSelect()).toHaveTextContent('Select a gateway first');
    });

    it('should describe each gateway and report the one the user picks, without a listener', async () => {
      const onSelect = renderField({ type: 'selectable', gateways: [prod, shared] });

      await userEvent.click(getGatewaySelect());
      const option = await screen.findByTestId('mcp-deploy-gateway-option-gateway-system-shared');
      expect(option).toHaveTextContent('mcp-gateway-shared');
      expect(option).toHaveTextContent(getGatewayOptionDescription(shared));
      await userEvent.click(within(option).getByRole('option'));

      expect(onSelect).toHaveBeenCalledTimes(1);
      expect(onSelect).toHaveBeenCalledWith({
        extensionName: 'shared',
        extensionNamespace: 'gateway-system',
      });
    });

    it('should give gateways with the same name in different namespaces their own options', async () => {
      const elsewhere = mockMcpAvailableGateway({
        extensionName: 'prod',
        extensionNamespace: 'other-system',
      });
      renderField({ type: 'selectable', gateways: [prod, elsewhere] });

      await userEvent.click(getGatewaySelect());

      expect(
        await screen.findByTestId('mcp-deploy-gateway-option-gateway-system-prod'),
      ).toBeInTheDocument();
      expect(screen.getByTestId('mcp-deploy-gateway-option-other-system-prod')).toBeInTheDocument();
    });
  });

  describe('when the selected gateway was lost', () => {
    it('should say so, show no gateway as selected and describe the select with the warning', () => {
      renderField({ type: 'selectable', gateways: [prod, dev], lost: 'gateway' });

      expect(screen.getByTestId('mcp-deploy-gateway-lost')).toHaveTextContent(
        'The gateway you selected is no longer available. Select a gateway to continue.',
      );
      expect(getGatewaySelect()).toHaveTextContent('Select a gateway');
      expect(getGatewaySelect()).toHaveAccessibleDescription(
        expect.stringContaining('The gateway you selected is no longer available.'),
      );
      expect(screen.queryByTestId('mcp-deploy-listener-lost')).not.toBeInTheDocument();
    });

    it('should leave the only gateway left for the user to select', async () => {
      const onSelect = renderField({ type: 'selectable', gateways: [prod], lost: 'gateway' });

      expect(getGatewaySelect()).toBeEnabled();
      expect(getGatewaySelect()).toHaveTextContent('Select a gateway');
      expect(onSelect).not.toHaveBeenCalled();

      await userEvent.click(getGatewaySelect());
      await userEvent.click(
        within(
          await screen.findByTestId('mcp-deploy-gateway-option-gateway-system-prod'),
        ).getByRole('option'),
      );

      expect(onSelect).toHaveBeenCalledTimes(1);
      expect(onSelect).toHaveBeenCalledWith({
        extensionName: 'prod',
        extensionNamespace: 'gateway-system',
      });
    });
  });

  describe('when the selected listener was lost', () => {
    it('should say so under the listener and keep the gateway', () => {
      renderField({
        type: 'selectable',
        gateways: [shared],
        selection: selectionOf('shared'),
        lost: 'listener',
      });

      expect(screen.getByTestId('mcp-deploy-listener-lost')).toHaveTextContent(
        'The listener you selected is no longer available. Select a listener to continue.',
      );
      expect(getGatewaySelect()).toHaveTextContent('mcp-gateway-shared');
      expect(getListenerSelect()).toHaveTextContent('Select a listener');
      expect(getListenerSelect()).toHaveAccessibleDescription(
        expect.stringContaining('The listener you selected is no longer available.'),
      );
      expect(screen.queryByTestId('mcp-deploy-gateway-lost')).not.toBeInTheDocument();
    });

    it('should leave the only listener left for the user to select', async () => {
      const onlyTeamA = mockMcpAvailableGateway({ extensionName: 'shared', listeners: [teamA] });
      const onSelect = renderField({
        type: 'selectable',
        gateways: [onlyTeamA],
        selection: selectionOf('shared'),
        lost: 'listener',
      });

      expect(getListenerSelect()).toBeEnabled();
      expect(getListenerSelect()).toHaveTextContent('Select a listener');
      expect(onSelect).not.toHaveBeenCalled();

      await userEvent.click(getListenerSelect());
      await userEvent.click(
        within(await screen.findByTestId('mcp-deploy-listener-option-team-a')).getByRole('option'),
      );

      expect(onSelect).toHaveBeenCalledTimes(1);
      expect(onSelect).toHaveBeenCalledWith(selectionOf('shared', 'team-a'));
    });
  });

  it('should explain what the listener is for', async () => {
    renderField({ type: 'selectable', gateways: [prod, dev] });

    // The shared help icon takes no test id.
    await userEvent.click(
      within(screen.getByTestId('mcp-deploy-listener-group')).getByRole('button', {
        name: 'More info',
      }),
    );

    expect(await screen.findByTestId('mcp-deploy-listener-help')).toHaveTextContent(
      "The listener on this gateway that the MCP server's route attaches to. The server gets its own hostname under the listener's domain.",
    );
  });
});
