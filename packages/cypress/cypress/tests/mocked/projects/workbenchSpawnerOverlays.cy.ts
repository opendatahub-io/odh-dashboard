import { mockConnectionTypeConfigMap } from '@odh-dashboard/k8s-core/__mocks__/mockConnectionType';
import { mockDashboardConfig } from '@odh-dashboard/k8s-core/__mocks__/mockDashboardConfig';
import { mockK8sResourceList } from '@odh-dashboard/k8s-core/__mocks__/mockK8sResourceList';
import { mockSecretK8sResource } from '@odh-dashboard/k8s-core/__mocks__/mockSecretK8sResource';
import { mockProjectK8sResource } from '@odh-dashboard/k8s-core/__mocks__/mockProjectK8sResource';
import { mockRouteK8sResource } from '@odh-dashboard/k8s-core/__mocks__/mockRouteK8sResource';
import { mockPVCK8sResource } from '@odh-dashboard/k8s-core/__mocks__/mockPVCK8sResource';
import { mockPodK8sResource } from '@odh-dashboard/k8s-core/__mocks__/mockPodK8sResource';
import { mockImageStreamK8sResource } from '@odh-dashboard/internal/__mocks__/mockImageStreamK8sResource';
import { mockNotebookK8sResource, mockStorageClassList } from '@odh-dashboard/internal/__mocks__';
import { mockHardwareProfile } from '@odh-dashboard/hardware-profiles/__mocks__/mockHardwareProfile';
import { mockDscStatus } from '@odh-dashboard/plugin-core/__mocks__/mockDscStatus';
import { DataScienceStackComponent } from '@odh-dashboard/plugin-core/areas';
import { SchedulingType } from '@odh-dashboard/k8s-core';
import { SecretModel, PodModel, LocalQueueModel } from '@odh-dashboard/k8s-core/api/models';
import { initIntercepts } from './tabs/workbenchTestUtils';
import { asProductAdminUser } from '../../../utils/mockUsers';
import {
  attachConnectionModal,
  createSpawnerPage,
  editSpawnerPage,
  workbenchPage,
} from '../../../pages/workbench';
import { hardwareProfileSection } from '../../../pages/components/HardwareProfileSection.ts';
import {
  HardwareProfileModel,
  ImageStreamModel,
  NotebookModel,
  ProjectModel,
  PVCModel,
  RouteModel,
  StorageClassModel,
} from '../../../utils/models';

const SPAWNER_SCROLL_CONTAINER = '#workbench-spawner-page';

const expectOutsideSpawnerScroll = ($el: JQuery<HTMLElement>): void => {
  expect(
    $el.closest(SPAWNER_SCROLL_CONTAINER),
    'overlay is portaled outside the spawner scroll container',
  ).to.have.length(0);
};

const expectInsideDialog = ($el: JQuery<HTMLElement>): void => {
  expect($el.closest('[role="dialog"]'), 'overlay stays inside its modal dialog').to.have.length(1);
};

describe('Workbench spawner overlays at a short viewport', () => {
  beforeEach(() => {
    cy.viewport(1280, 600);
  });

  it('portals page-level select menus outside the spawner scroll container', () => {
    initIntercepts({ isEmpty: true });
    workbenchPage.visit('test-project');
    workbenchPage.findCreateButton().click();

    createSpawnerPage
      .findNotebookImage('test-8')
      .should('be.visible')
      .then(expectOutsideSpawnerScroll)
      .click();

    createSpawnerPage.findNotebookImageVersionSelector().scrollIntoView().click();
    createSpawnerPage
      .findNotebookImageDropdown()
      .findImageVersionButton(
        '2024.2 (12345) Latest Software: Python v3.8 Build date: 6/30/2023, 3:07:36 PM UTC',
      )
      .should('be.visible')
      .then(expectOutsideSpawnerScroll)
      .click();

    hardwareProfileSection.findSelect().scrollIntoView().should('exist').click();
    hardwareProfileSection
      .findProfileOption(/Small Profile/)
      .should('be.visible')
      .then(expectOutsideSpawnerScroll)
      .click();
  });

  it('keeps the connections modal selector inside its dialog', () => {
    initIntercepts({ isEmpty: true });
    cy.interceptOdh('GET /api/config', mockDashboardConfig({}));
    cy.interceptOdh('GET /api/connection-types', [mockConnectionTypeConfigMap({})]);
    cy.interceptK8sList(
      { model: SecretModel, ns: 'test-project' },
      mockK8sResourceList([
        mockSecretK8sResource({ name: 'test1', displayName: 'test1' }),
        mockSecretK8sResource({ name: 'test2', displayName: 'test2' }),
      ]),
    );
    workbenchPage.visit('test-project');
    workbenchPage.findCreateButton().click();

    createSpawnerPage.findAttachConnectionButton().scrollIntoView().click();
    attachConnectionModal.shouldBeOpen();
    attachConnectionModal
      .findConnectionsCombobox()
      .findSelectOption('test1')
      .should('be.visible')
      .then(expectInsideDialog)
      .click();
    attachConnectionModal.clickAttachButton();
  });

  it('keeps usable form space when both footer alerts stack in edit mode', () => {
    cy.viewport(1280, 433);
    asProductAdminUser();

    const kueueProject = mockProjectK8sResource({ enableKueue: true });
    const kueueProfile = mockHardwareProfile({
      name: 'kueue-profile',
      displayName: 'Kueue Profile',
      schedulingType: SchedulingType.QUEUE,
      localQueueName: 'my-local-queue',
    });

    cy.interceptK8sList(
      { model: HardwareProfileModel, ns: 'opendatahub' },
      mockK8sResourceList([kueueProfile]),
    ).as('hardwareProfiles');
    cy.interceptK8sList(
      { model: HardwareProfileModel, ns: 'test-project' },
      mockK8sResourceList([]),
    );
    cy.interceptOdh(
      'GET /api/config',
      mockDashboardConfig({ disableKueue: false, disableProjectScoped: true }),
    );
    cy.interceptOdh(
      'GET /api/dsc/status',
      mockDscStatus({
        components: {
          [DataScienceStackComponent.WORKBENCHES]: { managementState: 'Managed' },
          [DataScienceStackComponent.KUEUE]: { managementState: 'Managed' },
        },
      }),
    );
    cy.interceptK8sList(ProjectModel, mockK8sResourceList([kueueProject]));
    cy.interceptK8s(ProjectModel, kueueProject);
    // Empty local queue list: the edit-mode profile keeps its missing-queue selection, so the
    // invalid-profile alert renders next to the restart notice for the running workbench.
    cy.interceptK8sList({ model: LocalQueueModel, ns: 'test-project' }, mockK8sResourceList([])).as(
      'getLocalQueues',
    );
    cy.interceptK8sList(StorageClassModel, mockStorageClassList());
    cy.interceptK8sList(PodModel, mockK8sResourceList([mockPodK8sResource({})]));
    cy.interceptK8sList(
      ImageStreamModel,
      mockK8sResourceList([mockImageStreamK8sResource({ namespace: 'opendatahub' })]),
    );
    cy.interceptK8s(RouteModel, mockRouteK8sResource({ notebookName: 'test-notebook' }));
    cy.interceptK8sList(
      { model: NotebookModel, ns: 'test-project' },
      mockK8sResourceList([
        mockNotebookK8sResource({
          displayName: 'Test Notebook',
          hardwareProfileName: 'kueue-profile',
          hardwareProfileNamespace: 'opendatahub',
        }),
      ]),
    );
    cy.interceptK8sList(SecretModel, mockK8sResourceList([mockSecretK8sResource({})]));
    cy.interceptK8sList(
      PVCModel,
      mockK8sResourceList([mockPVCK8sResource({ name: 'test-notebook' })]),
    );

    editSpawnerPage.visit('test-notebook');
    cy.wait('@hardwareProfiles');
    cy.wait('@getLocalQueues');

    editSpawnerPage.findLocalQueueMissingWarning().should('exist');
    cy.findByTestId('notebook-restart-alert').should('exist');

    // Both alerts stack above the actions in the footer; the form scroll region must keep
    // usable space instead of collapsing under the footer's natural height. The floor is
    // 25vh, which resolves slightly differently per platform — CI Linux settles at 93px
    // where macOS gets 108px — so the guard is the 0px collapse, well below either.
    cy.get(SPAWNER_SCROLL_CONTAINER).should(($el) => {
      expect($el[0].clientHeight, 'form scroll region keeps usable height').to.be.greaterThan(60);
    });

    // The action buttons must stay reachable by scrolling, as in the original page layout.
    editSpawnerPage.findSubmitButton().scrollIntoView().should('be.visible');
  });
});
