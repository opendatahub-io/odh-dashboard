import { LDAP_CONTRIBUTOR_USER } from '../../../utils/e2eUsers';
import {
  provisionClusterStorageSCFeature,
  tearDownClusterStorageSCFeature,
} from '../../../utils/storageClass';
import { addClusterStorageModal, clusterStorage } from '../../../pages/clusterStorage';
import { projectDetails, projectListPage } from '../../../pages/projects';
import {
  deleteStorageClass,
  disableNonDefaultStorageClasses,
  ensureOpenshiftDefaultStorageClass,
  getEnabledStorageClassNames,
  restoreStorageClassConfigs,
  snapshotStorageClassConfigs,
  type StorageClassConfigSnapshot,
} from '../../../utils/oc_commands/storageClass';
import { retryableBefore } from '../../../utils/retryableHooks';
import { ensureAdminOcSession } from '../../../utils/oc_commands/baseCommands';

const dspName = 'qe-cluster-storage-sc-dsp';
const testDefaultScName = 'test-default-sc';

describe('Regular Users can make use of the Storage Classes in the Cluster Storage tab from Pipelines ', () => {
  let createdDefaultSc = false;
  let storageClassConfigSnapshots: StorageClassConfigSnapshot[] = [];

  retryableBefore(() => {
    // Ensure an OpenShift default storage class exists before running tests.
    // If no storage classes exist (e.g., disconnected environments), one will be created.
    ensureOpenshiftDefaultStorageClass().then((defaultSC) => {
      cy.log(`Using OpenShift default storage class: ${defaultSC}`);
      // Track if we created the default SC so we can clean it up
      if (defaultSC === testDefaultScName) {
        createdDefaultSc = true;
      }
    });

    provisionClusterStorageSCFeature(dspName, LDAP_CONTRIBUTOR_USER.USERNAME);
  });

  after(() => {
    ensureAdminOcSession();
    if (storageClassConfigSnapshots.length > 0) {
      restoreStorageClassConfigs(storageClassConfigSnapshots);
      storageClassConfigSnapshots = [];
    }
    tearDownClusterStorageSCFeature(dspName);

    // Clean up the default SC if we created it
    if (createdDefaultSc) {
      deleteStorageClass(testDefaultScName);
    }
  });

  it(
    'If all SC are disabled except one, the SC dropdown should be disabled',
    { tags: ['@Smoke', '@SmokeSet2', '@Dashboard', '@NonConcurrent', '@S390X'] },
    () => {
      // Authentication and navigation
      cy.visitWithLogin('/', LDAP_CONTRIBUTOR_USER);
      // Open the project
      cy.step(`Navigate to the Project list tab and search for ${dspName}`);
      projectListPage.navigate();
      projectListPage.filterProjectByName(dspName);
      projectListPage.findProjectLink(dspName).click();
      cy.step('Navigate to the Cluster Storage tab and disable all non-default storage classes');
      projectDetails.findSectionTab('cluster-storages').click();
      // Snapshot before mutate so after() can restore even if disable fails mid-way
      snapshotStorageClassConfigs()
        .then((snapshots) => {
          storageClassConfigSnapshots = snapshots;
          return disableNonDefaultStorageClasses(snapshots);
        })
        .then(() => getEnabledStorageClassNames())
        .then((enabledNames) => {
          expect(
            enabledNames,
            `expected exactly one enabled storage class before dropdown assert, got: ${enabledNames.join(
              ', ',
            )}`,
          ).to.have.length(1);

          clusterStorage.findAddClusterStorageButton().click();

          cy.step('Checking that Storage Classes Dropdown is disabled');
          addClusterStorageModal.findStorageClassSelect().find().should('be.disabled');
        });
    },
  );
});
