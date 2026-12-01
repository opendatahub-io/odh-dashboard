import { execWithOutput } from './baseCommands';
import type { CommandLineResult } from '../../types';

type DSC = Record<string, unknown>;

type DashboardComponent = {
  standard?: {
    managementState?: string;
  };
  maasPortal?: Record<string, unknown>;
};

type DscResource = {
  metadata?: {
    name?: string;
    namespace?: string;
  };
  spec?: {
    components?: {
      dashboard?: DashboardComponent;
    };
  };
};

type DashboardResource = {
  status?: { maasPortalUrl?: string };
};

export type MaaSPortalDscSnapshot = {
  name: string;
  namespace?: string;
  standardManagementState?: string;
  maasPortal?: Record<string, unknown>;
};

const shellQuote = (value: string): string => `'${value.replace(/'/g, `'\\''`)}'`;

const dscResourceArgs = (dsc: MaaSPortalDscSnapshot): string =>
  `${shellQuote(dsc.name)}${dsc.namespace ? ` -n ${shellQuote(dsc.namespace)}` : ''}`;

const dashboardResource = 'dashboards.components.platform.opendatahub.io/default-dashboard';

/** Exec timeout for single oc reads and patches, longer than the 60 s Cypress default. */
const ocCommandTimeoutMs = 120_000;

/**
 * Makes oc give up on a stalled API request before the exec timeout above, so the stall
 * comes back as a nonzero exit with oc's message instead of a Cypress timeout.
 */
const ocRequestTimeoutFlag = '--request-timeout=100s';

export const getRequiredApplicationsNamespace = (): string => {
  const applicationsNamespace = Cypress.env('APPLICATIONS_NAMESPACE');
  if (
    typeof applicationsNamespace !== 'string' ||
    applicationsNamespace !== applicationsNamespace.trim() ||
    applicationsNamespace.length > 63 ||
    !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(applicationsNamespace)
  ) {
    throw new Error(
      'APPLICATIONS_NAMESPACE must be a valid Kubernetes namespace without surrounding whitespace',
    );
  }
  return applicationsNamespace;
};

/** A cluster step that resolves to an error message, or null when it succeeded. */
type ClusterStep = () => Cypress.Chainable<string | null>;

/** Run steps in order and stop at the first one that reports an error. */
const runUntilFirstError = (steps: ClusterStep[]): Cypress.Chainable<string | null> =>
  steps.reduce<Cypress.Chainable<string | null>>(
    (chain, step) => chain.then((error) => (error ? cy.wrap<string | null>(error) : step())),
    cy.wrap<string | null>(null),
  );

const failOnStepError = (error: string | null): Cypress.Chainable<null> => {
  if (error) {
    throw new Error(error);
  }
  return cy.wrap(null);
};

const ocWaitStep = (command: string, description: string): Cypress.Chainable<string | null> =>
  execWithOutput(command, 610).then((result) =>
    cy.wrap<string | null>(
      result.exitCode === 0 ? null : `${description}: ${result.stderr || result.stdout}`,
    ),
  );

const jsonPathWaitStep = (
  resource: string,
  jsonPath: string,
  expectedValue: string,
  description: string,
): Cypress.Chainable<string | null> =>
  ocWaitStep(
    `oc wait ${resource} --for=${shellQuote(
      `jsonpath=${jsonPath}=${expectedValue}`,
    )} --timeout=600s --output=name`,
    description,
  );

const waitForJsonPath = (
  resource: string,
  jsonPath: string,
  expectedValue: string,
  description: string,
): Cypress.Chainable<null> =>
  jsonPathWaitStep(resource, jsonPath, expectedValue, description).then(failOnStepError);

/**
 * Wait until the Dashboard operator has reconciled the current Dashboard spec.
 * Conditions such as Ready can still be True from before a spec change; the operator
 * writes status.observedGeneration together with the conditions of the same reconcile.
 */
const dashboardObservedGenerationStep = (): Cypress.Chainable<string | null> =>
  cy
    .exec(
      `oc get ${dashboardResource} ${ocRequestTimeoutFlag} -o jsonpath='{.metadata.generation}'`,
      {
        failOnNonZeroExit: false,
        timeout: ocCommandTimeoutMs,
      },
    )
    .then((result) => {
      const generation = result.stdout.trim();
      if (result.exitCode !== 0 || !/^\d+$/.test(generation)) {
        return cy.wrap<string | null>(
          `Unable to read the Dashboard generation: ${result.stderr || result.stdout}`,
        );
      }
      return jsonPathWaitStep(
        dashboardResource,
        '{.status.observedGeneration}',
        generation,
        `Dashboard operator did not reconcile generation ${generation}`,
      );
    });

type DeploymentNamesResult = { names: string[]; error?: string };

const listDeploymentNames = (
  applicationsNamespace: string,
): Cypress.Chainable<DeploymentNamesResult> =>
  cy
    .exec(`oc get deployment -n ${shellQuote(applicationsNamespace)} -o json`, {
      failOnNonZeroExit: false,
      timeout: ocCommandTimeoutMs,
    })
    .then((result) => {
      if (result.exitCode !== 0) {
        return cy.wrap<DeploymentNamesResult>({
          names: [],
          error: `Unable to list deployments: ${result.stderr || result.stdout}`,
        });
      }
      try {
        const deployments = JSON.parse(result.stdout) as {
          items?: Array<{ metadata?: { name?: string } }>;
        };
        return cy.wrap<DeploymentNamesResult>({
          names: (deployments.items ?? [])
            .map((deployment) => deployment.metadata?.name)
            .filter((name): name is string => Boolean(name)),
        });
      } catch (error) {
        return cy.wrap<DeploymentNamesResult>({
          names: [],
          error: `Unable to parse deployments: ${
            error instanceof Error ? error.message : String(error)
          }`,
        });
      }
    });

const getDeploymentNames = (applicationsNamespace: string): Cypress.Chainable<string[]> =>
  listDeploymentNames(applicationsNamespace).then(({ names, error }) => {
    if (error) {
      throw new Error(error);
    }
    return cy.wrap(names);
  });

const coreDashboardNames = (deploymentNames: string[]): string[] =>
  deploymentNames.filter((name) => name === 'odh-dashboard' || name === 'rhods-dashboard');

const waitForCoreDashboardDeploymentsRemoved = (
  applicationsNamespace: string,
): Cypress.Chainable<null> =>
  getDeploymentNames(applicationsNamespace).then((deploymentNames) =>
    coreDashboardNames(deploymentNames).reduce(
      (chain, deploymentName) =>
        chain.then(() =>
          execWithOutput(
            `oc wait deployment/${shellQuote(deploymentName)} -n ${shellQuote(
              applicationsNamespace,
            )} --for=delete --timeout=600s --output=name`,
            610,
          ).then((result) => {
            const output = result.stderr || result.stdout;
            if (result.exitCode !== 0 && !/not found/i.test(output)) {
              throw new Error(
                `Core Dashboard Deployment ${deploymentName} was not removed: ${output}`,
              );
            }
            return cy.wrap(null);
          }),
        ),
      cy.wrap(null),
    ),
  );

const coreDashboardDeploymentAvailableStep = (
  applicationsNamespace: string,
): Cypress.Chainable<string | null> =>
  listDeploymentNames(applicationsNamespace).then(({ names, error }) => {
    if (error) {
      return cy.wrap<string | null>(error);
    }
    const coreDeployments = coreDashboardNames(names);
    if (!coreDeployments.length) {
      return cy.wrap<string | null>(
        `Core Dashboard Deployment was not recreated in ${applicationsNamespace} during DSC restore`,
      );
    }
    return runUntilFirstError(
      coreDeployments.map(
        (deploymentName) => () =>
          ocWaitStep(
            `oc wait deployment/${shellQuote(deploymentName)} -n ${shellQuote(
              applicationsNamespace,
            )} --for=condition=Available --timeout=600s --output=name`,
            `Core Dashboard Deployment ${deploymentName} did not become Available`,
          ),
      ),
    );
  });

const getDSC = (): Cypress.Chainable<DSC | null> => {
  const ocCommand = 'oc get datasciencecluster -o json';
  cy.log(`Executing command: ${ocCommand}`);

  return cy
    .exec(ocCommand, { failOnNonZeroExit: false, timeout: ocCommandTimeoutMs })
    .then((result: CommandLineResult) => {
      if (result.exitCode !== 0 || !result.stdout) {
        cy.log('Failed to retrieve DSC or DSC not found.');
        return cy.wrap(null as DSC | null);
      }

      try {
        const dscList = JSON.parse(result.stdout);
        const dsc = (dscList.items?.[0] || dscList) as DSC;
        return cy.wrap(dsc as DSC | null);
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error);
        cy.log(`Error parsing DSC JSON: ${errorMessage}`);
        return cy.wrap(null as DSC | null);
      }
    });
};

const getDSCComponentState = (
  dsc: Record<string, unknown>,
  componentName: string,
): string | undefined => {
  const spec = dsc.spec as Record<string, unknown> | undefined;
  const components = spec?.components as Record<string, Record<string, unknown>> | undefined;
  return components?.[componentName]?.managementState as string | undefined;
};

/**
 * Check if Kueue is set to Unmanaged in the DataScienceCluster.
 * @returns A Cypress chainable that resolves to true if Kueue is Unmanaged, false otherwise.
 */
export const isKueueUnmanaged = (): Cypress.Chainable<boolean> =>
  getDSC().then((dsc) => {
    if (!dsc) {
      return cy.wrap(false);
    }

    const kueueManagementState = getDSCComponentState(dsc, 'kueue');
    const isUnmanaged = kueueManagementState === 'Unmanaged';

    if (isUnmanaged) {
      cy.log('Kueue is set to Unmanaged in the DSC.');
    } else {
      cy.log(
        `Kueue managementState is '${kueueManagementState || 'undefined'}', expected 'Unmanaged'.`,
      );
    }

    return cy.wrap(isUnmanaged);
  });

/**
 * Check if the Trainer component is set to Managed in the DataScienceCluster.
 * @returns A Cypress chainable that resolves to true if Trainer is Managed, false otherwise.
 */
export const isTrainerManaged = (): Cypress.Chainable<boolean> =>
  getDSC().then((dsc) => {
    if (!dsc) {
      return cy.wrap(false);
    }

    const trainerManagementState = getDSCComponentState(dsc, 'trainer');
    const isManaged = trainerManagementState === 'Managed';

    if (isManaged) {
      cy.log('Trainer is set to Managed in the DSC.');
    } else {
      cy.log(
        `Trainer managementState is '${
          trainerManagementState || 'undefined'
        }', expected 'Managed'.`,
      );
    }

    return cy.wrap(isManaged);
  });

/**
 * Name of the ConfigMap, in the applications namespace, that marks a cluster as a
 * dedicated portal-only E2E lane. Only the lane setup or a person creates it on purpose.
 */
export const MAAS_PORTAL_ONLY_LANE_MARKER = 'maas-portal-only-e2e-lane';

/**
 * Refuse to switch the DSC unless the cluster carries the portal-only lane marker,
 * so the cluster-wide change cannot run on a shared cluster by a flag alone.
 */
export const verifyMaaSPortalOnlyLaneMarker = (
  applicationsNamespace: string,
): Cypress.Chainable<null> =>
  cy
    .exec(
      `oc get configmap ${shellQuote(MAAS_PORTAL_ONLY_LANE_MARKER)} -n ${shellQuote(
        applicationsNamespace,
      )} -o name`,
      { failOnNonZeroExit: false, timeout: ocCommandTimeoutMs },
    )
    .then((result) => {
      if (result.exitCode !== 0) {
        throw new Error(
          `ENABLE_MAAS_PORTAL_ONLY_E2E is set, but ConfigMap ${MAAS_PORTAL_ONLY_LANE_MARKER} was not found in ${applicationsNamespace} (${(
            result.stderr || result.stdout
          ).trim()}). This spec switches the whole cluster to portal-only, so it runs only on a cluster marked as a dedicated portal-only lane; see "MaaS Portal portal-only E2E prerequisites" in packages/cypress/cypress/tests/e2e/README.md.`,
        );
      }
      cy.log(`Found portal-only lane marker ConfigMap ${MAAS_PORTAL_ONLY_LANE_MARKER}`);
      return cy.wrap(null);
    });

/**
 * Capture the DSC dashboard state before the portal-only switch.
 * Capture before patching so a patch whose result is lost can still be restored.
 */
export const captureMaaSPortalDscSnapshot = (): Cypress.Chainable<MaaSPortalDscSnapshot> =>
  getDSC().then((rawDsc) => {
    const dsc = rawDsc as DscResource | null;
    const dashboard = dsc?.spec?.components?.dashboard;
    const name = dsc?.metadata?.name;

    if (!dsc || !name || !dashboard?.standard) {
      throw new Error(
        'A DSC v3 resource with spec.components.dashboard.standard is required for the MaaS Portal E2E',
      );
    }

    const snapshot: MaaSPortalDscSnapshot = {
      name,
      namespace: dsc.metadata?.namespace,
      standardManagementState: dashboard.standard.managementState,
      maasPortal: dashboard.maasPortal,
    };
    cy.log(
      `Captured DSC ${name}: dashboard.standard.managementState=${
        snapshot.standardManagementState ?? 'unset'
      }, dashboard.maasPortal=${JSON.stringify(snapshot.maasPortal ?? null)}`,
    );
    return cy.wrap(snapshot);
  });

/**
 * Configure the real RHOAI DSC for the portal-only browser journey.
 * The caller must restore the returned snapshot in its cleanup hook.
 */
export const configureMaaSPortalOnly = (
  snapshot: MaaSPortalDscSnapshot,
): Cypress.Chainable<MaaSPortalDscSnapshot> => {
  const patch = {
    spec: {
      components: {
        dashboard: {
          standard: { managementState: 'Removed' },
          maasPortal: { managementState: 'Managed' },
        },
      },
    },
  };

  return cy
    .exec(
      `oc patch datasciencecluster ${dscResourceArgs(snapshot)} --type=merge -p ${shellQuote(
        JSON.stringify(patch),
      )}`,
      { failOnNonZeroExit: false },
    )
    .then((result) => {
      if (result.exitCode !== 0) {
        throw new Error(`Failed to configure portal-only DSC: ${result.stderr || result.stdout}`);
      }
      cy.log('Configured DSC with dashboard.standard=Removed and maasPortal=Managed');
      return cy.wrap(snapshot);
    });
};

/** Wait for the Dashboard operator to expose the portal-only state on a real cluster. */
export const waitForMaaSPortalOnlyInstall = (
  applicationsNamespace: string,
  snapshot: MaaSPortalDscSnapshot,
): Cypress.Chainable<string> =>
  waitForJsonPath(
    `datasciencecluster ${dscResourceArgs(snapshot)}`,
    '{.spec.components.dashboard.standard.managementState}',
    'Removed',
    'DataScienceCluster dashboard.standard managementState did not become Removed',
  )
    .then(() =>
      waitForJsonPath(
        `datasciencecluster ${dscResourceArgs(snapshot)}`,
        '{.spec.components.dashboard.maasPortal.managementState}',
        'Managed',
        'DataScienceCluster MaaS Portal managementState did not become Managed',
      ),
    )
    .then(() =>
      waitForJsonPath(
        dashboardResource,
        '{.spec.managementState}',
        'Removed',
        'Dashboard managementState did not become Removed',
      ),
    )
    .then(() =>
      waitForJsonPath(
        dashboardResource,
        '{.spec.maasPortal.managementState}',
        'Managed',
        'Dashboard MaaS Portal managementState did not become Managed',
      ),
    )
    .then(() => dashboardObservedGenerationStep().then(failOnStepError))
    .then(() => waitForCoreDashboardDeploymentsRemoved(applicationsNamespace))
    .then(() =>
      execWithOutput(
        `oc wait ${dashboardResource} --for=condition=MaaSPortalAvailable=true --timeout=600s --output=name`,
        610,
      ).then((result) => {
        if (result.exitCode !== 0) {
          throw new Error(
            `Dashboard did not report MaaSPortalAvailable: ${result.stderr || result.stdout}`,
          );
        }
        return cy.wrap(null);
      }),
    )
    .then(() =>
      cy
        .exec(`oc get ${dashboardResource} -o json`, {
          failOnNonZeroExit: true,
          timeout: ocCommandTimeoutMs,
        })
        .then((dashboardResult) => {
          const dashboard = JSON.parse(dashboardResult.stdout) as DashboardResource;
          const portalUrl = dashboard.status?.maasPortalUrl?.trim();
          if (!portalUrl) {
            throw new Error('Dashboard status.maasPortalUrl is empty');
          }
          return cy
            .exec(`oc get datasciencecluster ${dscResourceArgs(snapshot)} -o json`, {
              failOnNonZeroExit: true,
              timeout: ocCommandTimeoutMs,
            })
            .then((dscResult) => {
              const dsc = JSON.parse(dscResult.stdout) as DscResource;
              const dashboardSpec = dsc.spec?.components?.dashboard;
              const standardState = dashboardSpec?.standard?.managementState ?? 'unset';
              const portalManagementState = dashboardSpec?.maasPortal?.managementState;
              const portalState =
                typeof portalManagementState === 'string' ? portalManagementState : 'unset';
              if (standardState !== 'Removed' || portalState !== 'Managed') {
                throw new Error(
                  `DataScienceCluster does not reflect dashboard.standard=Removed and maasPortal=Managed (got standard=${standardState}, maasPortal=${portalState})`,
                );
              }
              return getDeploymentNames(applicationsNamespace).then((deploymentNames) => {
                if (coreDashboardNames(deploymentNames).length > 0) {
                  throw new Error(
                    `Core Dashboard Deployment(s) still exist in ${applicationsNamespace}`,
                  );
                }
                if (!deploymentNames.includes('maas-portal')) {
                  throw new Error(
                    `MaaS Portal Deployment is missing in ${applicationsNamespace}: expected maas-portal`,
                  );
                }
                cy.log('Verified portal-only install: no core Dashboard Deployment exists');
                return cy.wrap(portalUrl);
              });
            });
        }),
    );

/**
 * Restore the DSC state captured by captureMaaSPortalDscSnapshot.
 * Cluster failures do not throw: the chain resolves to an error message (or null), so the
 * caller can run its other cleanups first and fail afterwards.
 */
export const restoreDsc = (
  snapshot: MaaSPortalDscSnapshot,
  applicationsNamespace: string,
): Cypress.Chainable<string | null> => {
  const standardState = snapshot.standardManagementState;
  const portalManagementState = snapshot.maasPortal?.managementState;
  const patch = {
    spec: {
      components: {
        dashboard: {
          standard: { managementState: standardState ?? null },
          // A merge patch keeps fields it does not name, so clear a managementState the
          // captured maasPortal did not have instead of leaving the switch's Managed.
          maasPortal: snapshot.maasPortal
            ? { managementState: null, ...snapshot.maasPortal }
            : null,
        },
      },
    },
  };

  const steps: ClusterStep[] = [
    () =>
      execWithOutput(
        `oc patch datasciencecluster ${dscResourceArgs(
          snapshot,
        )} ${ocRequestTimeoutFlag} --type=merge -p ${shellQuote(JSON.stringify(patch))}`,
        ocCommandTimeoutMs / 1000,
      ).then((result) =>
        cy.wrap<string | null>(
          result.exitCode === 0
            ? null
            : `Failed to restore DSC after MaaS Portal E2E: ${result.stderr || result.stdout}`,
        ),
      ),
  ];
  if (standardState) {
    steps.push(() =>
      jsonPathWaitStep(
        dashboardResource,
        '{.spec.managementState}',
        standardState,
        'Dashboard standard managementState was not restored',
      ),
    );
  }
  if (typeof portalManagementState === 'string') {
    steps.push(() =>
      jsonPathWaitStep(
        dashboardResource,
        '{.spec.maasPortal.managementState}',
        portalManagementState,
        'Dashboard MaaS Portal managementState was not restored',
      ),
    );
  }
  // In portal-only mode Ready is already True, so first wait for the reconcile of the restored spec.
  steps.push(dashboardObservedGenerationStep);
  if (standardState === 'Managed') {
    steps.push(
      () =>
        ocWaitStep(
          `oc wait ${dashboardResource} --for=condition=Ready=true --timeout=600s --output=name`,
          'Dashboard did not become Ready after DSC restore',
        ),
      () => coreDashboardDeploymentAvailableStep(applicationsNamespace),
    );
  }

  return runUntilFirstError(steps).then((error) => {
    if (!error) {
      cy.log('Restored and reconciled the original DSC dashboard states');
    }
    return cy.wrap<string | null>(error);
  });
};
