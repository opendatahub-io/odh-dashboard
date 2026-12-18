/* eslint-disable camelcase */
import * as React from 'react';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { buildMockRunKF } from '#~/__mocks__/mockRunKF';
import {
  buildMockPipelineVersion,
  mockArgoWorkflowPipelineVersion,
} from '#~/__mocks__/mockPipelineVersionsProxy';
import { PipelineRunKF, PipelineVersionKF, RuntimeStateKF } from '#~/concepts/pipelines/kfTypes';
import { PipelineRunType } from '#~/pages/pipelines/global/runs/types';
import PipelineRunTableRow from '#~/concepts/pipelines/content/tables/pipelineRun/PipelineRunTableRow';
import usePipelineRunVersionInfo from '#~/concepts/pipelines/content/tables/usePipelineRunVersionInfo';
import { renderWithRunContext } from '#~/concepts/pipelines/content/tables/__tests__/pipelineRunTableTestUtils';

jest.mock('#~/concepts/pipelines/context', () => ({
  usePipelinesAPI: jest.fn(() => ({
    namespace: 'test-namespace',
    refreshAllAPI: jest.fn(),
    api: { retryPipelineRun: jest.fn(), stopPipelineRun: jest.fn() },
    getRecurringRunInformation: jest.fn(() => ({ data: null, loading: false })),
  })),
}));
jest.mock('#~/concepts/pipelines/content/tables/usePipelineRunVersionInfo', () => ({
  __esModule: true,
  default: jest.fn(),
}));
jest.mock('#~/concepts/pipelines/content/tables/usePipelineRunExperimentInfo', () => ({
  __esModule: true,
  default: jest.fn(() => ({ experiment: undefined, loaded: true, error: undefined })),
}));
jest.mock('@odh-dashboard/plugin-core/areas', () => ({
  useIsAreaAvailable: jest.fn(() => ({ status: false })),
  SupportedArea: { MODEL_REGISTRY: 'model-registry' },
}));
jest.mock('#~/concepts/pipelines/content/pipelinesDetails/pipelineRun/useFetchRunArtifact', () => ({
  useFetchRunArtifact: jest.fn(() => [[], true, undefined]),
}));
jest.mock('#~/utilities/useNotification', () => ({
  __esModule: true,
  default: jest.fn(() => ({ success: jest.fn(), error: jest.fn() })),
}));

const mockUsePipelineRunVersionInfo = jest.mocked(usePipelineRunVersionInfo);

const supportedVersion = buildMockPipelineVersion({ pipeline_version_id: 'test-version' });
// The versions context types Argo Workflow versions as PipelineVersionKF; only the spec `kind` differs.
const argoSpec = {
  ...supportedVersion.pipeline_spec,
  kind: mockArgoWorkflowPipelineVersion({}).pipeline_spec.kind,
};
const argoVersion = buildMockPipelineVersion({
  pipeline_version_id: 'test-version',
  pipeline_spec: argoSpec,
});

const failedRun = buildMockRunKF({
  display_name: 'Failed run',
  run_id: 'failed-run',
  state: RuntimeStateKF.FAILED,
});

const renderRow = (
  run: PipelineRunKF,
  version: PipelineVersionKF | undefined,
  runType = PipelineRunType.ACTIVE,
) => {
  mockUsePipelineRunVersionInfo.mockReturnValue({ version, loaded: true, error: undefined });
  return renderWithRunContext(
    <table>
      <tbody>
        <PipelineRunTableRow
          checkboxProps={{ isChecked: false, onToggle: jest.fn() }}
          run={run}
          runType={runType}
        />
      </tbody>
    </table>,
  );
};

const openKebab = async () => {
  await userEvent.click(screen.getByRole('button', { name: 'Kebab toggle' }));
  return screen.getByRole('menu');
};

const getMenuOrder = (menu: HTMLElement) => {
  const separators = within(menu).queryAllByRole('separator');
  return [...within(menu).getAllByRole('menuitem'), ...separators]
    .toSorted((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1))
    .map((item) => (separators.includes(item) ? 'separator' : item.textContent.trim()));
};

describe('PipelineRunTableRow', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('active run actions', () => {
    it('should place enabled Retry first and Archive after the separator', async () => {
      renderRow(failedRun, supportedVersion);
      const menu = await openKebab();

      expect(getMenuOrder(menu)).toEqual([
        'Retry',
        'Duplicate',
        'Stop',
        'Compare runs',
        'separator',
        'Archive',
      ]);
      expect(within(menu).getByRole('menuitem', { name: 'Retry' })).toBeEnabled();
    });

    it.each([
      ['succeeded', buildMockRunKF({ state: RuntimeStateKF.SUCCEEDED })],
      ['running', buildMockRunKF({ state: RuntimeStateKF.RUNNING })],
      ['pending', buildMockRunKF({ state: RuntimeStateKF.PENDING })],
      [
        'failed with an error',
        buildMockRunKF({
          state: RuntimeStateKF.FAILED,
          error: { code: 500, message: 'Internal server error', details: [] },
        }),
      ],
    ])('should disable Retry for a %s run', async (_, run) => {
      renderRow(run, supportedVersion);
      const menu = await openKebab();

      expect(within(menu).getByRole('menuitem', { name: 'Retry' })).toBeDisabled();
    });

    it('should hide Retry for an Argo Workflow pipeline version', async () => {
      renderRow(failedRun, argoVersion);
      const menu = await openKebab();

      expect(within(menu).queryByRole('menuitem', { name: 'Retry' })).not.toBeInTheDocument();
    });

    it('should hide Retry while the pipeline version is unresolved', async () => {
      renderRow(failedRun, undefined);
      const menu = await openKebab();

      expect(getMenuOrder(menu)).toEqual(['Stop', 'Compare runs', 'separator', 'Archive']);
    });
  });

  describe('archived run actions', () => {
    it('should keep archived row actions unchanged without Retry', async () => {
      renderRow(failedRun, supportedVersion, PipelineRunType.ARCHIVED);
      const menu = await openKebab();

      expect(getMenuOrder(menu)).toEqual(['Restore', 'Duplicate', 'separator', 'Delete']);
    });
  });
});
