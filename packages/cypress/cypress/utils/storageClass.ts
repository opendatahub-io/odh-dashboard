// eslint-disable-next-line @odh-dashboard/no-restricted-imports
import { StorageProvisioner } from '@odh-dashboard/internal/pages/storageClasses/storageEnums';
import {
  createStorageClass,
  deleteStorageClass,
  getStorageClassConfig,
  updateStorageClass,
} from './oc_commands/storageClass';
import { deleteOpenShiftProject, addUserToProject } from './oc_commands/project';
import { createCleanProject } from './projectChecker';
import type { CommandLineResult, StorageClassConfig, SCReplacements, SCAccessMode } from '../types';

/**
 * Provision (using oc) all necessary resources for the Storage Class testing feature
 * (Settings -> Storage Classes)
 *
 * @param scName Project Name
 * @param scAccessMode (Optional) Access Mode object in format of {"ReadWriteOnce":false}
 */
export const provisionStorageClassFeature = (
  scName: string,
  scAccessMode: SCAccessMode = { ReadWriteOnce: true },
): string[] => {
  const createdStorageClasses: string[] = [];

  //Provision a disabled non-default sc
  const scNameDisabledNonDefault = `${scName}-disabled-non-default`;
  let SCReplacement: SCReplacements = {
    SC_NAME: scNameDisabledNonDefault,
    SC_IS_DEFAULT: 'false',
    SC_IS_ENABLED: 'false',
    SC_ACCESS_MODE: JSON.stringify(scAccessMode),
    SC_PROVISIONER: StorageProvisioner.CINDER_CSI,
  };
  createStorageClass(SCReplacement);
  createdStorageClasses.push(scNameDisabledNonDefault);

  //Provision an enabled non-default sc
  const scNameEnabledNonDefault = `${scName}-enabled-non-default`;
  SCReplacement = {
    SC_NAME: scNameEnabledNonDefault,
    SC_IS_DEFAULT: 'false',
    SC_IS_ENABLED: 'true',
    SC_ACCESS_MODE: JSON.stringify(scAccessMode),
    SC_PROVISIONER: StorageProvisioner.CINDER_CSI,
  };
  createStorageClass(SCReplacement);
  createdStorageClasses.push(scNameEnabledNonDefault);

  //Provision an enabled non-default sc in order to set it as default
  const scNameEnabledToDefault = `${scName}-enabled-to-default`;
  SCReplacement = {
    SC_NAME: scNameEnabledToDefault,
    SC_IS_DEFAULT: 'false',
    SC_IS_ENABLED: 'true',
    SC_ACCESS_MODE: JSON.stringify(scAccessMode),
    SC_PROVISIONER: StorageProvisioner.CINDER_CSI,
  };
  createStorageClass(SCReplacement);
  createdStorageClasses.push(scNameEnabledToDefault);

  return createdStorageClasses;
};

/**
 * Provision (using oc) a storage class based on a given name, provisioner and access modes
 * @param scName Storage class name to create
 * @param provisioner Expected provisioner
 * @param scAccessMode Expected access mode
 */
export const provisionStorageClass = (
  scName: string,
  provisioner = StorageProvisioner.CINDER_CSI,
  scAccessMode: SCAccessMode = { ReadWriteOnce: true },
): string => {
  const SCReplacement: SCReplacements = {
    SC_NAME: scName,
    SC_IS_DEFAULT: 'false',
    SC_IS_ENABLED: 'true',
    SC_ACCESS_MODE: JSON.stringify(scAccessMode),
    SC_PROVISIONER: provisioner,
  };
  createStorageClass(SCReplacement);
  return scName;
};

/**
 * Ensure a pre-existing storage class is enabled in the dashboard (non-default).
 * Other specs may have disabled it, which leaves the storage class dropdown with a
 * single option and therefore disabled.
 *
 * @param scName Storage class name to enable
 */
export const enableExistingStorageClass = (scName: string): void => {
  updateStorageClass({
    SC_NAME: scName,
    SC_IS_DEFAULT: 'false',
    SC_IS_ENABLED: 'true',
    SC_ACCESS_MODE: JSON.stringify({ ReadWriteOnce: true }),
    SC_PROVISIONER: StorageProvisioner.CINDER_CSI,
  });
};

export const tearDownStorageClassFeature = (createdSC: string[]): void => {
  createdSC.forEach((scName) => {
    cy.log(`Deleting storage class: ${scName}`);
    deleteStorageClass(scName);
  });
};

/**
 * Provision (using oc) all necessary resources for the Storage Class testing feature
 * (DSProject Cluster Storage tab)
 *
 * @param scName Project Name
 */
export const provisionClusterStorageSCFeature = (projectName: string, userName: string): void => {
  // Provision a Project
  createCleanProject(projectName);
  addUserToProject(projectName, userName);
};

/**
 * Delete (using oc) all created resources for the Storage Class testing feature
 * (DSProject Cluster Storage tab)
 *
 * @param scName Project Name
 */
export const tearDownClusterStorageSCFeature = (projectName: string): void => {
  // Delete provisioned projectName
  deleteOpenShiftProject(projectName, { wait: false, ignoreNotFound: true });
};

/**
 * Provision a storage class with dual access modes (RWO and RWX)
 *
 * @param scName Storage class name to create
 * @param provisioner Storage provisioner to use (defaults to VSPHERE_VOLUME)
 * @returns The created storage class name
 */
export const provisionDualAccessStorageClass = (
  scName: string,
  provisioner = StorageProvisioner.VSPHERE_VOLUME,
): string => {
  const scDualAccess: SCAccessMode = {
    ReadWriteOnce: true,
    ReadWriteMany: true,
  };
  provisionStorageClass(scName, provisioner, scDualAccess);
  return scName;
};

/**
 * Provision a storage class with multiple access modes (RWO, RWX, ROX)
 *
 * @param scName Storage class name to create
 * @param provisioner Storage provisioner to use (defaults to AZURE_FILE)
 * @returns The created storage class name
 */
export const provisionMultiAccessStorageClass = (
  scName: string,
  provisioner = StorageProvisioner.AZURE_FILE,
): string => {
  const scMultiAccess: SCAccessMode = {
    ReadWriteOnce: true,
    ReadWriteMany: true,
    ReadOnlyMany: true,
  };
  provisionStorageClass(scName, provisioner, scMultiAccess);
  return scName;
};

/**
 * Provision storage classes with different access modes for cluster storage access mode testing
 *
 * @param storageClassNames Object containing names for each storage class to create
 * @returns Array of created storage class names
 */
export const provisionStorageClassesForAccessModeTests = (storageClassNames: {
  storageClassRWO: string;
  storageClassRWX: string;
  storageClassROX: string;
  storageClassRWOP: string;
  storageClassMultiAccess: string;
}): string[] => {
  const createdStorageClasses: string[] = [];

  // Provision ReadWriteOnce storage class
  const scRWO: SCAccessMode = {
    ReadWriteOnce: true,
    ReadWriteMany: false,
  };
  provisionStorageClass(
    storageClassNames.storageClassRWO,
    StorageProvisioner.VSPHERE_VOLUME,
    scRWO,
  );
  createdStorageClasses.push(storageClassNames.storageClassRWO);

  // Provision ReadWriteMany storage class
  const scRWX: SCAccessMode = {
    ReadWriteOnce: false,
    ReadWriteMany: true,
  };
  provisionStorageClass(storageClassNames.storageClassRWX, StorageProvisioner.BLOCK_CSI_IBM, scRWX);
  createdStorageClasses.push(storageClassNames.storageClassRWX);

  // Provision ReadOnlyMany storage class
  const scROX: SCAccessMode = {
    ReadWriteOnce: false,
    ReadWriteMany: false,
    ReadOnlyMany: true,
  };
  provisionStorageClass(storageClassNames.storageClassROX, StorageProvisioner.QUOBYTE, scROX);
  createdStorageClasses.push(storageClassNames.storageClassROX);

  // Provision ReadWriteOncePod storage class
  const scRWOP: SCAccessMode = {
    ReadOnlyMany: false,
    ReadWriteOncePod: true,
  };
  provisionStorageClass(storageClassNames.storageClassRWOP, StorageProvisioner.PD_CSI_GKE, scRWOP);
  createdStorageClasses.push(storageClassNames.storageClassRWOP);

  // Provision storage class with multiple access modes
  const scMultiAccess: SCAccessMode = {
    ReadWriteOnce: true,
    ReadWriteMany: true,
    ReadOnlyMany: true,
    ReadWriteOncePod: false,
  };
  provisionStorageClass(
    storageClassNames.storageClassMultiAccess,
    StorageProvisioner.AZURE_FILE,
    scMultiAccess,
  );
  createdStorageClasses.push(storageClassNames.storageClassMultiAccess);

  return createdStorageClasses;
};

/**
 * Parse Storage Class Configuration
 *
 * @param result Output from getStorageClassConfig
 * @returns StorageClassConfig object
 */
export const parseStorageClassConfig = (result: CommandLineResult): StorageClassConfig => {
  const rawConfig = JSON.parse(result.stdout);
  const config: StorageClassConfig = {
    isDefault: rawConfig.isDefault,
    isEnabled: rawConfig.isEnabled,
    displayName: rawConfig.displayName,
    description: rawConfig.description,
    accessModeSettings: rawConfig.accessModeSettings,
  };

  // If description is undefined, remove it from the final object
  if (config.description === undefined) {
    delete config.description;
  }

  return config;
};

/**
 * Verify Storage Class Configuration retrieving the info using OC
 *
 * @param scName - Storage Class to verify
 * @param expectedIsDefault (Optional) expected isDefault
 * @param expectedIsEnabled (Optional) expected isEnabled
 * @param expectedDisplayName (Optional) expected Display Name
 * @param expectedDescription (Optional) expected Description
 * @param expectedAccessModes (Optional) expected access modes
 */
export const verifyStorageClassConfig = (
  scName: string,
  expectedIsDefault?: boolean,
  expectedIsEnabled?: boolean,
  expectedDisplayName?: string,
  expectedDescription?: string,
  expectedAccessModes?: SCAccessMode,
): Cypress.Chainable<CommandLineResult> => {
  return getStorageClassConfig(scName).then((result) => {
    const config = parseStorageClassConfig(result);

    if (expectedIsDefault !== undefined) {
      cy.wrap(config.isDefault).should('equal', expectedIsDefault);
    }

    if (expectedIsEnabled !== undefined) {
      cy.wrap(config.isEnabled).should('equal', expectedIsEnabled);
    }

    if (expectedDisplayName !== undefined) {
      cy.wrap(config.displayName).should('equal', expectedDisplayName);
    }

    if (expectedDescription !== undefined) {
      if (expectedDescription === '') {
        cy.wrap(config.description).should('be.undefined');
      } else {
        cy.wrap(config.description).should('equal', expectedDescription);
      }
    }

    if (expectedAccessModes !== undefined) {
      cy.wrap(config.accessModeSettings).should('deep.equal', expectedAccessModes);
    }
    cy.log('Storage Class Config:', JSON.stringify(config));
    return cy.wrap(result);
  });
};
