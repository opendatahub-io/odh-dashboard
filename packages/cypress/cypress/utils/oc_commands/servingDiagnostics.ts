/// <reference types="@cypress/grep" />

import {
  applyOpenShiftYaml,
  ensureAdminOcSession,
  execWithOutput,
  pollUntilSuccess,
} from './baseCommands';

type EventSource = { kind: string; apiVersion: string; name: string; uid?: string };
type QuotaWarning = { reason: string; source: EventSource };
type DiagnosticPod = EventSource & { uid: string; container: string };

// Unlike `oc new-project`, creating a namespace does not change the current CLI context.
export const createDiagnosticsProject = (project: string): Cypress.Chainable<Cypress.Exec> => {
  ensureAdminOcSession();
  cy.exec(`oc create namespace ${project}`);
  cy.exec(`oc wait namespace ${project} --for=jsonpath='{.status.phase}'=Active --timeout=30s`);
  return cy.exec(`oc label namespace ${project} opendatahub.io/dashboard=true`);
};

const deleteDiagnosticsProject = (project: string): Cypress.Chainable<Cypress.Exec> =>
  cy
    .exec(`oc delete namespace ${project} --wait=false --ignore-not-found`)
    .then(() =>
      pollUntilSuccess(
        `remaining=$(oc get namespace ${project} --ignore-not-found -o name) && test -z "$remaining"`,
        `namespace ${project} removed`,
        { maxAttempts: 45, pollIntervalMs: 4000 },
      ),
    );

export const findQuotaWarning = (project: string, model: string): Cypress.Chainable<QuotaWarning> =>
  pollUntilSuccess(
    `oc -n ${project} get rs,events,pods -o json | jq -ec --arg model ${model} '
      .items as $items
      | select(all($items[]; .kind != "Pod"))
      | $items[]
      | select(.kind == "ReplicaSet" and .metadata.labels["serving.kserve.io/inferenceservice"] == $model)
      | {kind, apiVersion, name: .metadata.name, uid: .metadata.uid} as $source
      | first($items[] | select(.kind == "Event" and .involvedObject.uid == $source.uid
        and .type == "Warning" and .reason == "FailedCreate" and (.message | contains("exceeded quota"))))
      | {reason, source: $source}'`,
    'owned ReplicaSet quota warning with no predictor Pods',
  ).then(({ stdout }) => JSON.parse(stdout) as QuotaWarning);

export const createDiagnosticEvent = (
  project: string,
  source: EventSource,
  marker: string,
): Cypress.Chainable<string> =>
  cy
    .exec(`oc -n ${project} get ${source.kind} ${source.name} -o jsonpath='{.metadata.uid}'`)
    .then(({ stdout }) => {
      const uid = stdout.trim();
      if (!uid || (source.uid && source.uid !== uid)) {
        throw new Error(`Event source ${source.kind}/${source.name} is missing or was replaced`);
      }
      const name = `${marker}-${globalThis.crypto.randomUUID().slice(0, 8)}`;
      const timestamp = new Date().toISOString();
      return applyOpenShiftYaml(
        JSON.stringify({
          apiVersion: 'v1',
          kind: 'Event',
          metadata: { name },
          involvedObject: {
            kind: source.kind,
            apiVersion: source.apiVersion,
            name: source.name,
            uid,
            namespace: project,
          },
          source: { component: 'dashboard-e2e' },
          type: 'Normal',
          reason: 'DashboardDiagnostics',
          message: marker,
          firstTimestamp: timestamp,
          lastTimestamp: timestamp,
        }),
        project,
      )
        .its('exitCode')
        .should('eq', 0)
        .then(() =>
          execWithOutput(`oc -n ${project} get event ${name} -o jsonpath='{.metadata.uid}'`).then(
            ({ stdout: eventOutput, exitCode }) => {
              const eventUid = eventOutput.trim();
              expect(exitCode, `read Event ${name}`).to.eq(0);
              expect(eventUid.length, 'created Event UID length').to.be.greaterThan(0);
              return eventUid;
            },
          ),
        );
    });

export const waitForDiagnosticPod = (
  project: string,
  selector: string,
  restartCount?: number,
): Cypress.Chainable<DiagnosticPod> =>
  pollUntilSuccess(
    `oc -n ${project} get pod -l '${selector}' -o json | jq -ec --argjson restarts ${
      restartCount ?? 'null'
    } '
      first(.items[] | select(.metadata.deletionTimestamp == null
        and any(.status.conditions[]?; .type == "Ready" and .status == "True")
        and ($restarts == null or .status.containerStatuses[0].restartCount == $restarts)))
      | {kind, apiVersion, name: .metadata.name, uid: .metadata.uid, container: .spec.containers[0].name}'`,
    `ready diagnostics Pod (${selector}${
      restartCount === undefined ? '' : `, ${restartCount} restarts`
    })`,
    { maxAttempts: 50, pollIntervalMs: 3000 },
  ).then(({ stdout }) => JSON.parse(stdout) as DiagnosticPod);

export const triggerDiagnosticLog = (
  project: string,
  { name, container }: DiagnosticPod,
  marker: string,
): Cypress.Chainable<Cypress.Exec> => {
  if (!/^diagnostics-fresh-[a-f0-9]{8}$/.test(marker)) {
    throw new Error('Expected a diagnostics log marker with an eight-digit hex suffix');
  }
  return cy.exec(`oc -n ${project} exec ${name} -c ${container} -- touch /state/${marker}`);
};

export const readDiagnosticLogs = (
  project: string,
  { name, container }: DiagnosticPod,
  previous = false,
): Cypress.Chainable<string> =>
  cy
    .exec(
      `oc -n ${project} logs ${name} -c ${container} --tail=500${previous ? ' --previous' : ''}`,
    )
    .then(({ stdout }) => stdout);

export const deleteDiagnosticDeployment = (
  project: string,
  kind: 'inferenceservice' | 'llmisvc',
  model: string,
): Cypress.Chainable<Cypress.Exec> => {
  ensureAdminOcSession();
  return cy
    .exec(`oc -n ${project} delete ${kind} ${model} --ignore-not-found --timeout=90s`, {
      timeout: 95_000,
      failOnNonZeroExit: false,
    })
    .then((deploymentRemoval) =>
      deleteDiagnosticsProject(project).then((projectRemoval) => {
        expect(deploymentRemoval.exitCode, deploymentRemoval.stderr).to.eq(0);
        return kind === 'llmisvc'
          ? pollUntilSuccess(
              `bindings=$(oc get clusterrolebindings -o json) && printf '%s' "$bindings" | jq -e --arg project ${project} '
                all(.items[].subjects[]?; .kind != "ServiceAccount" or .namespace != $project)'`,
              `no cluster bindings for ServiceAccounts in ${project}`,
              { maxAttempts: 15, pollIntervalMs: 2000 },
            )
          : cy.wrap(projectRemoval, { log: false });
      }),
    );
};
