import { mockK8sResourceList } from '@odh-dashboard/k8s-core/__mocks__/mockK8sResourceList';
import { mockSelfSubjectAccessReview } from '@odh-dashboard/internal/__mocks__/mockSelfSubjectAccessReview';
import { deploymentStatusModal as modal } from '@odh-dashboard/cypress/cypress/pages/modelServing/deploymentStatusModal';
import { modelServingGlobal } from '@odh-dashboard/cypress/cypress/pages/modelServing';
import { SelfSubjectAccessReviewModel } from '@odh-dashboard/cypress/cypress/utils/models';
import { getK8sWebSocketResourceURL } from '@odh-dashboard/cypress/cypress/utils/k8s';
import { mockKServeStatusModal } from './deploymentStatusModalMocks';

const eventModel = { apiVersion: 'v1', apiGroup: 'core', kind: 'Event', plural: 'events' };
const replicaSetModel = {
  apiVersion: 'v1',
  apiGroup: 'apps',
  kind: 'ReplicaSet',
  plural: 'replicasets',
};
const warningUid = 'quota-warning';
const quotaMessage = 'Predictor exceeded quota';

const event = (
  namespace: string,
  sourceUid: string,
  uid: string,
  message: string,
  type = 'Warning',
) => ({
  apiVersion: 'v1',
  kind: 'Event',
  metadata: { uid, name: uid, namespace, resourceVersion: '1462211' },
  involvedObject: { uid: sourceUid, kind: 'ReplicaSet', name: sourceUid, namespace },
  type,
  reason: 'FailedCreate',
  message,
  lastTimestamp: '2026-12-21T12:00:00Z',
});

const setup = (
  options: {
    review?: 'denied' | 'error';
    events?: 'empty' | 'populated' | 403 | 500;
    partial?: boolean;
  } = {},
) => {
  const { namespace, modelName, modelUid } = mockKServeStatusModal();
  const workloadLabel = { 'serving.kserve.io/inferenceservice': modelName };
  const replicaSet = (uid: string) => ({
    apiVersion: 'apps/v1',
    kind: 'ReplicaSet',
    metadata: {
      name: uid,
      uid,
      namespace,
      resourceVersion: '1462211',
      labels: workloadLabel,
      ownerReferences: [
        {
          apiVersion: 'serving.kserve.io/v1beta1',
          kind: 'InferenceService',
          name: modelName,
          uid: modelUid,
        },
      ],
    },
  });
  cy.intercept(
    { method: 'GET', pathname: `/api/k8s/apis/apps/v1/namespaces/${namespace}/deployments` },
    {
      body: mockK8sResourceList([]),
    },
  ).as('controllers');
  cy.intercept(
    { method: 'GET', pathname: `/api/k8s/apis/apps/v1/namespaces/${namespace}/replicasets` },
    options.partial
      ? { statusCode: 500, body: { kind: 'Status', status: 'Failure', code: 500 } }
      : { body: mockK8sResourceList([replicaSet('predictor-rs')]) },
  ).as('replicaSets');
  let pausedEvent: ReturnType<typeof event> | undefined;
  cy.intercept(
    { method: 'GET', pathname: `/api/k8s/api/v1/namespaces/${namespace}/events` },
    (req) => {
      const uid = String(req.query.fieldSelector).split('=')[1];
      if (!uid) throw new Error('Expected an Event request scoped by source UID');
      if (typeof options.events === 'number') {
        req.reply({
          statusCode: options.events,
          body: {
            kind: 'Status',
            apiVersion: 'v1',
            status: 'Failure',
            code: options.events,
            message: 'Events request failed',
          },
        });
        return;
      }
      req.reply(
        mockK8sResourceList(
          options.events === 'populated' && uid === (options.partial ? modelUid : 'predictor-rs')
            ? [
                event(namespace, uid, warningUid, quotaMessage),
                event(namespace, uid, 'normal-event', 'Predictor started', 'Normal'),
                ...(pausedEvent ? [pausedEvent] : []),
              ]
            : [],
        ),
      );
    },
  ).as('events');
  let releaseWatchReview: (() => void) | undefined;
  cy.interceptK8s(
    'POST',
    SelfSubjectAccessReviewModel,
    mockSelfSubjectAccessReview({ allowed: true }),
  );
  cy.intercept('POST', '/api/k8s/apis/authorization.k8s.io/v1/selfsubjectaccessreviews', (req) => {
    const attributes = req.body.spec?.resourceAttributes;
    if (attributes?.resource !== 'events') {
      req.reply(mockSelfSubjectAccessReview({ allowed: true }));
      return;
    }
    if (options.review === 'error') {
      req.reply({ statusCode: 500, body: { kind: 'Status', status: 'Failure', code: 500 } });
      return;
    }
    if (options.review === 'denied' && attributes.verb === 'watch') {
      return new Cypress.Promise<void>((resolve) => {
        releaseWatchReview = () => {
          req.reply(mockSelfSubjectAccessReview({ allowed: false }));
          resolve();
        };
      });
    }
    return req.reply(mockSelfSubjectAccessReview({ allowed: true }));
  });
  modelServingGlobal.visit(namespace);
  modal.openDeploymentStatusModal(modelName).should('be.visible');
  modal.findDeploymentEventsTab().click();
  return {
    namespace,
    workloadLabel,
    replicaSet,
    addPausedEvent: () => {
      pausedEvent = event(namespace, 'predictor-rs', 'paused-event', 'Created while paused');
    },
    releaseReview: () => {
      if (!releaseWatchReview) throw new Error('Expected a pending watch access review');
      releaseWatchReview();
    },
  };
};

const eventSocket = (namespace: string, uid: string) =>
  getK8sWebSocketResourceURL(eventModel, {
    ns: namespace,
    queryParams: { fieldSelector: `involvedObject.uid=${uid}` },
  });

describe('Deployment status modal: Events', () => {
  it('does not discover Event sources while watch permission is pending or denied', () => {
    const { releaseReview } = setup({ review: 'denied' });
    modal.findLoadingIndicator('Loading Events').should('exist');
    cy.get('@events.all').should('have.length', 0);
    cy.get('@replicaSets.all').should('have.length', 0);
    cy.then(releaseReview);
    modal.findStatusMessage('Insufficient permissions to view Events').should('be.visible');
    cy.get('@events.all').should('have.length', 0);
    cy.get('@controllers.all').should('have.length', 0);
    modal.findDeploymentProgressTab().click();
    modal.findDeploymentLogsTab().click();
    modal.findDeploymentLogPane().should('be.visible');
  });

  it('distinguishes a failed access review from denial', () => {
    setup({ review: 'error' });
    modal.findStatusMessage('Unable to check Event permissions').should('be.visible');
    cy.get('@events.all').should('have.length', 0);
  });

  it('reports an empty list without a fetch error', () => {
    setup();
    modal
      .findStatusMessage('No Events found yet. Events may appear as more resources are discovered.')
      .should('be.visible');
  });

  it('intersects search and severity, then recovers a row when search is cleared', () => {
    setup({ events: 'populated' });
    modal.findDeploymentEventRow(warningUid).should('be.visible');
    modal.findDeploymentEventSearch().type('started');
    modal.findDeploymentEventRow('normal-event').should('be.visible');
    modal.findDeploymentEventSeverity().click();
    modal.findDeploymentEventSeverityOption('Warning').click();
    modal.findStatusMessage('No matching Events').should('be.visible');
    modal.findDeploymentEventSearch().clear();
    modal.findDeploymentEventRow(warningUid).should('be.visible');
  });

  ([403, 500] as const).forEach((statusCode) => {
    it(`reports a failed Event request (${statusCode}) after an allowed access review`, () => {
      setup({ events: statusCode });
      modal
        .findStatusMessage(
          statusCode === 403 ? 'Insufficient permissions to view Events' : 'Unable to load Events',
        )
        .should('be.visible');
    });
  });

  it('preserves readable Events when ReplicaSet discovery fails', () => {
    setup({ partial: true, events: 'populated' });
    modal.findStatusMessage('Some Events may be missing').should('be.visible');
    modal
      .findStatusMessage('Could not load resources of these kinds: ReplicaSet.')
      .should('be.visible');
    modal.findDeploymentEventRow(warningUid).should('be.visible');
  });

  it('receives an Event for a newly discovered ReplicaSet over its UID-scoped watch', () => {
    const { namespace, workloadLabel, replicaSet } = setup({ events: 'populated' });
    modal.findDeploymentEventRow(warningUid).should('be.visible');
    const uid = 'replacement-rs';
    cy.wsSendWhenOpen(
      getK8sWebSocketResourceURL(replicaSetModel, {
        ns: namespace,
        queryParams: {
          labelSelector: Object.entries(workloadLabel)
            .map(([k, v]) => `${k}=${v}`)
            .join(','),
        },
      }),
      { type: 'ADDED', object: replicaSet(uid) },
    );
    cy.wsSendWhenOpen(eventSocket(namespace, uid), {
      type: 'ADDED',
      object: event(namespace, uid, 'rollout-event', 'New rollout warning'),
    });
    modal.findDeploymentEventRow('rollout-event').should('be.visible');
    cy.get('@events.all').should('have.length', 3);
    modal.findDeploymentEventSearch().type('rollout');
    modal.findDeploymentProgressTab().click();
    modal.findDeploymentEventsTab().click();
    modal.findDeploymentEventSearch().should('have.value', 'rollout');
  });

  it('keeps Events frozen while paused and catches up on resume', () => {
    const { namespace, addPausedEvent } = setup({ events: 'populated' });
    const socket = eventSocket(namespace, 'predictor-rs');
    const pausedEvent = event(namespace, 'predictor-rs', 'paused-event', 'Created while paused');
    modal.findDeploymentEventRow(warningUid).should('be.visible');
    cy.wsSendWhenOpen(socket, {
      type: 'ADDED',
      object: event(namespace, 'predictor-rs', 'before-pause', 'Delivered before pause'),
    });
    modal.findDeploymentEventRow('before-pause').should('be.visible');

    modal.findDeploymentEventAutoRefreshLabel().click();
    modal.findDeploymentEventAutoRefresh().should('not.be.checked');
    // The public provider does not retain watches, so pause closes the Event socket.
    cy.task('wsWaitForClosed', socket);
    cy.wsSend(socket, { type: 'ADDED', object: pausedEvent });
    cy.then(addPausedEvent);
    modal.findDeploymentEventRow('before-pause').should('be.visible');
    modal.findDeploymentEventRow('paused-event').should('not.exist');
    cy.get('@events.all').should('have.length', 2);
    modal.findDeploymentEventAutoRefreshLabel().click();
    modal.findDeploymentEventRow('paused-event').should('be.visible');
    cy.get('@events.all').should('have.length', 4);
  });
});
