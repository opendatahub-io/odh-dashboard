// eslint-disable-next-line @odh-dashboard/no-restricted-imports
import { StorageProvisioner } from '@odh-dashboard/internal/pages/storageClasses/storageEnums';
import { MetadataAnnotation } from '@odh-dashboard/k8s-core';
import { applyOpenShiftYaml, patchOpenShiftResource } from './baseCommands';
import type { SCReplacements, CommandLineResult } from '../../types';
import { replacePlaceholdersInYaml } from '../yaml_files';
import {
  buildDisabledStorageClassConfig,
  buildEnabledDefaultStorageClassConfig,
  getEnabledStorageClassNamesFromInfo,
  parseStorageClassConfig,
  resolveKeepEnabledStorageClassName,
  type ParsedStorageClassConfig,
  type StorageClassConfigSnapshot,
  type StorageClassSelectionInfo,
} from '../storageClassSelection';

export type { StorageClassConfigSnapshot } from '../storageClassSelection';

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
 * Get the metadata name of the Storage Class that should remain enabled.
 * Prefers a Dashboard default that is enabled; falls back to the OpenShift default.
 */
export const getDefaultEnabledStorageClass = (): Cypress.Chainable<string> =>
  getStorageClassSelectionInfo().then((classes) =>
    getOpenshiftDefaultStorageClass().then((openshiftDefaultResult) => {
      const keepName = resolveKeepEnabledStorageClassName(
        classes,
        openshiftDefaultResult.stdout.trim(),
      );
      if (!keepName) {
        throw new Error(
          'No Dashboard default+enabled storage class and no OpenShift default storage class found',
        );
      }
      cy.log(`Resolved keep-enabled storage class: ${keepName}`);
      return cy.wrap(keepName);
    }),
  );

const getStorageClassOdhConfigAnnotation = (scName: string): Cypress.Chainable<string> => {
  const command = `oc get storageclass ${scName} -o jsonpath='{.metadata.annotations.opendatahub\\.io/sc-config}'`;
  cy.log(`Executing command: ${command}`);
  return cy.exec(command, { failOnNonZeroExit: false }).then((result: Cypress.Exec) => {
    if (result.exitCode !== 0) {
      cy.log(`ERROR Getting ${scName} Storage Class Config
                stdout: ${result.stdout}
                stderr: ${result.stderr}`);
      throw new Error(`Command failed with code ${result.exitCode}`);
    }
    return result.stdout.trim();
  });
};

export const getStorageClassSelectionInfo = (): Cypress.Chainable<StorageClassSelectionInfo[]> =>
  getStorageClassNames().then((scNames: string[]) => {
    const validNames = scNames.filter((name) => name.trim() !== '');
    const infos: StorageClassSelectionInfo[] = [];

    const loadNext = (index: number): Cypress.Chainable<StorageClassSelectionInfo[]> => {
      if (index >= validNames.length) {
        return cy.wrap(infos);
      }
      const name = validNames[index];
      return getStorageClassOdhConfigAnnotation(name).then((raw) => {
        infos.push({ name, config: parseStorageClassConfig(raw) });
        return loadNext(index + 1);
      });
    };

    return loadNext(0);
  });

export const snapshotStorageClassConfigs = (): Cypress.Chainable<StorageClassConfigSnapshot[]> =>
  getStorageClassNames().then((scNames: string[]) => {
    const validNames = scNames.filter((name) => name.trim() !== '');
    const snapshots: StorageClassConfigSnapshot[] = [];

    const loadNext = (index: number): Cypress.Chainable<StorageClassConfigSnapshot[]> => {
      if (index >= validNames.length) {
        return cy.wrap(snapshots);
      }
      const name = validNames[index];
      return getStorageClassOdhConfigAnnotation(name).then((raw) => {
        snapshots.push({ name, odhConfigAnnotation: raw });
        return loadNext(index + 1);
      });
    };

    return loadNext(0);
  });

const patchStorageClassOdhConfig = (
  scName: string,
  config: ParsedStorageClassConfig,
): Cypress.Chainable<CommandLineResult> => {
  const patchContent = JSON.stringify({
    metadata: {
      annotations: {
        [MetadataAnnotation.OdhStorageClassConfig]: JSON.stringify(config),
      },
    },
  });
  return patchOpenShiftResource('storageclass', scName, patchContent);
};

export const restoreStorageClassConfigs = (
  snapshots: StorageClassConfigSnapshot[],
): Cypress.Chainable<null> => {
  const restoreNext = (index: number): Cypress.Chainable<null> => {
    if (index >= snapshots.length) {
      return cy.wrap(null);
    }

    const snapshot = snapshots[index];
    if (!snapshot.odhConfigAnnotation) {
      cy.log(`Restoring ${snapshot.name}: removing opendatahub.io/sc-config annotation`);
      return cy
        .exec(`oc annotate storageclass ${snapshot.name} opendatahub.io/sc-config- --overwrite`, {
          failOnNonZeroExit: false,
        })
        .then(() => restoreNext(index + 1));
    }

    cy.log(`Restoring ${snapshot.name}: writing prior opendatahub.io/sc-config`);
    const patchContent = JSON.stringify({
      metadata: {
        annotations: {
          [MetadataAnnotation.OdhStorageClassConfig]: snapshot.odhConfigAnnotation,
        },
      },
    });
    return patchOpenShiftResource('storageclass', snapshot.name, patchContent).then(() =>
      restoreNext(index + 1),
    );
  };

  return restoreNext(0);
};

export const getEnabledStorageClassNames = (): Cypress.Chainable<string[]> =>
  getStorageClassSelectionInfo().then((classes) => getEnabledStorageClassNamesFromInfo(classes));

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
  storageClassReplacements: SCReplacements,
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
 * Disables every storage class except the keep-enabled default (Dashboard default+enabled,
 * else OpenShift default). Temporarily disables leftover test SCs too (e.g. `-######` names)
 * so the Cluster Storage dropdown sees exactly one selectable class.
 *
 * For restore-safe usage, snapshot first, retain those snapshots for `after()`, then pass them
 * here so a mid-disable failure still has pre-mutation state to restore.
 *
 * @param existingSnapshots Optional pre-captured configs; skips a second cluster-wide snapshot
 * @returns Snapshots of prior `opendatahub.io/sc-config` values for restore
 */
export const disableNonDefaultStorageClasses = (
  existingSnapshots?: StorageClassConfigSnapshot[],
): Cypress.Chainable<StorageClassConfigSnapshot[]> => {
  let snapshots: StorageClassConfigSnapshot[] = existingSnapshots ?? [];
  let keepEnabledName: string;

  const withSnapshots = existingSnapshots
    ? cy.wrap(existingSnapshots)
    : snapshotStorageClassConfigs();

  return withSnapshots
    .then((captured) => {
      snapshots = captured;
      return getDefaultEnabledStorageClass();
    })
    .then((name: string) => {
      keepEnabledName = name;
      return getStorageClassSelectionInfo();
    })
    .then((classes: StorageClassSelectionInfo[]) => {
      const keepInfo = classes.find((sc) => sc.name === keepEnabledName);
      const others = classes.filter((sc) => sc.name !== keepEnabledName);

      const ensureKeepEnabled = (): Cypress.Chainable<null> => {
        if (keepInfo?.config?.isDefault && keepInfo.config.isEnabled) {
          return cy.wrap(null);
        }
        cy.log(
          `Ensuring ${keepEnabledName} is Dashboard default+enabled for the single-select assertion`,
        );
        return patchStorageClassOdhConfig(
          keepEnabledName,
          buildEnabledDefaultStorageClassConfig(keepEnabledName, keepInfo?.config ?? null),
        ).then(() => cy.wrap(null));
      };

      const disableNext = (index: number): Cypress.Chainable<null> => {
        if (index >= others.length) {
          return cy.wrap(null);
        }
        const sc = others[index];
        return patchStorageClassOdhConfig(
          sc.name,
          buildDisabledStorageClassConfig(sc.name, sc.config),
        ).then(() => disableNext(index + 1));
      };

      return ensureKeepEnabled().then(() => disableNext(0));
    })
    .then(() => snapshots);
};
