import { mockConnectionTypeConfigMap } from '@odh-dashboard/k8s-core/__mocks__/mockConnectionType';
import { mockDashboardConfig } from '@odh-dashboard/k8s-core/__mocks__/mockDashboardConfig';
import { mockK8sResourceList } from '@odh-dashboard/k8s-core/__mocks__/mockK8sResourceList';
import { mockSecretK8sResource } from '@odh-dashboard/k8s-core/__mocks__/mockSecretK8sResource';
import { SecretModel } from '@odh-dashboard/k8s-core/api/models';
import { initIntercepts } from './tabs/workbenchTestUtils';
import {
  attachConnectionModal,
  attachExistingStorageModal,
  createSpawnerPage,
  storageModal,
  workbenchPage,
} from '../../../pages/workbench';
import { hardwareProfileSection } from '../../../pages/components/HardwareProfileSection.ts';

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

    createSpawnerPage.findAddVariableButton().scrollIntoView().click();
    const envField = createSpawnerPage.getEnvironmentVariableTypeField(0);
    envField.selectEnvironmentVariableType('Secret');
    envField.selectEnvDataType('Existing connection');
    envField
      .findExistingSecretOption('test-secret')
      .should('be.visible')
      .then(expectOutsideSpawnerScroll)
      .click();

    const storageRow = createSpawnerPage.getStorageTable().getRowById(0);
    storageRow.findKebab().scrollIntoView().should('be.visible');
    storageRow.findKebabAction('Edit').should('be.visible').then(expectOutsideSpawnerScroll);
    storageRow.findKebab().click();
  });

  it('portals project-scoped selector menus outside the spawner scroll container', () => {
    initIntercepts({ isEmpty: true, disableProjectScoped: false });
    workbenchPage.visit('test-project');
    workbenchPage.findCreateButton().click();

    hardwareProfileSection.findHardwareProfileSearchSelector().scrollIntoView().click();
    hardwareProfileSection
      .getProjectScopedHardwareProfile()
      .find()
      .findByRole('menuitem', {
        name: 'Small Profile CPU: Default = 1 Cores, Max = 2 Cores; Memory: Default = 2 GiB, Max = 4 GiB',
        hidden: true,
      })
      .should('be.visible')
      .then(expectOutsideSpawnerScroll)
      .click();

    createSpawnerPage.findNotebookImageSearchSelector().scrollIntoView().click();
    createSpawnerPage
      .getProjectScopedNotebookImages()
      .find()
      .findByRole('menuitem', { name: /^Project-scoped test image/, hidden: true })
      .should('be.visible')
      .then(expectOutsideSpawnerScroll)
      .click();
  });

  it('keeps modal-based selectors usable and appended to their dialog', () => {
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

    createSpawnerPage.findCreateStorageButton().scrollIntoView().click();
    storageModal.find().should('be.visible');
    const storageClassSelect = storageModal.findStorageClassSelect();
    storageClassSelect.find().scrollIntoView().click();
    storageClassSelect
      .findStorageClassOption(/Test SC 1/)
      .should('be.visible')
      .then(expectInsideDialog)
      .click();
    storageModal.findCancelButton().click();

    createSpawnerPage.findAttachExistingStorageButton().scrollIntoView().click();
    attachExistingStorageModal.find().should('be.visible');
    attachExistingStorageModal.findPersistentStorageInput().click();
    attachExistingStorageModal
      .findPersistentStorageOption('Test Storage')
      .should('be.visible')
      .click();
    attachExistingStorageModal.findCancelButton().click();
  });
});
