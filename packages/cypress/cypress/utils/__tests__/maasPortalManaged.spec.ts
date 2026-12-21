import { beforeAll, describe, expect as assert, it, jest } from '@jest/globals';
import type * as Dsc from '../oc_commands/dsc';

let isMaaSPortalManaged: typeof Dsc.isMaaSPortalManaged;

const unknownStateError = 'so the MaaS Portal state is unknown';

const setupCypress = (stdout: string, exitCode = 0) => {
  Object.assign(globalThis, {
    cy: {
      exec: jest.fn(() => Promise.resolve({ stdout, stderr: '', exitCode })),
      wrap: jest.fn((value: unknown) => Promise.resolve(value)),
      log: jest.fn(),
    },
  });
};

const dscList = (dashboard: Record<string, unknown>): string =>
  JSON.stringify({
    kind: 'List',
    items: [{ metadata: { name: 'default-dsc' }, spec: { components: { dashboard } } }],
  });

beforeAll(() => {
  setupCypress('');
  ({ isMaaSPortalManaged } = jest.requireActual<typeof Dsc>('../oc_commands/dsc'));
});

describe('isMaaSPortalManaged', () => {
  it.each([
    ['Managed', { maasPortal: { managementState: 'Managed' } }, true],
    ['Removed', { maasPortal: { managementState: 'Removed' } }, false],
    ['not set', {}, false],
  ])('when maasPortal is %s', async (_state, dashboard, expected) => {
    setupCypress(dscList(dashboard));

    await assert(isMaaSPortalManaged()).resolves.toBe(expected);
  });

  it('fails when the cluster has no DataScienceCluster', async () => {
    setupCypress(JSON.stringify({ kind: 'List', items: [] }));

    await assert(isMaaSPortalManaged()).rejects.toThrow(unknownStateError);
  });

  it('fails when oc fails', async () => {
    setupCypress('', 1);

    await assert(isMaaSPortalManaged()).rejects.toThrow(unknownStateError);
  });
});
