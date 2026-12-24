// eslint-disable-next-line @odh-dashboard/no-restricted-imports
import { StorageProvisioner } from '@odh-dashboard/internal/pages/storageClasses/storageEnums';
import { MetadataAnnotation } from '@odh-dashboard/k8s-core';
import { applyOpenShiftYaml, patchOpenShiftResource } from './baseCommands';
import type { SCReplacements, CommandLineResult } from '../../types';
import { replacePlaceholdersInYaml } from '../yaml_files';

/**
 * Create an Storage Class based on the storageClassReplacements config
 * @param storageClassReplacements Dictionary with the config values
 *      Dict Structure:
 *              storageClassReplacements = {
 *                  SC_NAME: <STORAGE CLASS NAME>,
 *                  SC_IS_DEFAULT: <STR CAST BOOL>,
 *                  SC_IS_ENABLED: <STR CAST BOOL>
 *               }
 * @param yamlFilePath
 */
export const createStorageClass = (
  storageClassReplacements: SCReplacements,
  yamlFilePath = 'resources/yaml/storage_class.yaml',
): Cypress.Chainable<CommandLineResult> =>
  cy.fixture(yamlFilePath).then((yamlContent) => {
    const modifiedYamlContent = replacePlaceholdersInYaml(yamlContent, storageClassReplacements);
    return applyOpenShiftYaml(modifiedYamlContent);
  });

/**
 * Delete an Storage Class given its name
 *
 * @param scName Storage Class name
 * @returns Result Object of the operation
 */
export const deleteStorageClass = (scName: string): Cypress.Chainable<CommandLineResult> => {
  const ocCommand = `oc delete storageclass ${scName} --ignore-not-found=true`;
  return cy.exec(ocCommand, { failOnNonZeroExit: false }).then((result) => {
    if (result.exitCode !== 0) {
      cy.log(`ERROR deleting ${scName} Storage Class
                stdout: ${result.stdout}
                stderr: ${result.stderr}`);
      throw new Error(`Command failed with code ${result.exitCode}`);
    }
    return result;
  });
};

/**
 * Get Storage Class Configuration
 *
 * @param scName Storage Class name
 * @returns Result Object of the operation
 */
export const getStorageClassConfig = (scName: string): Cypress.Chainable<CommandLineResult> => {
  const ocCommand = `oc get storageclass ${scName} -o jsonpath='{.metadata.annotations.opendatahub\\.io/sc-config}'`;
  cy.log(ocCommand);
  return cy.exec(ocCommand, { failOnNonZeroExit: false }).then((result) => {
    if (result.exitCode !== 0) {
      cy.log(`ERROR Getting ${scName} Storage Class Config
                stdout: ${result.stdout}
                stderr: ${result.stderr}`);
      throw new Error(`Command failed with code ${result.exitCode}`);
    }
    return result;
  });
};

/**
 * Get OpenShift default Storage Class
 *
 * @returns Result Object of the operation
 */
export const getOpenshiftDefaultStorageClass = (): Cypress.Chainable<CommandLineResult> => {
  const ocCommand = `oc get storageclass -o jsonpath='{.items[?(@.metadata.annotations.storageclass\\.kubernetes\\.io/is-default-class=="true")].metadata.name}'`;
  cy.log(ocCommand);
  return cy.exec(ocCommand, { failOnNonZeroExit: false }).then((result) => {
    if (result.exitCode !== 0) {
      cy.log(`ERROR Getting OpenShift Default Storage Class
                stdout: ${result.stdout}
                stderr: ${result.stderr}`);
      throw new Error(`Command failed with code ${result.exitCode}`);
    }
    return result;
  });
};

/**
 * Get all Storage Class names
 * @returns List of Storage Class names
 */
export const getStorageClassNames = (): Cypress.Chainable<string[]> => {
  const command = "oc get storageclass -o jsonpath='{.items[*].metadata.name}'";
  cy.log(`Executing command: ${command}`);
  return cy
    .exec(command, {
      failOnNonZeroExit: false,
    })
    .then((result: CommandLineResult) => {
      if (result.exitCode !== 0) {
        cy.log(`ERROR Getting Storage Class Names
                stdout: ${result.stdout}
                stderr: ${result.stderr}`);
        throw new Error(`Command failed with code ${result.exitCode}`);
      }
      return result.stdout.split(' ');
    });
};

/**
 * Get the display name of the default and enabled Storage Class
 * @returns The display name of the default and enabled storage class,
 *          or an error message if none is found
 */
export const getDefaultEnabledStorageClass = (): Cypress.Chainable<string> =>
  getStorageClassNames().then((scNames: string[]) => {
    const checkStorageClass = (index: number): Cypress.Chainable<string> => {
      if (index >= scNames.length) {
        return cy.wrap('No storage class found that is both default and enabled');
      }

      const command = `oc get storageclass ${scNames[index]} -o jsonpath='{.metadata.annotations.opendatahub\\.io/sc-config}'`;
      cy.log(`Executing command: ${command}`);
      return cy
        .exec(command, { failOnNonZeroExit: false })
        .then((result: Cypress.Exec) => {
          if (result.exitCode !== 0) {
            cy.log(`ERROR Getting ${scNames[index]} Storage Class Config
                    stdout: ${result.stdout}
                    stderr: ${result.stderr}`);
            throw new Error(`Command failed with code ${result.exitCode}`);
          }
          return result.stdout;
        })
        .then((config: string) =>
          cy.then(() => {
            try {
              const parsedConfig = JSON.parse(config);
              if (parsedConfig.isDefault && parsedConfig.isEnabled) {
                return parsedConfig.displayName;
              }
              return checkStorageClass(index + 1);
            } catch (error) {
              cy.log(
                `Error parsing config for ${scNames[index]}: ${
                  error instanceof Error ? error.toString() : 'unknown error'
                }`,
              );
              return checkStorageClass(index + 1);
            }
          }),
        );
    };

    return checkStorageClass(0);
  });

/**
 * Patch an Storage Class based on the storageClassReplacements config
 * @param storageClassReplacements Dictionary with the config values
 *      Dict Structure:
 *              storageClassReplacements = {
 *                  SC_NAME: <STORAGE CLASS NAME>,
 *                  SC_IS_DEFAULT: <STR CAST BOOL>,
 *                  SC_IS_ENABLED: <STR CAST BOOL>
 *               }
 * @param yamlFilePath
 */
export const updateStorageClass = (
  storageClassReplacements: Pick<SCReplacements, 'SC_NAME' | 'SC_IS_DEFAULT' | 'SC_IS_ENABLED'>,
): Cypress.Chainable<CommandLineResult> => {
  const resourceName = storageClassReplacements.SC_NAME;

  const patchContent = JSON.stringify({
    metadata: {
      annotations: {
        [MetadataAnnotation.OdhStorageClassConfig]: JSON.stringify({
          isDefault: storageClassReplacements.SC_IS_DEFAULT === 'true',
          isEnabled: storageClassReplacements.SC_IS_ENABLED === 'true',
          displayName: storageClassReplacements.SC_NAME,
          lastModified: new Date().toISOString(),
        }),
      },
    },
  });

  return patchOpenShiftResource('storageclass', resourceName, patchContent);
};

/**
 * Set a storage class as the OpenShift default by adding the
 * storageclass.kubernetes.io/is-default-class annotation.
 *
 * @param scName Storage Class name to set as default
 * @returns Result Object of the operation
 */
export const setOpenshiftDefaultStorageClass = (
  scName: string,
): Cypress.Chainable<CommandLineResult> => {
  const patchContent = JSON.stringify({
    metadata: {
      annotations: {
        'storageclass.kubernetes.io/is-default-class': 'true',
      },
    },
  });

  cy.log(`Setting ${scName} as the OpenShift default storage class`);
  return patchOpenShiftResource('storageclass', scName, patchContent);
};

/**
 * Ensure an OpenShift default storage class exists.
 * If no default exists, sets the first available storage class as the default.
 * If no storage classes exist at all, creates one and sets it as default.
 *
 * @returns The name of the OpenShift default storage class
 */
export const ensureOpenshiftDefaultStorageClass = (): Cypress.Chainable<string> =>
  getOpenshiftDefaultStorageClass().then((result) => {
    const existingDefault = result.stdout.trim();
    if (existingDefault) {
      cy.log(`OpenShift default storage class already exists: ${existingDefault}`);
      return cy.wrap(existingDefault);
    }

    // No default exists, get list of storage classes and set first one as default
    cy.log('No OpenShift default storage class found, checking for available storage classes...');
    return getStorageClassNames().then((scNames: string[]) => {
      // Filter out empty strings from the result
      const validScNames = scNames.filter((name) => name.trim() !== '');

      if (validScNames.length === 0) {
        // No storage classes exist - create one as the default
        cy.log('No storage classes in cluster - creating a default storage class for testing');
        const defaultScName = 'test-default-sc';
        const scReplacement: SCReplacements = {
          SC_NAME: defaultScName,
          SC_IS_DEFAULT: 'true',
          SC_IS_ENABLED: 'true',
          SC_ACCESS_MODE: JSON.stringify({ ReadWriteOnce: true }),
          SC_PROVISIONER: StorageProvisioner.CINDER_CSI,
        };
        return createStorageClass(scReplacement).then(() =>
          setOpenshiftDefaultStorageClass(defaultScName).then(() => {
            cy.log(`Created and set ${defaultScName} as the OpenShift default storage class`);
            return cy.wrap(defaultScName);
          }),
        );
      }

      const scToSetAsDefault = validScNames[0];
      return setOpenshiftDefaultStorageClass(scToSetAsDefault).then(() => {
        cy.log(`Set ${scToSetAsDefault} as the OpenShift default storage class`);
        return cy.wrap(scToSetAsDefault);
      });
    });
  });

/**
 * Disables all platform storage classes except for the default one.
 * Skips SCs created by other test specs (names ending in a 6-digit UUID
 * from generateTestUUID) to prevent cross-set contamination in parallel CI.
 *
 * @returns A Cypress.Chainable that resolves when all updates are complete
 */
export const disableNonDefaultStorageClasses = (): Cypress.Chainable<void> => {
  const testScPattern = /-\d{6}$/;
  let defaultSCName: string;

  return cy
    .wrap(null)
    .then(() => getDefaultEnabledStorageClass())
    .then((name: string) => {
      defaultSCName = name;
      return getStorageClassNames();
    })
    .then((scNames: string[]) => {
      const updatePromises = scNames.map((scName) => {
        if (scName !== defaultSCName && !testScPattern.test(scName)) {
          const scReplacements: SCReplacements = {
            SC_NAME: scName,
            SC_IS_DEFAULT: 'false',
            SC_IS_ENABLED: 'false',
            SC_ACCESS_MODE: JSON.stringify({ ReadWriteOnce: true }),
            SC_PROVISIONER: StorageProvisioner.CINDER_CSI,
          };
          return () => updateStorageClass(scReplacements);
        }
        return () => cy.wrap(null);
      });

      return updatePromises.reduce((chain, updateFn) => chain.then(updateFn), cy.wrap(null));
    })
    .then(
      () =>
        // This empty then() ensures the chain resolves to void
        undefined,
    ) as unknown as Cypress.Chainable<void>;
};
