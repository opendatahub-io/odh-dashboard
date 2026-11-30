import { K8sStatusError } from '@odh-dashboard/k8s-core';
import {
  classifyDeploymentErrors,
  getForbiddenPlatformErrors,
  getPlatformDisplayName,
} from '../GlobalDeploymentsView';

const makeDeployment = (platform: string) => ({ modelServingPlatformId: platform });

const forbiddenError = () =>
  new K8sStatusError({
    kind: 'Status',
    apiVersion: 'v1',
    status: 'Failure',
    message: 'forbidden',
    reason: 'Forbidden',
    code: 403,
  });

const forbiddenMessageError = () => new Error('somewhere: something was Forbidden for user');

describe('getPlatformDisplayName', () => {
  it('maps known platform ids to display names', () => {
    expect(getPlatformDisplayName('kserve')).toBe('KServe');
    expect(getPlatformDisplayName('llmd-serving')).toBe('LLM-d');
  });

  it('falls back to the raw id for unknown platforms', () => {
    expect(getPlatformDisplayName('nvidia-nim')).toBe('nvidia-nim');
  });
});

describe('getForbiddenPlatformErrors', () => {
  it('lists the underlying error messages for the forbidden platforms, prefixed by display name', () => {
    const errors = getForbiddenPlatformErrors(
      { kserve: [forbiddenError()], 'llmd-serving': [new Error('boom')] },
      ['kserve'],
    );
    expect(errors).toEqual(['KServe: forbidden']);
  });

  it('returns nothing for forbidden platforms without errors', () => {
    expect(getForbiddenPlatformErrors({ kserve: [] }, ['kserve'])).toEqual([]);
    expect(getForbiddenPlatformErrors(undefined, [])).toEqual([]);
  });
});

describe('classifyDeploymentErrors', () => {
  it('returns no forbidden platforms while deployments are loading', () => {
    const result = classifyDeploymentErrors(
      { kserve: [forbiddenError()] },
      [makeDeployment('kserve')],
      false,
    );
    expect(result.forbiddenPlatforms).toEqual([]);
    expect(result.partialForbiddenPlatforms).toEqual([]);
    expect(result.pageErrors).toEqual([]);
  });

  it('classifies a forbidden platform with no rendered deployments as unavailable', () => {
    const result = classifyDeploymentErrors(
      { kserve: [forbiddenError()], 'llmd-serving': [] },
      [makeDeployment('llmd-serving')],
      true,
    );
    expect(result.forbiddenPlatforms).toEqual(['kserve']);
    expect(result.partialForbiddenPlatforms).toEqual([]);
  });

  it('classifies a forbidden platform with rendered deployments as partial', () => {
    const result = classifyDeploymentErrors(
      { kserve: [forbiddenError()] },
      [makeDeployment('kserve')],
      true,
    );
    expect(result.forbiddenPlatforms).toEqual([]);
    expect(result.partialForbiddenPlatforms).toEqual(['kserve']);
  });

  it('routes non-forbidden errors to page errors, not degradation notices', () => {
    const networkError = new Error('connection refused');
    const result = classifyDeploymentErrors(
      { kserve: [networkError, forbiddenMessageError()] },
      [],
      true,
    );
    // A platform with mixed errors is a page error, not a degraded platform
    expect(result.pageErrors).toEqual([networkError, forbiddenMessageError()]);
    expect(result.forbiddenPlatforms).toEqual([]);
    expect(result.partialForbiddenPlatforms).toEqual([]);
  });

  it('recognizes permission denials via the word-boundary message fallback', () => {
    const result = classifyDeploymentErrors(
      { 'llmd-serving': [new Error('somewhere: something was Forbidden for user')] },
      [],
      true,
    );
    expect(result.forbiddenPlatforms).toEqual(['llmd-serving']);
  });

  it('does not classify a message where forbidden is only a substring of a larger word', () => {
    const result = classifyDeploymentErrors(
      { 'llmd-serving': [new Error('failed while reading unforbiddenindex.dat')] },
      [],
      true,
    );
    expect(result.forbiddenPlatforms).toEqual([]);
    expect(result.pageErrors).toHaveLength(1);
  });

  it('sorts page errors by message for stable alert ordering', () => {
    const b = new Error('b error');
    const a = new Error('a error');
    const result = classifyDeploymentErrors({ kserve: [b, a] }, [], true);
    expect(result.pageErrors.map((e) => e.message)).toEqual(['a error', 'b error']);
  });
});
