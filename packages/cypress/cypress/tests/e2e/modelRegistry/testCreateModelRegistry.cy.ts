import { HTPASSWD_CLUSTER_ADMIN_USER } from '../../../utils/e2eUsers';
import {
  DatabaseType,
  FormFieldSelector,
  modelRegistrySettings,
} from '../../../pages/modelRegistrySettings';
import { retryableBeforeEach } from '../../../utils/retryableHooks';
import {
  checkDefaultDatabaseExists,
  checkModelRegistry,
  createAndVerifyDatabase,
  createAndVerifyPostgresDatabase,
  deleteModelRegistryDatabase,
  deletePostgresDatabase,
  ensureOperatorMemoryLimit,
  forceDeleteModelRegistry,
  waitForDefaultDatabase,
} from '../../../utils/oc_commands/modelRegistry';
import { ensureAdminOcSession } from '../../../utils/oc_commands/baseCommands';
import { loadModelRegistryFixture } from '../../../utils/dataLoader';
import { generateTestUUID } from '../../../utils/uuidGenerator';
import type { ModelRegistryTestData } from '../../../types';

describe('Verify a model registry can be created and deleted', () => {
  let testData: ModelRegistryTestData;
  let deploymentName: string;
  let registryName: string;
  const uuid = generateTestUUID();
  const sqlDbName = `mysql-db-registry-${uuid}`;
  const postgresDbName = `postgres-db-registry-${uuid}`;
  const postgresRegistryName = `postgres-registry-${uuid}`;
  const defaultDbName = `default-db-registry-${uuid}`;

  before(() => {
    cy.step('Load test data from fixture');
    loadModelRegistryFixture('e2e/modelRegistry/testModelRegistry.yaml').then((fixtureData) => {
      testData = fixtureData;
      registryName = `${testData.createRegistryName}-${uuid}`;
      deploymentName = testData.operatorDeploymentName;

      // ensure operator has optimal memory
      cy.step('Ensure operator has optimal memory for testing');
      ensureOperatorMemoryLimit(deploymentName).should('be.true');

      // Create and verify SQL database
      cy.step('Create and verify SQL database for model registry');
      createAndVerifyDatabase(sqlDbName).should('be.true');

      // Create and verify PostgreSQL database
      cy.step('Create and verify PostgreSQL database for model registry');
      createAndVerifyPostgresDatabase(postgresDbName).should('be.true');
    });
  });

  retryableBeforeEach(() => {
    cy.clearCookies();
    cy.clearLocalStorage();

    // Ensure oc targets the correct cluster before cleanup
    ensureAdminOcSession();

    // Force-cleanup: strip finalizers and remove leftover CRs that may be stuck
    // in Terminating state from a previous failed run, so the validating webhook
    // doesn't reject the create with "Duplicate value".
    forceDeleteModelRegistry(registryName);
    forceDeleteModelRegistry(postgresRegistryName);
    forceDeleteModelRegistry(defaultDbName);
  });

  it(
    'Creates a model registry with mysql database and then deletes it',
    {
      tags: ['@Dashboard', '@ModelRegistry', '@Smoke', '@SmokeSet4', '@S390X'],
    },
    () => {
      cy.step('Login as an Admin');
      cy.visitWithLogin('/', HTPASSWD_CLUSTER_ADMIN_USER);

      cy.step('Navigate to Model Registry Settings');
      modelRegistrySettings.visit();

      cy.step('Create a model registry with mysql database');
      modelRegistrySettings.findCreateButton().click();
      modelRegistrySettings.findFormField(FormFieldSelector.NAME).type(registryName);
      modelRegistrySettings.findDatabaseSourceExternalRadio().click();
      modelRegistrySettings.findFormField(FormFieldSelector.HOST).type(sqlDbName);
      modelRegistrySettings.findFormField(FormFieldSelector.USERNAME).type(testData.mysqlUsername);
      modelRegistrySettings
        .findFormField(FormFieldSelector.PASSWORD)
        .type(testData.databasePassword);
      modelRegistrySettings
        .findFormField(FormFieldSelector.DATABASE)
        .clear()
        .type(testData.defaultDatabaseName);
      modelRegistrySettings.findSubmitButton().click();

      cy.step('Verify it is available in the UI');
      modelRegistrySettings.findModelRegistryRow(registryName).should('exist');
      modelRegistrySettings
        .findModelRegistryRow(registryName)
        .contains(testData.statusAvailable, { timeout: 120000 })
        .should('be.visible');

      cy.step('Verify model registry is created on the backend');
      checkModelRegistry(registryName).should('be.true');

      cy.step('Delete the model registry');
      modelRegistrySettings
        .findModelRegistryRow(registryName)
        .findKebab()
        .should('be.visible')
        .click();
      modelRegistrySettings.findDeleteRegistryAction().click();
      modelRegistrySettings.findConfirmDeleteNameInput().type(registryName);
      modelRegistrySettings.findSubmitButton().click();

      cy.step('Verify model registry is removed from UI');
      cy.contains(registryName, { timeout: 60000 }).should('not.exist');

      cy.step('Verify model registry is removed from the backend');
      checkModelRegistry(registryName).should('be.false');
    },
  );

  it(
    'Creates a model registry with PostgreSQL database and then deletes it',
    {
      tags: ['@Dashboard', '@ModelRegistry', '@Smoke', '@SmokeSet4', '@S390X'],
    },
    () => {
      cy.step('Login as an Admin');
      cy.visitWithLogin('/', HTPASSWD_CLUSTER_ADMIN_USER);

      cy.step('Navigate to Model Registry Settings');
      modelRegistrySettings.visit();

      cy.step('Create a model registry with PostgreSQL database');
      modelRegistrySettings.findCreateButton().click();
      modelRegistrySettings.findFormField(FormFieldSelector.NAME).type(postgresRegistryName);
      modelRegistrySettings.findDatabaseSourceExternalRadio().click();
      modelRegistrySettings.selectDatabaseType(DatabaseType.POSTGRES);
      modelRegistrySettings.findFormField(FormFieldSelector.HOST).type(postgresDbName);
      modelRegistrySettings
        .findFormField(FormFieldSelector.PORT)
        .clear()
        .type(testData.defaultPostgresPort);
      modelRegistrySettings
        .findFormField(FormFieldSelector.USERNAME)
        .clear()
        .type(testData.postgresUsername);
      modelRegistrySettings
        .findFormField(FormFieldSelector.PASSWORD)
        .type(testData.databasePassword);
      modelRegistrySettings
        .findFormField(FormFieldSelector.DATABASE)
        .clear()
        .type(testData.defaultPostgresDatabaseName);
      modelRegistrySettings.findSubmitButton().click();

      cy.step('Verify it is available in the UI');
      modelRegistrySettings.findModelRegistryRow(postgresRegistryName).should('exist');
      modelRegistrySettings
        .findModelRegistryRow(postgresRegistryName)
        .contains(testData.statusAvailable, { timeout: 120000 })
        .should('be.visible');

      cy.step('Verify model registry is created on the backend');
      checkModelRegistry(postgresRegistryName).should('be.true');

      cy.step('Delete the model registry');
      modelRegistrySettings
        .findModelRegistryRow(postgresRegistryName)
        .findKebab()
        .should('be.visible')
        .click();
      modelRegistrySettings.findDeleteRegistryAction().click();
      modelRegistrySettings.findConfirmDeleteNameInput().type(postgresRegistryName);
      modelRegistrySettings.findSubmitButton().click();

      cy.step('Verify model registry is removed from UI');
      cy.contains(postgresRegistryName, { timeout: 60000 }).should('not.exist');

      cy.step('Verify model registry is removed from the backend');
      checkModelRegistry(postgresRegistryName).should('be.false');
    },
  );

  it(
    'Creates a model registry with default database and then deletes it',
    {
      tags: ['@Dashboard', '@ModelRegistry', '@Smoke', '@SmokeSet4', '@S390X'],
    },
    () => {
      cy.step('Login as an Admin');
      cy.visitWithLogin('/', HTPASSWD_CLUSTER_ADMIN_USER);

      cy.step('Navigate to Model Registry Settings');
      modelRegistrySettings.visit();

      cy.step('Create a model registry with default database');
      modelRegistrySettings.findCreateButton().click();
      modelRegistrySettings.findFormField(FormFieldSelector.NAME).type(defaultDbName);
      modelRegistrySettings.findDatabaseSourceDefaultRadio().click();
      modelRegistrySettings.findDefaultDatabaseAlert().should('be.visible');
      modelRegistrySettings.findSubmitButton().click();

      cy.step('Verify it is available in the UI');
      modelRegistrySettings.findModelRegistryRow(defaultDbName).should('exist');
      modelRegistrySettings
        .findModelRegistryRow(defaultDbName)
        .contains(testData.statusAvailable, { timeout: 300000 })
        .should('be.visible');

      cy.step('Verify model registry is created on the backend');
      checkModelRegistry(defaultDbName).should('be.true');

      cy.step('Verify the default database was created on the backend');
      waitForDefaultDatabase(defaultDbName).should('be.true');
      checkDefaultDatabaseExists(defaultDbName).should('be.true');

      cy.step('Delete the model registry with default database');
      modelRegistrySettings
        .findModelRegistryRow(defaultDbName)
        .findKebab()
        .should('be.visible')
        .click();
      modelRegistrySettings.findDeleteRegistryAction().click();
      modelRegistrySettings.findConfirmDeleteNameInput().type(defaultDbName);
      modelRegistrySettings.findSubmitButton().click();

      cy.step('Verify model registry is removed from UI');
      cy.contains(defaultDbName, { timeout: 60000 }).should('not.exist');

      cy.step('Verify model registry is removed from the backend');
      checkModelRegistry(defaultDbName).should('be.false');
    },
  );

  after(() => {
    cy.clearCookies();
    cy.clearLocalStorage();

    cy.step('Navigate away from model registry before cleanup');
    cy.visit('/');

    cy.step('Delete the model registry (MySQL external db)');
    forceDeleteModelRegistry(registryName);

    cy.step('Verify model registry (MySQL external db) is removed from the backend');
    checkModelRegistry(registryName).should('be.false');

    cy.step('Delete the MySQL database');
    deleteModelRegistryDatabase(sqlDbName).should('be.true');

    cy.step('Delete the model registry (PostgreSQL external db)');
    forceDeleteModelRegistry(postgresRegistryName);

    cy.step('Verify model registry (PostgreSQL external db) is removed from the backend');
    checkModelRegistry(postgresRegistryName).should('be.false');

    cy.step('Delete the PostgreSQL database');
    deletePostgresDatabase(postgresDbName).should('be.true');

    cy.step('Delete the model registry (default db)');
    forceDeleteModelRegistry(defaultDbName);

    cy.step('Verify model registry (default db) is removed from the backend');
    checkModelRegistry(defaultDbName).should('be.false');
  });
});
