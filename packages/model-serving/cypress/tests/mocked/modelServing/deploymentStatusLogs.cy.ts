import { mockK8sResourceList } from '@odh-dashboard/k8s-core/__mocks__/mockK8sResourceList';
import { mockPodK8sResource } from '@odh-dashboard/k8s-core/__mocks__/mockPodK8sResource';
import { mockSelfSubjectAccessReview } from '@odh-dashboard/internal/__mocks__/mockSelfSubjectAccessReview';
import { deploymentStatusModal as modal } from '@odh-dashboard/cypress/cypress/pages/modelServing/deploymentStatusModal';
import { modelServingGlobal } from '@odh-dashboard/cypress/cypress/pages/modelServing';
import { mockKServeStatusModal } from './deploymentStatusModalMocks';

const applied = 'applied-current';
const fresh = 'new-current-output';
const previous = 'previous-output';
const interval = 2000;

const setup = (review: 'allow' | 'deny' | 'error' = 'allow') => {
  const { namespace, modelName } = mockKServeStatusModal();
  const root = `/api/k8s/api/v1/namespaces/${namespace}`;
  const pod = (name: string) => {
    const resource = mockPodK8sResource({
      name,
      namespace,
      labels: { 'serving.kserve.io/inferenceservice': modelName },
    });
    return {
      ...resource,
      apiVersion: 'v1',
      metadata: { ...resource.metadata, uid: `${name}-uid` },
      spec: {
        ...resource.spec,
        containers: [{ name: 'predictor' }, { name: 'sidecar' }],
        initContainers: [{ name: 'storage-initializer' }],
      },
    };
  };
  const podList = mockK8sResourceList([pod('primary'), pod('secondary')]);
  cy.intercept({ method: 'GET', pathname: `${root}/pods` }, podList);
  cy.intercept({ method: 'GET', pathname: `${root}/events` }, mockK8sResourceList([]));
  cy.intercept(
    { method: 'GET', pathname: `/api/k8s/apis/apps/v1/namespaces/${namespace}/deployments` },
    mockK8sResourceList([]),
  );
  cy.intercept(
    { method: 'GET', pathname: `/api/k8s/apis/apps/v1/namespaces/${namespace}/replicasets` },
    mockK8sResourceList([]),
  );
  let releaseReview: (() => void) | undefined;
  cy.intercept('POST', '/api/k8s/apis/authorization.k8s.io/v1/selfsubjectaccessreviews', (req) => {
    const attributes = req.body.spec?.resourceAttributes;
    if (attributes?.subresource !== 'log') {
      req.reply(mockSelfSubjectAccessReview({ allowed: true }));
      return;
    }
    expect(attributes).to.include({ namespace, resource: 'pods', verb: 'get', subresource: 'log' });
    if (review === 'error') {
      req.reply({ statusCode: 500, body: { kind: 'Status', status: 'Failure', code: 500 } });
      return;
    }
    if (review === 'deny') {
      return new Cypress.Promise<void>((resolve) => {
        releaseReview = () => {
          req.reply(mockSelfSubjectAccessReview({ allowed: false }));
          resolve();
        };
      });
    }
    return req.reply(mockSelfSubjectAccessReview({ allowed: true }));
  });
  return {
    namespace,
    modelName,
    releaseReview: () => {
      if (!releaseReview) throw new Error('Expected the log access request to be pending');
      releaseReview();
    },
  };
};

const logPath = (ns: string, pod = '*') => `/api/k8s/api/v1/namespaces/${ns}/pods/${pod}/log`;

const openModal = (namespace: string, modelName: string) => {
  modelServingGlobal.visit(namespace);
  modal.openDeploymentStatusModal(modelName).should('be.visible');
};

const selectPrimary = () => {
  modal.findDeploymentLogPod().click();
  modal.findDeploymentLogOption('primary-uid').click();
};

const selectPrevious = () => {
  modal.findDeploymentLogInstance().click();
  modal.findDeploymentLogOption('previous').click();
};

describe('Deployment status modal: Logs', () => {
  it('does not fetch a snapshot on Progress or with pending or denied log access', () => {
    const { namespace, modelName, releaseReview } = setup('deny');
    cy.intercept({ method: 'GET', pathname: logPath(namespace) }, applied).as('logs');
    openModal(namespace, modelName);
    cy.get('@logs.all').should('have.length', 0);
    modal.findDeploymentLogsTab().click();
    modal.findLoadingIndicator('Loading container logs').should('be.visible');
    cy.get('@logs.all').should('have.length', 0);
    cy.then(releaseReview);
    modal
      .findStatusMessage('Insufficient permissions to view container logs.')
      .should('be.visible');
    cy.get('@logs.all').should('have.length', 0);
  });

  it('distinguishes a failed log access review from denial', () => {
    const { namespace, modelName } = setup('error');
    cy.intercept({ method: 'GET', pathname: logPath(namespace) }, applied).as('logs');
    openModal(namespace, modelName);
    modal.findDeploymentLogsTab().click();
    modal
      .findStatusMessage('Could not check permission to view container logs.')
      .should('be.visible');
    cy.get('@logs.all').should('have.length', 0);
  });

  it('shows denial rather than log text when an authorized request gets HTTP 403', () => {
    const { namespace, modelName } = setup();
    cy.intercept(
      { method: 'GET', pathname: logPath(namespace) },
      { statusCode: 403, body: 'Forbidden response body' },
    ).as('logs');
    openModal(namespace, modelName);
    modal.findDeploymentLogsTab().click();
    cy.wait('@logs');
    modal
      .findStatusMessage('Insufficient permissions to view container logs.')
      .should('be.visible');
    modal.findDeploymentLogLine('Forbidden response body').should('not.exist');
  });

  it('targets the selected Pod and container and aborts the old request on selection change', () => {
    const { namespace, modelName } = setup();
    let priorSignal: AbortSignal | undefined;
    let settlement: string | undefined;
    cy.on('window:before:load', (win) => {
      const fetch = win.fetch.bind(win);
      cy.stub(win, 'fetch').callsFake((input: RequestInfo | URL, init?: RequestInit) => {
        const request = fetch(input, init);
        const url =
          typeof input === 'string' ? input : input instanceof win.Request ? input.url : input.href;
        if (
          url.includes('/pods/primary/log?') &&
          new URL(url, win.location.href).searchParams.get('previous') === 'true'
        ) {
          priorSignal = init?.signal ?? (input instanceof win.Request ? input.signal : undefined);
          void request.then(
            () => {
              settlement = 'resolved';
            },
            (error: unknown) => {
              settlement = error instanceof win.DOMException ? error.name : String(error);
            },
          );
        }
        return request;
      });
    });
    let releasePrevious: (() => void) | undefined;
    cy.intercept({ method: 'GET', pathname: logPath(namespace) }, (req) => {
      expect(req.query.tailLines).to.eq('500');
      if (req.query.previous === 'true') {
        expect(req.url).to.include(logPath(namespace, 'primary'));
        expect(req.query.container).to.eq('predictor');
        return new Cypress.Promise<void>((resolve) => {
          releasePrevious = () => {
            req.reply(previous);
            resolve();
          };
        });
      }
      expect(req.query).not.to.have.property('previous');
      if (req.query.container === 'storage-initializer') {
        return req.reply('init-output');
      }
      expect(req.query.container).to.eq('predictor');
      return req.reply(
        req.url.includes(logPath(namespace, 'secondary')) ? 'other-pod-output' : applied,
      );
    });
    openModal(namespace, modelName);
    modal.findDeploymentLogsTab().click();
    selectPrimary();
    modal.findDeploymentLogLine(applied).should('be.visible');
    selectPrevious();
    cy.wrap(null).should(() =>
      expect(releasePrevious, 'Previous request reached the intercept').to.be.a('function'),
    );
    modal.findDeploymentLogContainer().click();
    modal.findDeploymentLogOption('storage-initializer').click();
    modal.findDeploymentLogInstance().should('contain.text', 'Current');
    modal.findDeploymentLogLine('init-output').should('be.visible');
    cy.wrap(null).should(() => {
      expect(priorSignal?.aborted, 'Previous fetch signal').to.eq(true);
      expect(settlement, 'browser fetch settled before releasing the held reply').to.eq(
        'AbortError',
      );
    });
    cy.then(() => releasePrevious?.());
    modal.findDeploymentLogLine('init-output').should('be.visible');
    modal.findDeploymentLogLine(previous).should('not.exist');
    modal.findDeploymentLogPod().click();
    modal.findDeploymentLogOption('secondary-uid').click();
    modal.findDeploymentLogLine('other-pod-output').should('be.visible');
    modal.findDeploymentLogLine('init-output').should('not.exist');
  });

  it('downloads the applied snapshot until Refresh and does not probe Previous or Progress', () => {
    const { namespace, modelName } = setup();
    let next = applied;
    let requests = 0;
    cy.on('window:before:load', (win) => {
      Object.assign(win, { POLL_INTERVAL: interval });
    });
    cy.intercept({ method: 'GET', pathname: logPath(namespace) }, (req) => {
      requests += 1;
      req.reply(req.query.previous === 'true' ? previous : next);
    }).as('logs');
    openModal(namespace, modelName);
    cy.clock(Date.now(), ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout']);
    modal.findDeploymentLogsTab().click();
    selectPrimary();
    modal.findDeploymentLogLine(applied).should('be.visible');
    cy.wait('@logs').its('response.body').should('eq', applied);
    cy.then(() => {
      next = fresh;
    });
    cy.tick(interval);
    cy.wait('@logs').its('response.body').should('eq', fresh);
    cy.tick(500);
    modal.findDeploymentLogRefreshCue().should('be.visible');
    modal.findDeploymentLogLine(fresh).should('not.exist');
    let downloaded: Blob | undefined;
    let filename: string | undefined;
    cy.window().then((win) => {
      cy.stub(win.HTMLAnchorElement.prototype, 'click').callsFake(function captureDownload(
        this: HTMLAnchorElement,
      ) {
        filename = this.download;
      });
      cy.stub(win.URL, 'createObjectURL').callsFake((blob: Blob) => {
        downloaded = blob;
        return 'blob:mock-snapshot';
      });
    });
    modal.findDeploymentLogDownload().click();
    cy.then(() => {
      if (!downloaded) throw new Error('Expected download to create a snapshot Blob');
      expect(filename).to.match(/^primary-predictor-current-.*\.log$/);
      return downloaded.text().then((text) => expect(text).to.eq(applied));
    });
    modal.findDeploymentLogRefresh().click();
    modal.findDeploymentLogLine(fresh).should('be.visible');
    // PatternFly schedules both an exit delay and an animation for the tooltip.
    cy.tick(1000);
    modal.findDeploymentLogRefreshCue().should('not.exist');
    selectPrevious();
    modal.findDeploymentLogLine(previous).should('be.visible');
    cy.then(() => {
      const count = requests;
      cy.tick(interval * 3);
      cy.then(() => expect(requests).to.eq(count));
    });
    modal.findDeploymentLogInstance().click();
    modal.findDeploymentLogOption('current').click();
    modal.findDeploymentLogLine(fresh).should('be.visible');
    modal.findDeploymentProgressTab().click();
    cy.then(() => {
      const count = requests;
      cy.tick(interval * 3);
      cy.then(() => expect(requests).to.eq(count));
    });
  });
});
