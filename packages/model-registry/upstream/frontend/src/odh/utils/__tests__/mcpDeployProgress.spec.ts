import { mockMcpDeployment } from '~/__mocks__/mockMcpDeployment';
import {
  McpConditionStatus,
  McpConditionType,
  McpProgressState,
  McpReadyReason,
  type McpDeployment,
  type McpDeploymentCondition,
  type McpDeploymentEvent,
  type McpDeploymentProgress,
} from '~/odh/types/mcpDeploymentTypes';
import {
  getMcpDeployProgressPhase,
  getMcpDeploySteps,
  isMcpDeploymentRunning,
  MCP_DEPLOY_PROGRESS_SETTLE,
  MCP_DEPLOY_STUCK_GRACE,
  McpDeployProgressPhase,
  McpDeployStepKey,
  McpDeployStepStatus,
  type McpDeployStepsInput,
} from '~/odh/utils/mcpDeployProgress';

const condition = (
  type: McpConditionType,
  status: McpConditionStatus,
  message?: string,
): McpDeploymentCondition => ({ type, status, message });

const GATEWAY = { provider: 'kuadrant', configRef: 'my-server-gateway-1a2b' };

const deployment = (
  conditions: McpDeploymentCondition[],
  extra?: Partial<McpDeployment>,
): McpDeployment => ({
  ...mockMcpDeployment({ name: 'my-server', namespace: 'team-ns', conditions }),
  ...extra,
});

const event = (
  reason: string,
  kind = 'Pod',
  type = 'Normal',
  message?: string,
): McpDeploymentEvent => ({ type, reason, kind, name: 'my-server-abc', message });

/** When the first event of a test happened; each later event is a second after the one before. */
const T0 = Date.parse('2026-06-01T00:00:00Z');
/** Long enough after the events for a stuck pod to count as failed. */
const LATER = T0 + 60_000;

const details = (
  events: McpDeploymentEvent[],
  gateway?: McpDeploymentProgress['gateway'],
): McpDeploymentProgress => ({
  eventsReadable: true,
  events: events.map((e, index) => ({
    timestamp: new Date(T0 + index * 1000).toISOString(),
    ...e,
  })),
  gateway,
});

/** An event seen from `first` to `last` seconds after T0, as Kubernetes records a repeated one. */
const seen = (e: McpDeploymentEvent, first: number, last = first): McpDeploymentEvent => ({
  ...e,
  firstTimestamp: new Date(T0 + first * 1000).toISOString(),
  timestamp: new Date(T0 + last * 1000).toISOString(),
});

const steps = (input: Partial<McpDeployStepsInput>) =>
  getMcpDeploySteps({ deployment: undefined, hasGateway: false, now: LATER, ...input });

const statuses = (input: Partial<McpDeployStepsInput>) =>
  steps(input).map((step) => [step.key, step.status]);

const children = (input: Partial<McpDeployStepsInput>, key: McpDeployStepKey) =>
  (steps(input).find((step) => step.key === key)?.children ?? []).map((child) => [
    child.label,
    child.status,
  ]);

const { TRUE, FALSE, UNKNOWN } = McpConditionStatus;
const { ACCEPTED, AVAILABLE, VERIFIED, GATEWAY_REGISTERED, READY } = McpConditionType;
const { DONE, FAILED, IN_PROGRESS, PENDING } = McpDeployStepStatus;
const ACCEPTED_TRUE = condition(ACCEPTED, TRUE);
const RUNNING = [ACCEPTED_TRUE, condition(AVAILABLE, TRUE), condition(VERIFIED, TRUE)];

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
          hasGateway: true,
          deployment: deployment(
            [ACCEPTED_TRUE, condition(GATEWAY_REGISTERED, FALSE), condition(AVAILABLE, FALSE)],
            { gateway: GATEWAY },
          ),
        }),
      ).toEqual([
        [McpDeployStepKey.CREATE, DONE],
        [McpDeployStepKey.ACCEPTED, DONE],
        [McpDeployStepKey.GATEWAY, IN_PROGRESS],
        [McpDeployStepKey.READY, IN_PROGRESS],
      ]);
    });
  });

  describe('isMcpDeploymentRunning', () => {
    it('should be false before the MCPServer exists', () => {
      expect(isMcpDeploymentRunning(undefined, false)).toBe(false);
    });

    it('should be true when the server is available and verified', () => {
      expect(isMcpDeploymentRunning(deployment(RUNNING), false)).toBe(true);
    });

    it('should be true for a v1alpha1 server that reports Ready', () => {
      expect(
        isMcpDeploymentRunning(deployment([ACCEPTED_TRUE, condition(READY, TRUE)]), false),
      ).toBe(true);
    });

    it('should be false while the pod is up but the handshake has not run yet', () => {
      expect(
        isMcpDeploymentRunning(deployment([ACCEPTED_TRUE, condition(AVAILABLE, TRUE)]), false),
      ).toBe(false);
      expect(
        isMcpDeploymentRunning(
          deployment([ACCEPTED_TRUE, condition(AVAILABLE, TRUE), condition(VERIFIED, UNKNOWN)]),
          false,
        ),
      ).toBe(false);
    });

    it('should be false while the handshake has failed', () => {
      expect(
        isMcpDeploymentRunning(
          deployment([ACCEPTED_TRUE, condition(AVAILABLE, TRUE), condition(VERIFIED, FALSE)]),
          false,
        ),
      ).toBe(false);
    });

    it('should be false for a server scaled to zero, even with a handshake left from before', () => {
      const scaledToZero = {
        ...condition(AVAILABLE, TRUE),
        reason: McpReadyReason.SCALED_TO_ZERO,
      };
      const server = deployment([ACCEPTED_TRUE, scaledToZero, condition(VERIFIED, TRUE)]);
      expect(isMcpDeploymentRunning(server, false)).toBe(false);
      expect(statuses({ deployment: server })).toContainEqual([
        McpDeployStepKey.READY,
        IN_PROGRESS,
      ]);
    });

    it('should wait for the gateway to register a gateway deployment', () => {
      expect(isMcpDeploymentRunning(deployment(RUNNING, { gateway: GATEWAY }), true)).toBe(false);
      expect(
        isMcpDeploymentRunning(
          deployment([...RUNNING, condition(GATEWAY_REGISTERED, TRUE)], { gateway: GATEWAY }),
          true,
        ),
      ).toBe(true);
    });
  });

  describe('create sub-steps', () => {
    it('should list nothing before the MCPServer exists', () => {
      expect(children({}, McpDeployStepKey.CREATE)).toEqual([]);
    });

    it('should list what the create made, from the create response', () => {
      const created = deployment([], {
        gateway: GATEWAY,
        configMaps: [
          { name: 'openshift-mcp-server-config', created: true },
          { name: 'shared-config', created: false },
        ],
      });
      // A later read of the deployment no longer says what the create made.
      expect(
        children(
          { created, deployment: deployment(RUNNING, { gateway: GATEWAY }) },
          McpDeployStepKey.CREATE,
        ),
      ).toEqual([
        ['MCP server: my-server', DONE],
        ['Gateway ConfigMap: my-server-gateway-1a2b', DONE],
        ['ConfigMap: openshift-mcp-server-config (created)', DONE],
        ['ConfigMap: shared-config (already existed)', DONE],
      ]);
    });

    it('should list only the server when nothing else was created', () => {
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

  describe('gateway sub-steps', () => {
    const waiting = deployment(
      [
        ACCEPTED_TRUE,
        condition(GATEWAY_REGISTERED, FALSE, 'Waiting for gateway to accept HTTPRoute'),
      ],
      { gateway: GATEWAY },
    );
    const gatewayStep = (input: Partial<McpDeployStepsInput>) =>
      steps({ hasGateway: true, ...input }).filter(
        ({ key }) => key === McpDeployStepKey.GATEWAY,
      )[0];
    const item = (state: McpProgressState, message?: string) => ({ state, message });

    it('should fall back to the condition message when the objects are not readable', () => {
      const withoutDetails = gatewayStep({ deployment: waiting });
      expect(withoutDetails.children).toEqual([]);
      expect(withoutDetails.message).toBe('Waiting for gateway to accept HTTPRoute');

      const unreadable = gatewayStep({
        deployment: waiting,
        details: details([], {
          route: item(McpProgressState.UNKNOWN),
          registration: item(McpProgressState.PENDING),
        }),
      });
      expect(unreadable.children).toEqual([]);
    });

    it('should show the route in progress, then the registration', () => {
      const input = (route: McpProgressState, registration: McpProgressState) => ({
        hasGateway: true,
        deployment: waiting,
        details: details([], { route: item(route), registration: item(registration, 'NotReady') }),
      });
      expect(
        children(
          input(McpProgressState.PENDING, McpProgressState.PENDING),
          McpDeployStepKey.GATEWAY,
        ),
      ).toEqual([
        ['Route created on the listener', IN_PROGRESS],
        ['Server added to the gateway', PENDING],
      ]);
      const routed = gatewayStep(input(McpProgressState.DONE, McpProgressState.PENDING));
      expect(routed.children.map((child) => child.status)).toEqual([DONE, IN_PROGRESS]);
      expect(routed.children[1].message).toBe('NotReady');
      expect(routed.message).toBeUndefined();
    });

    it('should show a route the listener rejected as failed', () => {
      const rejected = gatewayStep({
        deployment: waiting,
        details: details([], {
          route: item(McpProgressState.FAILED, 'NotAllowedByListeners'),
          registration: item(McpProgressState.PENDING),
        }),
      });
      expect(rejected.children.map((child) => child.status)).toEqual([FAILED, PENDING]);
      expect(rejected.children[0].message).toBe('NotAllowedByListeners');
    });

    it('should tick both once the gateway has registered the server', () => {
      expect(
        children(
          {
            hasGateway: true,
            deployment: deployment([ACCEPTED_TRUE, condition(GATEWAY_REGISTERED, TRUE)], {
              gateway: GATEWAY,
            }),
          },
          McpDeployStepKey.GATEWAY,
        ),
      ).toEqual([
        ['Route created on the listener', DONE],
        ['Server added to the gateway', DONE],
      ]);
    });
  });

  describe('server start sub-steps', () => {
    const starting = deployment([ACCEPTED_TRUE, condition(AVAILABLE, FALSE)]);
    const readyChildren = (input: Partial<McpDeployStepsInput>) =>
      children({ deployment: starting, ...input }, McpDeployStepKey.READY);
    const readyStep = (input: Partial<McpDeployStepsInput>) =>
      steps({ deployment: starting, ...input }).filter(
        ({ key }) => key === McpDeployStepKey.READY,
      )[0];

    it('should show nothing while the events cannot be read', () => {
      expect(readyChildren({})).toEqual([]);
      expect(readyChildren({ details: { eventsReadable: false, events: [] } })).toEqual([]);
    });

    it('should wait for the pod when there are no events yet', () => {
      expect(readyChildren({ details: details([]) })).toEqual([
        ['Pod created', IN_PROGRESS],
        ['Pod assigned to a node', PENDING],
        ['Image pulled', PENDING],
        ['Container started', PENDING],
        ['MCP handshake succeeded', PENDING],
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
        ['MCP handshake succeeded', PENDING],
      ]);
    });

    it('should treat earlier stages as done when a later one is', () => {
      expect(readyChildren({ details: details([event('Started')]) })).toEqual([
        ['Pod created', DONE],
        ['Pod assigned to a node', DONE],
        ['Image pulled', DONE],
        ['Container started', DONE],
        ['MCP handshake succeeded', IN_PROGRESS],
      ]);
    });

    it('should explain a pod that cannot be created', () => {
      const step = readyStep({
        details: details([
          event('FailedCreate', 'ReplicaSet', 'Warning', 'serviceaccount "mcp-viewer" not found'),
        ]),
      });
      expect(step.children[0]).toEqual({
        key: 'pod-created',
        label: 'Pod created',
        status: FAILED,
        message: 'serviceaccount "mcp-viewer" not found',
      });
      expect(step.children[1].status).toBe(PENDING);
    });

    it('should explain a pod that cannot be scheduled', () => {
      const step = readyStep({
        details: details([
          event('SuccessfulCreate', 'ReplicaSet'),
          event('FailedScheduling', 'Pod', 'Warning', '0/3 nodes are available'),
        ]),
      });
      expect(step.children.map((child) => child.status)).toEqual([
        DONE,
        FAILED,
        PENDING,
        PENDING,
        PENDING,
      ]);
      expect(step.children[1].message).toBe('0/3 nodes are available');
    });

    describe('an image that cannot be pulled', () => {
      // What Kubernetes records: each attempt logs Pulling, then a Failed warning; between
      // attempts it logs the back-off as a normal event and another Failed warning. Repeats
      // update the same four events, so only their times move.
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
      const pulledStage = (progress: McpDeploymentProgress, now: number) =>
        readyStep({ details: progress, now: T0 + now * 1000 }).children[2];
      const failed = {
        key: 'image-pulled',
        label: 'Pulling image',
        status: FAILED,
        message: cause,
      };

      it('should show the cause as a failure while it is backing off', () => {
        expect(pulledStage(pullFailure(40, 55), 56)).toEqual(failed);
      });

      it('should not take the back-off, a normal event, for progress', () => {
        // The back-off is the latest event, after both warnings.
        const progress = pullFailure(40, 55);
        progress.events.push(progress.events.splice(3, 1)[0]);
        expect(pulledStage(progress, 56)).toEqual(failed);
      });

      it('should stay failed when it has just started another attempt', () => {
        // Pulling was logged a second ago and nothing has failed again yet.
        const retrying = details([
          seen(event('Scheduled'), 0),
          seen(event('Failed', 'Pod', 'Warning', cause), 2, 41),
          seen(event('BackOff', 'Pod', 'Normal', 'Back-off pulling image "quay.io/x"'), 3, 59),
          seen(event('Failed', 'Pod', 'Warning', 'Error: ImagePullBackOff'), 3, 59),
          seen(event('Pulling'), 1, 60),
        ]);
        expect(pulledStage(retrying, 61)).toEqual(failed);
      });

      it('should go back to pulling when an attempt has run for a while without failing', () => {
        const retrying = details([
          seen(event('Scheduled'), 0),
          seen(event('Failed', 'Pod', 'Warning', cause), 2, 41),
          seen(event('BackOff', 'Pod', 'Normal', 'Back-off pulling image "quay.io/x"'), 3, 59),
          seen(event('Failed', 'Pod', 'Warning', 'Error: ImagePullBackOff'), 3, 59),
          seen(event('Pulling'), 1, 60),
        ]);
        expect(pulledStage(retrying, 60 + MCP_DEPLOY_PROGRESS_SETTLE / 1000)).toEqual({
          key: 'image-pulled',
          label: 'Pulling image',
          status: IN_PROGRESS,
          message: undefined,
        });
      });

      it('should not fail a long pull for one warning at the end of it', () => {
        // Pulling for 30 seconds, then a warning that first appeared 2 seconds ago.
        const slowPull = details([
          seen(event('Scheduled'), 0),
          seen(event('Pulling'), 1),
          seen(event('Failed', 'Pod', 'Warning', 'rpc error: connection reset'), 31),
        ]);
        expect(pulledStage(slowPull, 33)).toEqual({
          key: 'image-pulled',
          label: 'Pulling image',
          status: IN_PROGRESS,
          message: 'rpc error: connection reset',
        });
      });
    });

    it('should explain a container that keeps failing, ignoring earlier problems', () => {
      const step = readyStep({
        details: details([
          event('FailedScheduling', 'Pod', 'Warning', 'no nodes'),
          event('Scheduled'),
          event('Failed', 'Pod', 'Warning', 'Failed to pull image'),
          event('Pulled'),
          event('BackOff', 'Pod', 'Warning', 'Back-off restarting failed container'),
        ]),
      });
      expect(step.children.map((child) => child.status)).toEqual([
        DONE,
        DONE,
        DONE,
        FAILED,
        PENDING,
      ]);
      expect(step.children[3].message).toBe('Back-off restarting failed container');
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
        label: 'MCP handshake succeeded',
        status: FAILED,
        message: 'handshake timed out',
      });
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
      const step = readyStep({
        details: details([
          event('SuccessfulCreate', 'ReplicaSet'),
          event('Scheduled'),
          event(
            'FailedMount',
            'Pod',
            'Warning',
            'configmap "openshift-mcp-server-config" not found',
          ),
        ]),
      });
      expect(step.children.map((child) => child.status)).toEqual([
        DONE,
        DONE,
        FAILED,
        PENDING,
        PENDING,
      ]);
      expect(step.children[2].message).toBe('configmap "openshift-mcp-server-config" not found');
    });

    it('should explain a container that starts and then keeps crashing', () => {
      const step = readyStep({
        details: details([
          event('Scheduled'),
          event('Pulled'),
          event('Started'),
          event('BackOff', 'Pod', 'Warning', 'Back-off restarting failed container'),
        ]),
      });
      expect(step.children.map((child) => child.status)).toEqual([DONE, DONE, DONE, DONE, FAILED]);
      expect(step.children[4].message).toBe('Back-off restarting failed container');
    });

    it('should show a warning that needs no fix as a note, however long it lasts', () => {
      const step = readyStep({
        details: details([
          event('Started'),
          event('Unhealthy', 'Pod', 'Warning', 'Readiness probe failed'),
        ]),
      });
      expect(step.children[4].status).toBe(IN_PROGRESS);
      expect(step.children[4].message).toBe('Readiness probe failed');
    });

    it('should not call a stage failed until the pod has been stuck for a while', () => {
      const stuck = details([
        event('Scheduled'),
        event('FailedMount', 'Pod', 'Warning', 'configmap not found'),
      ]);
      // The warning is the second event, a second after the first.
      const sinceWarning = (ms: number) =>
        readyStep({ details: stuck, now: T0 + 1000 + ms }).children[2];

      expect(sinceWarning(MCP_DEPLOY_STUCK_GRACE - 1)).toEqual({
        key: 'image-pulled',
        label: 'Image pulled',
        status: IN_PROGRESS,
        message: 'configmap not found',
      });
      expect(sinceWarning(MCP_DEPLOY_STUCK_GRACE).status).toBe(FAILED);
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

    it('should measure a repeated problem from when it first appeared', () => {
      // The pod can't be created: the same warning is repeated, so its last time keeps moving.
      const neverCreated = (first: number, last: number) =>
        details([
          seen(event('FailedCreate', 'ReplicaSet', 'Warning', 'quota exceeded'), first, last),
        ]);
      const createdStage = (progress: McpDeploymentProgress, now: number) =>
        readyStep({ details: progress, now: T0 + now * 1000 }).children[0].status;

      expect(createdStage(neverCreated(0, 4), 5)).toBe(IN_PROGRESS);
      expect(createdStage(neverCreated(0, 19), 20)).toBe(FAILED);
    });

    it('should tell the time by the clock of the BFF that read the events', () => {
      const stuck = details([
        seen(event('Scheduled'), 0),
        seen(event('FailedMount', 'Pod', 'Warning', 'configmap not found'), 1),
      ]);
      const readAt = (seconds: number) => new Date(T0 + seconds * 1000).toISOString();
      // The browser's clock is far off in both cases and is not used.
      expect(
        readyStep({ details: { ...stuck, checkedAt: readAt(5) }, now: T0 + 3600_000 }).children[2]
          .status,
      ).toBe(IN_PROGRESS);
      expect(
        readyStep({ details: { ...stuck, checkedAt: readAt(30) }, now: T0 }).children[2].status,
      ).toBe(FAILED);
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
          hasGateway: true,
          deployment: deployment(
            [
              ACCEPTED_TRUE,
              condition(AVAILABLE, FALSE, 'Waiting for gateway to accept HTTPRoute'),
              condition(VERIFIED, TRUE),
              condition(GATEWAY_REGISTERED, UNKNOWN),
            ],
            { gateway: GATEWAY },
          ),
        }).map(([, s]) => s),
      ).toEqual([DONE, DONE, DONE, DONE, DONE]);
    });
  });
});

describe('getMcpDeployProgressPhase', () => {
  const phase = (
    conditions: McpDeploymentCondition[] | undefined,
    timedOut = false,
    hasGateway = false,
  ) => {
    const created = conditions ? deployment(conditions) : undefined;
    return getMcpDeployProgressPhase({ created, deployment: created, hasGateway, timedOut });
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

  it('should wait for the gateway when there is one', () => {
    expect(phase(RUNNING, false, true)).toBe(McpDeployProgressPhase.STARTING);
  });

  it('should be rejected when the operator refuses the configuration, before timed out', () => {
    const refused = [condition(ACCEPTED, FALSE, 'Secret "creds" not found')];
    expect(phase(refused)).toBe(McpDeployProgressPhase.REJECTED);
    expect(phase(refused, true)).toBe(McpDeployProgressPhase.REJECTED);
  });

  it('should be timed out when the wait ran out on a server that was accepted', () => {
    expect(phase([ACCEPTED_TRUE], true)).toBe(McpDeployProgressPhase.TIMED_OUT);
  });

  it('should go by the deployment as last read, not as created', () => {
    expect(
      getMcpDeployProgressPhase({
        created: deployment([ACCEPTED_TRUE]),
        deployment: deployment(RUNNING),
        hasGateway: false,
        timedOut: false,
      }),
    ).toBe(McpDeployProgressPhase.COMPLETE);
  });
});
