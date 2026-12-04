import { K8sStatus } from '@openshift/dynamic-plugin-sdk-utils';

export const isK8sStatus = (data: unknown): data is K8sStatus =>
  typeof data === 'object' && data !== null && 'kind' in data && data.kind === 'Status';

export class K8sStatusError extends Error {
  public statusObject: K8sStatus & { details?: { kind?: string } };

  constructor(statusObject: K8sStatus) {
    super(statusObject.message);

    this.statusObject = statusObject;
  }
}

/**
 * Recognizes a `K8sStatusError` by shape as well as by class. Module Federation can load this
 * file twice (once through the shared package root, once bundled behind a subpath such as
 * `./api/errorUtils`), and `instanceof` fails across the two copies.
 */
export const isK8sStatusError = (error: unknown): error is K8sStatusError =>
  error instanceof K8sStatusError ||
  (error instanceof Error && 'statusObject' in error && isK8sStatus(error.statusObject));
