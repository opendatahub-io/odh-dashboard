import { getFeastS3Config, getS3CaBundle } from './feastS3';
import { runAutoragCleanupOcCommand } from './autoragCleanup';
import { maskSensitiveInfo } from '../maskSensitiveInfo';
import type { AWSS3Buckets } from '../../types';
import { AWS_BUCKETS } from '../s3Buckets';

const S3_CA_MOUNT_DIR = '/tmp/s3-ca';
const S3_CA_FILE = 'ca.pem';
const S3_CA_PATH = `${S3_CA_MOUNT_DIR}/${S3_CA_FILE}`;
const S3_CA_SECRET_KEY = 'AWS_CA_BUNDLE_PEM';

/** Pinned fallback image for clusters that can pull from the public registry. */
const DEFAULT_AWS_CLI_IMAGE =
  'amazon/aws-cli:2.27.50@sha256:48c3d4212e2f5b0e24bdc6af7708f9412ce65425a79575e0f78b8f8c0dcd70ab';

const K8S_DNS_LABEL = /^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/;

const assertK8sDnsLabel = (kind: string, value: string): void => {
  if (!K8S_DNS_LABEL.test(value) || value.length > 63) {
    throw new Error(`Invalid ${kind} for oc command`);
  }
};

const getAwsPipelines = (): AWSS3Buckets =>
  (Cypress.env('AWS_PIPELINES') as AWSS3Buckets | undefined) ?? AWS_BUCKETS;

const getAwsCliImage = (): string =>
  (Cypress.env('AWS_CLI_IMAGE') as string | undefined) || DEFAULT_AWS_CLI_IMAGE;

type AwsCliPodOptions = {
  namespace: string;
  podName: string;
  region: string;
  awsCliArgs: string[];
  failOnNonZeroExit?: boolean;
  timeout?: number;
};

/**
 * Run the AWS CLI in an ephemeral in-cluster pod.
 *
 * Credentials are mounted from a temporary Secret via `--overrides`
 * (`envFrom.secretRef`), so the `oc run` argv (and therefore Cypress `[EXEC]`
 * logs) never contain the keys.
 * The Secret is deleted after the pod exits, including when `oc run` fails.
 */
export const runAwsCliInCluster = ({
  namespace,
  podName,
  region,
  awsCliArgs,
  failOnNonZeroExit = false,
  timeout = 120000,
}: AwsCliPodOptions): Cypress.Chainable<Cypress.Exec> => {
  assertK8sDnsLabel('namespace', namespace);
  assertK8sDnsLabel('pod name', podName);

  const secretName = `${podName}-creds`;
  assertK8sDnsLabel('secret name', secretName);

  const buckets = getAwsPipelines();
  const awsCliImage = getAwsCliImage();
  const caBundle = getS3CaBundle();

  const secretStringData: Record<string, string> = {
    AWS_ACCESS_KEY_ID: buckets.AWS_ACCESS_KEY_ID,
    AWS_SECRET_ACCESS_KEY: buckets.AWS_SECRET_ACCESS_KEY,
    AWS_DEFAULT_REGION: region,
  };
  if (caBundle) {
    secretStringData[S3_CA_SECRET_KEY] = caBundle;
  }

  const secretManifest = JSON.stringify({
    apiVersion: 'v1',
    kind: 'Secret',
    metadata: {
      name: secretName,
      namespace,
    },
    stringData: secretStringData,
  });

  const applySecretManifest = (): Cypress.Chainable<Cypress.Exec | undefined> =>
    cy.task('createSecureTempFile', secretManifest, { log: false }).then((tempFileName) => {
      if (typeof tempFileName !== 'string') {
        return cy.wrap(undefined);
      }
      return runAutoragCleanupOcCommand(['apply', '-f', tempFileName], 60_000).then((result) =>
        cy.task('deleteSecureTempFile', tempFileName, { log: false }).then(() => result),
      );
    }) as unknown as Cypress.Chainable<Cypress.Exec | undefined>;

  const deleteCredentials = (): Cypress.Chainable<Cypress.Exec> =>
    runAutoragCleanupOcCommand(
      ['delete', 'secret', secretName, '-n', namespace, '--ignore-not-found'],
      30_000,
    );

  const finishCommand = (
    commandResult: Cypress.Exec,
    commandLabel: string,
  ): Cypress.Chainable<Cypress.Exec> =>
    deleteCredentials().then((credentialDeleteResult) => {
      const failures: string[] = [];
      if (commandResult.exitCode !== 0) {
        failures.push(`${commandLabel}: ${maskSensitiveInfo(commandResult.stderr)}`);
      }
      if (credentialDeleteResult.exitCode !== 0) {
        failures.push(
          `Failed to delete credentials Secret ${secretName}: ${maskSensitiveInfo(
            credentialDeleteResult.stderr,
          )}`,
        );
      }

      if (failures.length === 0) {
        return cy.wrap(commandResult, { log: false });
      }

      const result: Cypress.Exec = {
        exitCode:
          commandResult.exitCode !== 0
            ? commandResult.exitCode
            : credentialDeleteResult.exitCode || 1,
        stdout: commandResult.stdout,
        stderr: failures.join('\n'),
      };
      const message = failures.join(' ');
      if (failOnNonZeroExit) {
        throw new Error(message);
      }
      cy.log(`WARNING: ${message}`);
      return cy.wrap(result, { log: false });
    }) as unknown as Cypress.Chainable<Cypress.Exec>;

  const container: Record<string, unknown> = {
    name: podName,
    image: awsCliImage,
    args: awsCliArgs,
    envFrom: [{ secretRef: { name: secretName } }],
    securityContext: {
      runAsUser: 1001,
      runAsGroup: 1001,
      runAsNonRoot: true,
      allowPrivilegeEscalation: false,
      seccompProfile: { type: 'RuntimeDefault' },
      capabilities: { drop: ['ALL'] },
    },
  };
  if (caBundle) {
    container.env = [{ name: 'AWS_CA_BUNDLE', value: S3_CA_PATH }];
    container.volumeMounts = [{ name: 's3-ca', mountPath: S3_CA_MOUNT_DIR, readOnly: true }];
  }

  // `--overrides` replaces `spec.containers` wholesale, so it must carry image and args.
  const podOverrides = JSON.stringify({
    spec: {
      containers: [container],
      ...(caBundle
        ? {
            volumes: [
              {
                name: 's3-ca',
                secret: {
                  secretName,
                  items: [{ key: S3_CA_SECRET_KEY, path: S3_CA_FILE }],
                },
              },
            ],
          }
        : {}),
    },
  });

  return applySecretManifest().then((applyResult) => {
    // Keep credential cleanup in the chain even when apply fails: a partially-created Secret
    // must not survive, and the caller must retain a failed result for a later cleanup attempt.
    if (!applyResult || applyResult.exitCode !== 0) {
      const result: Cypress.Exec = applyResult ?? {
        exitCode: 1,
        stdout: '',
        stderr: 'Unable to create the temporary credentials Secret manifest.',
      };
      return finishCommand(result, `AWS CLI credentials Secret ${secretName} could not be applied`);
    }

    // The Node task converts child-process failures and timeouts into results so credential
    // cleanup and the remaining AutoRAG teardown stay on the Cypress command queue.
    return runAutoragCleanupOcCommand(
      [
        'run',
        podName,
        '-n',
        namespace,
        `--image=${awsCliImage}`,
        '--restart=Never',
        '--rm',
        '--attach',
        '--tty=false',
        `--overrides=${podOverrides}`,
      ],
      timeout,
    ).then((result) =>
      finishCommand(result, `AWS CLI pod ${podName} exited with code ${result.exitCode}`),
    );
  });
};

/**
 * Delete S3 objects whose keys match a given prefix pattern.
 *
 * Runs an ephemeral pod with the AWS CLI image to execute
 * `aws s3 rm --recursive`.  The pod is auto-removed via `--rm`.
 *
 * Best-effort — failures are logged but do not fail the test run so
 * that project cleanup can still proceed.
 *
 * Must be called **before** `deleteOpenShiftProject` because the pod
 * runs inside that namespace.
 *
 * @param namespace  Namespace to run the cleanup pod in
 * @param bucketKey  Which bucket config to use
 * @param prefix     S3 key prefix glob to delete (e.g. `*<uuid>*`)
 */
export const deleteS3TestFiles = (
  namespace: string,
  bucketKey: 'BUCKET_2' | 'BUCKET_3',
  prefix: string,
): void => {
  if (!/^[a-zA-Z0-9\-_*]+$/.test(prefix)) {
    throw new Error(
      `Invalid S3 prefix pattern: ${prefix}. Only alphanumeric, hyphens, asterisks, and underscores allowed.`,
    );
  }

  const bucketConfig = getAwsPipelines()[bucketKey];
  const podName = `s3-cleanup-${Date.now()}`;

  runAwsCliInCluster({
    namespace,
    podName,
    region: bucketConfig.REGION,
    awsCliArgs: [
      's3',
      'rm',
      `s3://${bucketConfig.NAME}/`,
      '--recursive',
      '--endpoint-url',
      bucketConfig.ENDPOINT,
      '--exclude',
      '*',
      '--include',
      prefix,
    ],
  });
};

const assertValidNamespace = (namespace: string): void => {
  if (!/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(namespace)) {
    throw new Error(
      `Invalid namespace: ${namespace}. Must be a valid DNS label (lowercase alphanumeric and hyphens).`,
    );
  }
};

const endpointArgs = (endpoint: string): string[] => (endpoint ? ['--endpoint-url', endpoint] : []);

/**
 * Prepares the S3 location for the namespace-scoped Feast registry.
 *
 * Path: `s3://<bucket>/feast-test/<namespace>/credit_scoring_local/`
 *
 * Uses `S3.BUCKET_1` from the test config. On disconnected clusters the pipeline
 * rewrites that endpoint (and `S3.AWS_CA_BUNDLE`) to the injected MinIO, so the
 * same AWS CLI pod targets MinIO without any test-side branching.
 *
 * Does not seed registry.pb — the FeatureStore CR (`feast.yaml`) creates the
 * registry object, and later test steps (e.g. saved dataset) write into it.
 *
 * Must run after the OpenShift project exists and before `createFeatureStoreCR`.
 *
 * @param namespace The test namespace (S3 path segment and pod namespace)
 */
export const createRegistryStep = (namespace: string): void => {
  assertValidNamespace(namespace);

  const config = getFeastS3Config();
  const podName = `feast-s3-create-${Date.now()}`;
  const prefixKey = `feast-test/${namespace}/credit_scoring_local/`;

  cy.step(`Create Feast registry folder: s3://${config.bucket}/${prefixKey}`);
  runAwsCliInCluster({
    namespace,
    podName,
    region: config.region,
    awsCliArgs: [
      's3api',
      'put-object',
      '--bucket',
      config.bucket,
      '--key',
      prefixKey,
      ...endpointArgs(config.endpoint),
    ],
    failOnNonZeroExit: true,
  }).then(() => {
    cy.log(`Created Feast registry folder s3://${config.bucket}/${prefixKey}`);
  });
};

/**
 * Delete the Feast registry files for a given test namespace from S3.
 *
 * Removes `feast-test/<namespace>/` recursively from BUCKET_1.
 * Must be called before `deleteOpenShiftProject` (pod runs in that namespace).
 *
 * @param namespace The test namespace (also used as the S3 path segment)
 */
export const deleteFeastRegistryFiles = (namespace: string): void => {
  assertValidNamespace(namespace);

  const buckets = getAwsPipelines();
  if (!buckets.BUCKET_1.NAME) {
    cy.log('Skipping Feast S3 cleanup: AWS_PIPELINES.BUCKET_1.NAME is empty');
    return;
  }
  const bucketConfig = buckets.BUCKET_1;

  const podName = `feast-s3-cleanup-${Date.now()}`;
  const s3Path = `s3://${bucketConfig.NAME}/feast-test/${namespace}/`;

  runAwsCliInCluster({
    namespace,
    podName,
    region: bucketConfig.REGION,
    awsCliArgs: ['s3', 'rm', s3Path, '--recursive', ...endpointArgs(bucketConfig.ENDPOINT)],
  });
};
