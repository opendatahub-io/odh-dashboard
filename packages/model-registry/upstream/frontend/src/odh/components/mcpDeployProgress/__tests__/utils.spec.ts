import {
  mockConfigInvalidConditions,
  mockCrashLoopingConditions,
  mockMcpDeployment,
  mockScaledToZeroConditions,
  mockStartingConditions,
} from '~/__mocks__/mockMcpDeployment';
import {
  McpAvailableReason,
  McpConditionStatus,
  McpConditionType,
  type McpDeployment,
  type McpDeploymentCondition,
  type McpDeploymentEvent,
  type McpDeploymentProgress,
} from '~/odh/types/mcpDeploymentTypes';
import {
  getMcpDeployProgressPhase,
  getMcpDeploySteps,
  isMcpDeployProgressSettled,
  type McpDeployStepsInput,
} from '~/odh/components/mcpDeployProgress/utils';
import {
  McpDeployProgressPhase,
  McpDeployReadFailure,
  McpDeployStepKey,
  McpDeployStepStatus,
} from '~/odh/components/mcpDeployProgress/const';

const condition = (
  type: McpConditionType,
  status: McpConditionStatus,
  message?: string,
): McpDeploymentCondition => ({ type, status, message });

const deployment = (conditions: McpDeploymentCondition[]): McpDeployment =>
  mockMcpDeployment({ name: 'my-server', namespace: 'team-ns', conditions });

const event = (
  reason: string,
  kind = 'Pod',
  type = 'Normal',
  message?: string,
): McpDeploymentEvent => ({ type, reason, kind, name: 'my-server-abc', message });

const T0 = Date.parse('2026-06-01T00:00:00Z');

const details = (events: McpDeploymentEvent[], hasGateway = false): McpDeploymentProgress => ({
  hasGateway,
  eventsReadable: true,
  events: events.map((e, index) => ({
    timestamp: new Date(T0 + index * 1000).toISOString(),
    ...e,
  })),
});

const seen = (e: McpDeploymentEvent, first: number, last = first): McpDeploymentEvent => ({
  ...e,
  firstTimestamp: new Date(T0 + first * 1000).toISOString(),
  timestamp: new Date(T0 + last * 1000).toISOString(),
});

const steps = (input: Partial<McpDeployStepsInput>) =>
  getMcpDeploySteps({ deployment: undefined, ...input });

const statuses = (input: Partial<McpDeployStepsInput>) =>
  steps(input).map((step) => [step.key, step.status]);

const children = (input: Partial<McpDeployStepsInput>, key: McpDeployStepKey) =>
  (steps(input).find((step) => step.key === key)?.children ?? []).map((child) => [
    child.label,
    child.status,
  ]);

const { TRUE, FALSE, UNKNOWN } = McpConditionStatus;
const { ACCEPTED, AVAILABLE, VERIFIED, GATEWAY_REGISTERED } = McpConditionType;
const { DONE, FAILED, IN_PROGRESS, PENDING } = McpDeployStepStatus;
const ACCEPTED_TRUE = condition(ACCEPTED, TRUE);
const RUNNING = [ACCEPTED_TRUE, condition(AVAILABLE, TRUE), condition(VERIFIED, TRUE)];

const WITH_GATEWAY = details([], true);
const GATEWAY_WAITING_MESSAGE =
  'Waiting for gateway integration controller to register binding; ' +
  'if this persists, verify that a controller for provider "kuadrant" is running';
const workloadInvalid = (message?: string): McpDeploymentCondition[] => [
  ACCEPTED_TRUE,
  { ...condition(AVAILABLE, FALSE, message), reason: McpAvailableReason.CONFIGURATION_INVALID },
];

describe('getMcpDeploySteps', () => {
  describe('step statuses', () => {
    it('should show the create step in progress before the MCPServer exists', () => {
      expect(statuses({})).toEqual([
        [McpDeployStepKey.CREATE, IN_PROGRESS],
        [McpDeployStepKey.ACCEPTED, PENDING],
        [McpDeployStepKey.READY, PENDING],
      ]);
    });

    it('should wait on validation while the operator has reported nothing', () => {
      expect(statuses({ deployment: deployment([]) })).toEqual([
        [McpDeployStepKey.CREATE, DONE],
        [McpDeployStepKey.ACCEPTED, IN_PROGRESS],
        [McpDeployStepKey.READY, PENDING],
      ]);
    });

    it('should wait on the server once the configuration is accepted', () => {
      const input = {
        deployment: deployment([ACCEPTED_TRUE, condition(AVAILABLE, FALSE, 'No ready replicas')]),
      };
      expect(statuses(input)).toEqual([
        [McpDeployStepKey.CREATE, DONE],
        [McpDeployStepKey.ACCEPTED, DONE],
        [McpDeployStepKey.READY, IN_PROGRESS],
      ]);
      expect(steps(input)[2].message).toBe('No ready replicas');
    });

    it('should mark a rejected configuration as failed and leave the rest not started', () => {
      expect(
        statuses({ deployment: deployment([condition(ACCEPTED, FALSE, 'ConfigMap not found')]) }),
      ).toEqual([
        [McpDeployStepKey.CREATE, DONE],
        [McpDeployStepKey.ACCEPTED, FAILED],
        [McpDeployStepKey.READY, PENDING],
      ]);
    });

    it('should run the gateway and server steps together once accepted', () => {
      expect(
        statuses({
          deployment: deployment([
            ACCEPTED_TRUE,
            condition(GATEWAY_REGISTERED, FALSE),
            condition(AVAILABLE, FALSE),
          ]),
          details: WITH_GATEWAY,
        }),
      ).toEqual([
        [McpDeployStepKey.CREATE, DONE],
        [McpDeployStepKey.ACCEPTED, DONE],
        [McpDeployStepKey.GATEWAY, IN_PROGRESS],
        [McpDeployStepKey.READY, IN_PROGRESS],
      ]);
    });

    it('should take a running server as validated when it reports no Accepted condition', () => {
      expect(
        statuses({
          deployment: deployment([condition(AVAILABLE, TRUE), condition(VERIFIED, TRUE)]),
        }),
      ).toEqual([
        [McpDeployStepKey.CREATE, DONE],
        [McpDeployStepKey.ACCEPTED, DONE],
        [McpDeployStepKey.READY, DONE],
      ]);
    });

    it('should fail the start step for a workload whose configuration is invalid', () => {
      const invalid = deployment(workloadInvalid('port 8080 is not exposed'));
      expect(statuses({ deployment: invalid })).toEqual([
        [McpDeployStepKey.CREATE, DONE],
        [McpDeployStepKey.ACCEPTED, DONE],
        [McpDeployStepKey.READY, FAILED],
      ]);
      // Without the events there is no sub-step to carry the reason.
      expect(steps({ deployment: invalid })[2].message).toBe('port 8080 is not exposed');
      expect(steps({ deployment: invalid, details: details([]) })[2].message).toBeUndefined();
    });

    it('should leave the start step not started for a server scaled to zero', () => {
      const scaledToZero = deployment([
        ACCEPTED_TRUE,
        ...mockScaledToZeroConditions(),
        condition(VERIFIED, TRUE),
      ]);
      const [, , ready] = steps({ deployment: scaledToZero, details: details([event('Started')]) });
      expect(ready.status).toBe(PENDING);
      expect(ready.children).toEqual([]);
      expect(ready.message).toBeUndefined();
    });

    it('should show the gateway step only when the progress details report a gateway', () => {
      const server = deployment([ACCEPTED_TRUE, condition(GATEWAY_REGISTERED, FALSE)]);
      const keys = (input: Partial<McpDeployStepsInput>) => steps(input).map((step) => step.key);
      expect(keys({ deployment: server })).not.toContain(McpDeployStepKey.GATEWAY);
      expect(keys({ deployment: server, details: details([]) })).not.toContain(
        McpDeployStepKey.GATEWAY,
      );
      expect(keys({ deployment: server, details: WITH_GATEWAY })).toContain(
        McpDeployStepKey.GATEWAY,
      );
    });
  });

  describe('isMcpDeployProgressSettled', () => {
    it('should be false before the MCPServer exists', () => {
      expect(isMcpDeployProgressSettled(undefined, undefined)).toBe(false);
    });

    it('should be true when the server is available and verified', () => {
      expect(isMcpDeployProgressSettled(deployment(RUNNING), undefined)).toBe(true);
      expect(isMcpDeployProgressSettled(deployment(RUNNING), details([]))).toBe(true);
    });

    it('should be false while the pod is up but the handshake has not run or has failed', () => {
      expect(
        isMcpDeployProgressSettled(
          deployment([ACCEPTED_TRUE, condition(AVAILABLE, TRUE)]),
          undefined,
        ),
      ).toBe(false);
      expect(
        isMcpDeployProgressSettled(
          deployment([ACCEPTED_TRUE, condition(AVAILABLE, TRUE), condition(VERIFIED, FALSE)]),
          undefined,
        ),
      ).toBe(false);
    });

    it('should wait for the gateway step of a running gateway server', () => {
      expect(isMcpDeployProgressSettled(deployment(RUNNING), WITH_GATEWAY)).toBe(false);
      expect(
        isMcpDeployProgressSettled(
          deployment([...RUNNING, condition(GATEWAY_REGISTERED, TRUE)]),
          WITH_GATEWAY,
        ),
      ).toBe(true);
    });
  });

  describe('create sub-steps', () => {
    it('should list nothing before the MCPServer exists', () => {
      expect(children({}, McpDeployStepKey.CREATE)).toEqual([]);
    });

    it('should list the server once it exists', () => {
      expect(children({ deployment: deployment([]) }, McpDeployStepKey.CREATE)).toEqual([
        ['MCP server: my-server', DONE],
      ]);
    });
  });

  describe('validation sub-step', () => {
    it.each([
      ['Waiting', [], IN_PROGRESS],
      ['Accepted', [ACCEPTED_TRUE], DONE],
      ['Rejected', [condition(ACCEPTED, FALSE, 'ConfigMap not found')], FAILED],
    ])('should show the operator status as %s', (text, conditions, status) => {
      expect(children({ deployment: deployment(conditions) }, McpDeployStepKey.ACCEPTED)).toEqual([
        [`MCP lifecycle operator status: ${text}`, status],
      ]);
    });

    it('should give the reason for a rejection', () => {
      const [step] = steps({
        deployment: deployment([condition(ACCEPTED, FALSE, 'ConfigMap not found')]),
      }).filter(({ key }) => key === McpDeployStepKey.ACCEPTED);
      expect(step.children[0].message).toBe('ConfigMap not found');
      expect(step.message).toBeUndefined();
    });
  });

  describe('gateway step', () => {
    const gatewayStep = (conditions: McpDeploymentCondition[]) =>
      steps({ deployment: deployment(conditions), details: WITH_GATEWAY }).filter(
        ({ key }) => key === McpDeployStepKey.GATEWAY,
      )[0];
    const waiting = {
      ...condition(GATEWAY_REGISTERED, FALSE, GATEWAY_WAITING_MESSAGE),
      reason: 'GatewayNotRegistered',
    };

    it('should give the message of the condition, without its reason, while it waits', () => {
      const step = gatewayStep([ACCEPTED_TRUE, waiting]);
      expect(step.status).toBe(IN_PROGRESS);
      expect(step.message).toBe(GATEWAY_WAITING_MESSAGE);
      expect(step.children).toEqual([]);
    });

    it.each([
      ['only a message', { ...waiting, reason: undefined }, GATEWAY_WAITING_MESSAGE],
      ['only a reason', { ...waiting, message: undefined }, 'GatewayNotRegistered'],
      ['neither', condition(GATEWAY_REGISTERED, UNKNOWN), undefined],
    ])('should cope with a condition that has %s', (_name, gateway, message) => {
      expect(gatewayStep([ACCEPTED_TRUE, gateway]).message).toBe(message);
    });

    it('should wait without a message while the operator has not reported the condition', () => {
      const step = gatewayStep([ACCEPTED_TRUE]);
      expect(step.status).toBe(IN_PROGRESS);
      expect(step.message).toBeUndefined();
    });

    it('should not start before the configuration is accepted', () => {
      expect(gatewayStep([waiting]).status).toBe(PENDING);
    });

    it('should be done once the gateway has registered the server', () => {
      const step = gatewayStep([ACCEPTED_TRUE, condition(GATEWAY_REGISTERED, TRUE, 'Registered')]);
      expect(step.status).toBe(DONE);
      expect(step.message).toBeUndefined();
    });

    it('should keep its own state for a server that already runs', () => {
      expect(gatewayStep([...RUNNING, waiting]).status).toBe(IN_PROGRESS);
    });
  });

  describe('server start sub-steps', () => {
    const starting = deployment(mockStartingConditions());
    const failing = deployment(mockCrashLoopingConditions());
    const FAILING_MESSAGE =
      'Container crashing: exit code 1, restarts: 65 (pod: slack-mcp-7c9d8b6f5-x2x4q)';
    const readyChildren = (input: Partial<McpDeployStepsInput>) =>
      children({ deployment: starting, ...input }, McpDeployStepKey.READY);
    const readyStep = (input: Partial<McpDeployStepsInput>) =>
      steps({ deployment: starting, ...input }).filter(
        ({ key }) => key === McpDeployStepKey.READY,
      )[0];

    it('should show nothing while the events cannot be read', () => {
      expect(readyChildren({})).toEqual([]);
      expect(
        readyChildren({ details: { hasGateway: false, eventsReadable: false, events: [] } }),
      ).toEqual([]);
    });

    it('should wait for the pod when there are no events yet', () => {
      expect(readyChildren({ details: details([]) })).toEqual([
        ['Pod created', IN_PROGRESS],
        ['Pod assigned to a node', PENDING],
        ['Image pulled', PENDING],
        ['Container started', PENDING],
        ['MCP handshake', PENDING],
      ]);
    });

    it('should follow the pod through its events', () => {
      expect(
        readyChildren({
          details: details([
            event('SuccessfulCreate', 'ReplicaSet'),
            event('Scheduled'),
            event('Pulling'),
          ]),
        }),
      ).toEqual([
        ['Pod created', DONE],
        ['Pod assigned to a node', DONE],
        ['Pulling image', IN_PROGRESS],
        ['Container started', PENDING],
        ['MCP handshake', PENDING],
      ]);
    });

    it('should treat earlier stages as done when a later one is', () => {
      expect(readyChildren({ details: details([event('Started')]) })).toEqual([
        ['Pod created', DONE],
        ['Pod assigned to a node', DONE],
        ['Image pulled', DONE],
        ['Container started', DONE],
        ['MCP handshake', IN_PROGRESS],
      ]);
    });

    it.each([
      ['not started', { details: details([]) }, 'MCP handshake', PENDING],
      ['in progress', { details: details([event('Started')]) }, 'MCP handshake', IN_PROGRESS],
      ['verified', { deployment: deployment(RUNNING) }, 'MCP handshake succeeded', DONE],
    ])('should label a handshake that is %s', (_name, input, label, status) => {
      expect(readyChildren(input)[4]).toEqual([label, status]);
    });

    it('should leave its own message out when a stage has one', () => {
      const notCreated = details([
        event('FailedCreate', 'ReplicaSet', 'Warning', 'serviceaccount "mcp-viewer" not found'),
      ]);
      for (const server of [starting, failing]) {
        const step = readyStep({ deployment: server, details: notCreated });
        expect(step.status).toBe(IN_PROGRESS);
        expect(step.children[0].message).toBe('serviceaccount "mcp-viewer" not found');
        expect(step.message).toBeUndefined();
      }
    });

    it('should give its own message while no stage has one', () => {
      const step = readyStep({ details: details([event('SuccessfulCreate', 'ReplicaSet')]) });
      expect(step.children.some((child) => child.message)).toBe(false);
      expect(step.message).toBe('Waiting for instances to become healthy');
    });

    describe('while the gateway has not registered the server', () => {
      const gatewayWaiting = (message: string): McpDeploymentCondition => ({
        ...condition(GATEWAY_REGISTERED, FALSE, message),
        reason: 'GatewayNotRegistered',
      });
      const waitingOnGateway = (gatewayMessage: string) =>
        deployment([
          ACCEPTED_TRUE,
          gatewayWaiting(gatewayMessage),
          {
            ...condition(AVAILABLE, FALSE, GATEWAY_WAITING_MESSAGE),
            reason: 'GatewayNotRegistered',
          },
        ]);
      const messages = (input: Partial<McpDeployStepsInput>) =>
        Object.fromEntries(steps(input).map((step) => [step.key, step.message]));

      it('should leave its own message out when the gateway step gives the same one', () => {
        const shown = messages({
          deployment: waitingOnGateway(GATEWAY_WAITING_MESSAGE),
          details: WITH_GATEWAY,
        });
        expect(shown[McpDeployStepKey.GATEWAY]).toBe(GATEWAY_WAITING_MESSAGE);
        expect(shown[McpDeployStepKey.READY]).toBeUndefined();
      });

      it('should give its own message when the gateway step gives another one', () => {
        const shown = messages({
          deployment: waitingOnGateway('Waiting for the public address'),
          details: WITH_GATEWAY,
        });
        expect(shown[McpDeployStepKey.GATEWAY]).toBe('Waiting for the public address');
        expect(shown[McpDeployStepKey.READY]).toBe(GATEWAY_WAITING_MESSAGE);
      });

      it('should give its own message for a server without a gateway step', () => {
        const shown = messages({
          deployment: waitingOnGateway(GATEWAY_WAITING_MESSAGE),
          details: details([]),
        });
        expect(shown).not.toHaveProperty(McpDeployStepKey.GATEWAY);
        expect(shown[McpDeployStepKey.READY]).toBe(GATEWAY_WAITING_MESSAGE);
      });
    });

    it('should explain a pod that cannot be created', () => {
      const notCreated = details([
        event('FailedCreate', 'ReplicaSet', 'Warning', 'serviceaccount "mcp-viewer" not found'),
      ]);
      const step = readyStep({ details: notCreated });
      expect(step.children[0]).toEqual({
        key: 'pod-created',
        label: 'Pod created',
        status: IN_PROGRESS,
        message: 'serviceaccount "mcp-viewer" not found',
      });
      expect(step.children[1].status).toBe(PENDING);
      expect(readyStep({ deployment: failing, details: notCreated }).children[0]).toEqual({
        key: 'pod-created',
        label: 'Pod created',
        status: FAILED,
        message: 'serviceaccount "mcp-viewer" not found',
      });
    });

    it('should explain a pod that cannot be scheduled', () => {
      const notScheduled = details([
        event('SuccessfulCreate', 'ReplicaSet'),
        event('FailedScheduling', 'Pod', 'Warning', '0/3 nodes are available'),
      ]);
      const step = readyStep({ details: notScheduled });
      expect(step.children.map((child) => child.status)).toEqual([
        DONE,
        IN_PROGRESS,
        PENDING,
        PENDING,
        PENDING,
      ]);
      expect(step.children[1].message).toBe('0/3 nodes are available');
      expect(
        readyStep({ deployment: failing, details: notScheduled }).children.map(
          (child) => child.status,
        ),
      ).toEqual([DONE, FAILED, PENDING, PENDING, PENDING]);
    });

    describe('an image that cannot be pulled', () => {
      const cause = 'Failed to pull image "quay.io/x": not found';
      const pullFailure = (lastAttempt: number, lastBackOff: number) =>
        details([
          seen(event('Scheduled'), 0),
          seen(event('Pulling'), 1, lastAttempt),
          seen(event('Failed', 'Pod', 'Warning', cause), 2, lastAttempt + 1),
          seen(
            event('BackOff', 'Pod', 'Normal', 'Back-off pulling image "quay.io/x"'),
            3,
            lastBackOff,
          ),
          seen(event('Failed', 'Pod', 'Warning', 'Error: ImagePullBackOff'), 3, lastBackOff),
        ]);
      const pulledStage = (progress: McpDeploymentProgress, from = starting) =>
        readyStep({ deployment: from, details: progress }).children[2];
      const pulling = { key: 'image-pulled', label: 'Pulling image' };

      it('should name the cause while it is backing off', () => {
        expect(pulledStage(pullFailure(40, 55))).toEqual({
          ...pulling,
          status: IN_PROGRESS,
          message: cause,
        });
        expect(pulledStage(pullFailure(40, 55), failing)).toEqual({
          ...pulling,
          status: FAILED,
          message: cause,
        });
      });

      it('should not take the back-off, a normal event, for progress', () => {
        const backOffLast = details([
          seen(event('Scheduled'), 0),
          seen(event('Pulling'), 1, 40),
          seen(event('Failed', 'Pod', 'Warning', cause), 2, 41),
          seen(event('Failed', 'Pod', 'Warning', 'Error: ImagePullBackOff'), 3, 55),
          seen(event('BackOff', 'Pod', 'Normal', 'Back-off pulling image "quay.io/x"'), 3, 56),
        ]);
        expect(pulledStage(backOffLast).message).toBe(cause);
      });

      it('should go back to pulling once another attempt has started', () => {
        const retrying = details([
          seen(event('Scheduled'), 0),
          seen(event('Failed', 'Pod', 'Warning', cause), 2, 41),
          seen(event('BackOff', 'Pod', 'Normal', 'Back-off pulling image "quay.io/x"'), 3, 59),
          seen(event('Failed', 'Pod', 'Warning', 'Error: ImagePullBackOff'), 3, 59),
          seen(event('Pulling'), 1, 60),
        ]);
        expect(pulledStage(retrying)).toEqual({
          ...pulling,
          status: IN_PROGRESS,
          message: undefined,
        });
      });

      it('should not fail a long pull for one warning at the end of it', () => {
        const slowPull = details([
          seen(event('Scheduled'), 0),
          seen(event('Pulling'), 1),
          seen(event('Failed', 'Pod', 'Warning', 'rpc error: connection reset'), 31),
        ]);
        expect(pulledStage(slowPull)).toEqual({
          ...pulling,
          status: IN_PROGRESS,
          message: 'rpc error: connection reset',
        });
      });
    });

    it('should explain a container that keeps failing, ignoring earlier problems', () => {
      const crashing = details([
        event('FailedScheduling', 'Pod', 'Warning', 'no nodes'),
        event('Scheduled'),
        event('Failed', 'Pod', 'Warning', 'Failed to pull image'),
        event('Pulled'),
        event('BackOff', 'Pod', 'Warning', 'Back-off restarting failed container'),
      ]);
      const step = readyStep({ details: crashing });
      expect(step.children.map((child) => child.status)).toEqual([
        DONE,
        DONE,
        DONE,
        IN_PROGRESS,
        PENDING,
      ]);
      expect(step.children[3].message).toBe('Back-off restarting failed container');
      expect(readyStep({ deployment: failing, details: crashing }).children[3]).toEqual({
        key: 'container-started',
        label: 'Container started',
        status: FAILED,
        message: 'Back-off restarting failed container',
      });
    });

    it('should explain a failed handshake', () => {
      const step = readyStep({
        deployment: deployment([
          ACCEPTED_TRUE,
          condition(AVAILABLE, TRUE),
          condition(VERIFIED, FALSE, 'handshake timed out'),
        ]),
        details: details([event('Started')]),
      });
      expect(step.children[4]).toEqual({
        key: 'handshake',
        label: 'MCP handshake',
        status: FAILED,
        message: 'handshake timed out',
      });
    });

    it('should explain a failed handshake of a server waiting on its gateway', () => {
      const step = readyStep({
        deployment: deployment([
          ACCEPTED_TRUE,
          {
            ...condition(AVAILABLE, FALSE, 'Gateway has not registered the server'),
            reason: McpAvailableReason.GATEWAY_NOT_REGISTERED,
          },
          condition(VERIFIED, FALSE, 'handshake timed out'),
        ]),
        details: details([event('Started')]),
      });
      expect(step.children.map((child) => child.status)).toEqual([DONE, DONE, DONE, DONE, FAILED]);
      expect(step.children[4].message).toBe('handshake timed out');
    });

    it('should say the handshake was skipped when the server asked for authentication', () => {
      const step = readyStep({
        deployment: deployment([
          ACCEPTED_TRUE,
          condition(AVAILABLE, TRUE),
          {
            ...condition(VERIFIED, TRUE, 'MCP protocol not verified: requires authentication'),
            reason: 'AuthSkipped',
          },
        ]),
        details: details([event('Started')]),
      });
      expect(step.status).toBe(DONE);
      expect(step.children[4]).toEqual({
        key: 'handshake',
        label: 'MCP handshake skipped',
        status: DONE,
        message: 'MCP protocol not verified: requires authentication',
      });
    });

    it('should keep the handshake in progress while the pod is up but not yet verified', () => {
      const step = readyStep({
        deployment: deployment([
          ACCEPTED_TRUE,
          condition(AVAILABLE, TRUE),
          condition(VERIFIED, UNKNOWN, 'Waiting for the MCP handshake'),
        ]),
        details: details([event('Started')]),
      });
      expect(step.status).toBe(IN_PROGRESS);
      expect(step.message).toBe('Waiting for the MCP handshake');
      expect(step.children.map((child) => child.status)).toEqual([
        DONE,
        DONE,
        DONE,
        DONE,
        IN_PROGRESS,
      ]);
    });

    it('should explain a volume that cannot be mounted, where the pod is stuck', () => {
      const notMounted = details([
        event('SuccessfulCreate', 'ReplicaSet'),
        event('Scheduled'),
        event('FailedMount', 'Pod', 'Warning', 'configmap "openshift-mcp-server-config" not found'),
      ]);
      const step = readyStep({ details: notMounted });
      expect(step.children.map((child) => child.status)).toEqual([
        DONE,
        DONE,
        IN_PROGRESS,
        PENDING,
        PENDING,
      ]);
      expect(step.children[2].message).toBe('configmap "openshift-mcp-server-config" not found');
      expect(readyStep({ deployment: failing, details: notMounted }).children[2].status).toBe(
        FAILED,
      );
    });

    it('should explain a container that starts and then keeps crashing', () => {
      const crashing = details([
        event('Scheduled'),
        event('Pulled'),
        event('Started'),
        event('BackOff', 'Pod', 'Warning', 'Back-off restarting failed container'),
      ]);
      const step = readyStep({ details: crashing });
      expect(step.children.map((child) => child.status)).toEqual([
        DONE,
        DONE,
        DONE,
        DONE,
        IN_PROGRESS,
      ]);
      expect(step.children[4].message).toBe('Back-off restarting failed container');
      expect(readyStep({ deployment: failing, details: crashing }).children[4].status).toBe(FAILED);
    });

    it('should show a warning as a note while the server is starting', () => {
      const step = readyStep({
        details: details([
          event('Started'),
          event('Unhealthy', 'Pod', 'Warning', 'Readiness probe failed'),
        ]),
      });
      expect(step.children[4].status).toBe(IN_PROGRESS);
      expect(step.children[4].message).toBe('Readiness probe failed');
    });

    it('should not call a stage failed for how long the pod has been stuck', () => {
      const stuck = details([
        seen(event('Scheduled'), 0),
        seen(event('FailedMount', 'Pod', 'Warning', 'configmap not found'), 1, 3600),
      ]);
      expect(readyStep({ details: stuck }).children[2]).toEqual({
        key: 'image-pulled',
        label: 'Image pulled',
        status: IN_PROGRESS,
        message: 'configmap not found',
      });
    });

    it('should give the reason the MCPServer reports when the pod reports no problem', () => {
      expect(
        readyStep({ deployment: failing, details: details([event('Scheduled')]) }).children[2],
      ).toEqual({
        key: 'image-pulled',
        label: 'Image pulled',
        status: FAILED,
        message: FAILING_MESSAGE,
      });
    });

    it('should show a workload whose configuration is invalid as failed', () => {
      const invalid = deployment(workloadInvalid('port 8080 is not exposed'));
      const step = readyStep({ deployment: invalid, details: details([]) });
      expect(step.status).toBe(FAILED);
      expect(step.children[0]).toEqual({
        key: 'pod-created',
        label: 'Pod created',
        status: FAILED,
        message: 'port 8080 is not exposed',
      });
      expect(step.children[1].status).toBe(PENDING);
    });

    it('should use the wording of the deployments table when an invalid workload gives no reason', () => {
      const invalid = deployment(workloadInvalid());
      expect(readyStep({ deployment: invalid, details: details([]) }).children[0].message).toBe(
        'The server configuration is invalid.',
      );
    });

    it('should drop a warning once the pod does something else', () => {
      const step = readyStep({
        details: details([
          event('Scheduled'),
          event('FailedMount', 'Pod', 'Warning', 'volume not ready yet'),
          event('Pulling'),
        ]),
      });
      expect(step.children[2]).toEqual({
        key: 'image-pulled',
        label: 'Pulling image',
        status: IN_PROGRESS,
        message: undefined,
      });
    });

    it('should not start the sub-steps before the configuration is accepted', () => {
      expect(
        readyChildren({ deployment: deployment([]), details: details([]) }).map(([, s]) => s),
      ).toEqual([PENDING, PENDING, PENDING, PENDING, PENDING]);
    });

    it('should tick everything for a running server, even without events', () => {
      expect(readyChildren({ deployment: deployment(RUNNING) }).map(([, s]) => s)).toEqual([
        DONE,
        DONE,
        DONE,
        DONE,
        DONE,
      ]);
    });

    it('should tick the handshake while a gateway deployment waits for registration', () => {
      expect(
        readyChildren({
          deployment: deployment([
            ACCEPTED_TRUE,
            {
              ...condition(AVAILABLE, FALSE, GATEWAY_WAITING_MESSAGE),
              reason: McpAvailableReason.GATEWAY_NOT_REGISTERED,
            },
            condition(VERIFIED, TRUE),
            condition(GATEWAY_REGISTERED, UNKNOWN),
          ]),
          details: WITH_GATEWAY,
        }).map(([, s]) => s),
      ).toEqual([DONE, DONE, DONE, DONE, DONE]);
    });
  });
});

describe('getMcpDeployProgressPhase', () => {
  const phase = (
    conditions: McpDeploymentCondition[] | undefined,
    timedOut = false,
    readFailure?: McpDeployReadFailure,
  ) => {
    const created = conditions ? deployment(conditions) : undefined;
    return getMcpDeployProgressPhase({ created, deployment: created, timedOut, readFailure });
  };

  it('should be creating until the deployment exists', () => {
    expect(phase(undefined)).toBe(McpDeployProgressPhase.CREATING);
  });

  it('should be starting while the server is not running yet', () => {
    expect(phase([ACCEPTED_TRUE])).toBe(McpDeployProgressPhase.STARTING);
  });

  it('should be complete once the server is running, whether or not the wait ran out', () => {
    expect(phase(RUNNING)).toBe(McpDeployProgressPhase.COMPLETE);
    expect(phase(RUNNING, true)).toBe(McpDeployProgressPhase.COMPLETE);
  });

  it('should be complete as soon as the deployments table would say available', () => {
    expect(phase([condition(AVAILABLE, TRUE), condition(VERIFIED, TRUE)])).toBe(
      McpDeployProgressPhase.COMPLETE,
    );
    expect(phase([...RUNNING, condition(GATEWAY_REGISTERED, FALSE)])).toBe(
      McpDeployProgressPhase.COMPLETE,
    );
  });

  it('should be invalid when the operator refuses the configuration, before timed out', () => {
    const refused = [condition(ACCEPTED, FALSE, 'Secret "creds" not found')];
    expect(phase(refused)).toBe(McpDeployProgressPhase.INVALID);
    expect(phase(refused, true)).toBe(McpDeployProgressPhase.INVALID);
  });

  it('should be invalid when the workload reports an invalid configuration', () => {
    expect(phase(workloadInvalid())).toBe(McpDeployProgressPhase.INVALID);
    expect(phase(workloadInvalid(), true)).toBe(McpDeployProgressPhase.INVALID);
    expect(phase(mockConfigInvalidConditions(), true)).toBe(McpDeployProgressPhase.INVALID);
  });

  it('should say a server is scaled to zero, not that it is starting or late', () => {
    const scaledToZero = [
      ACCEPTED_TRUE,
      ...mockScaledToZeroConditions(),
      condition(VERIFIED, TRUE),
    ];
    expect(phase(scaledToZero)).toBe(McpDeployProgressPhase.SCALED_TO_ZERO);
    expect(phase(scaledToZero, true)).toBe(McpDeployProgressPhase.SCALED_TO_ZERO);
  });

  it('should be timed out when the wait ran out on a server that was accepted', () => {
    expect(phase([ACCEPTED_TRUE], true)).toBe(McpDeployProgressPhase.TIMED_OUT);
    expect(phase(mockCrashLoopingConditions(), true)).toBe(McpDeployProgressPhase.TIMED_OUT);
  });

  it('should report a server that can no longer be read over its last known state', () => {
    expect(phase([ACCEPTED_TRUE], false, McpDeployReadFailure.NOT_FOUND)).toBe(
      McpDeployProgressPhase.NOT_FOUND,
    );
    expect(phase([ACCEPTED_TRUE], true, McpDeployReadFailure.NOT_ALLOWED)).toBe(
      McpDeployProgressPhase.NOT_ALLOWED,
    );
    expect(phase(undefined, false, McpDeployReadFailure.NOT_FOUND)).toBe(
      McpDeployProgressPhase.CREATING,
    );
  });

  it('should go by the deployment as last read, not as created', () => {
    expect(
      getMcpDeployProgressPhase({
        created: deployment([ACCEPTED_TRUE]),
        deployment: deployment(RUNNING),
        timedOut: false,
      }),
    ).toBe(McpDeployProgressPhase.COMPLETE);
  });
});
