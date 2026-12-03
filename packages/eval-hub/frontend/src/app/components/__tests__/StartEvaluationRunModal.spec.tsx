/* eslint-disable camelcase */
import * as React from 'react';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

import { TrackingOutcome } from '@odh-dashboard/analytics/types';
import { useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import {
  useWorkingProject,
  WorkingProjectProvider,
} from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import { setupTrackingTest } from '~/__tests__/unit/testUtils/setupTrackingTest';
import { mockEvaluationJob } from '~/__tests__/unit/testUtils/mockEvaluationData';
import { createEvaluationJob } from '~/app/api/k8s';
import StartEvaluationRunModal from '~/app/components/StartEvaluationRunModal';
import EvalHubFormProjectChangeHandler from '~/app/components/EvalHubFormProjectChangeHandler';
import { EVAL_HUB_EVENTS } from '~/app/tracking/evalhubTrackingConstants';
import type {
  Collection,
  CollectionResolution,
  HardwareProfileInfo,
  KueueAvailability,
  SourceMode,
} from '~/app/types';

const { mockTrackEvent, render } = setupTrackingTest();

const mockNavigate = jest.fn();
const mockMlflowSelectorMounted = jest.fn();
const mockMlflowSelectorUnmounted = jest.fn();
const mockUseHardwareProfiles = jest.fn();
const mockUseKueueAvailability = jest.fn();
const mockParentDiscard = jest.fn();
let workingProject: ReturnType<typeof useWorkingProject>;
const ProjectObserver: React.FC = () => {
  workingProject = useWorkingProject();
  return null;
};

jest.mock('@odh-dashboard/plugin-core/areas', () => ({
  ...jest.requireActual('@odh-dashboard/plugin-core/areas'),
  useIsAreaAvailable: jest.fn(),
}));

jest.mock('@odh-dashboard/internal/concepts/mlflow', () => {
  const actualReact = jest.requireActual<typeof import('react')>('react');

  const MlflowExperimentSelector = ({ isDisabled = false }: { isDisabled?: boolean }) => {
    actualReact.useEffect(() => {
      mockMlflowSelectorMounted(isDisabled);
      return () => mockMlflowSelectorUnmounted(isDisabled);
    }, []);

    return actualReact.createElement(
      'button',
      {
        type: 'button',
        disabled: isDisabled,
        'data-testid': 'mlflow-experiment-selector-probe',
      },
      'MLflow experiment selector',
    );
  };

  return {
    MlflowExperimentSelector,
    useMlflowExperiments: () => ({ data: [{ name: 'EvalHub' }], loaded: true }),
  };
});

jest.mock('react-router-dom', () => ({
  ...jest.requireActual('react-router-dom'),
  useNavigate: () => mockNavigate,
}));

jest.mock('~/app/api/k8s', () => ({
  createEvaluationJob: jest.fn(() => () => Promise.resolve({})),
}));

jest.mock('~/app/hooks/useConnectionValidation', () => ({
  useConnectionValidation: () => ({
    connectionValidation: { status: 'idle' },
    setConnectionValidation: jest.fn(),
    handleVerifyConnection: jest.fn(),
  }),
}));

jest.mock('~/app/hooks/useHardwareProfiles', () => ({
  useHardwareProfiles: () => mockUseHardwareProfiles(),
}));

jest.mock('~/app/hooks/useKueueAvailability', () => ({
  useKueueAvailability: () => mockUseKueueAvailability(),
}));

jest.mock('~/app/hooks/useInferenceServices', () => ({
  useInferenceServices: () => ({
    inferenceServices: [
      {
        name: 'model-a',
        url: 'https://model-a.example.com/v1',
        ready: true,
      },
    ],
    loaded: true,
    loadError: undefined,
    warning: undefined,
  }),
}));

jest.mock('~/app/hooks/useNotification', () => ({
  useNotification: () => ({
    success: jest.fn(),
    error: jest.fn(),
  }),
}));

const mockCreateEvaluationJob = jest.mocked(createEvaluationJob);

const collection: Collection = {
  resource: { id: 'source-suite' },
  name: 'Source suite',
  benchmarks: [{ id: 'benchmark-a', provider_id: 'provider-a' }],
};

const clonedCollection: Collection = {
  ...collection,
  resource: { id: 'cloned-suite' },
  name: 'Copied suite',
};
const clonedCollectionResolution: CollectionResolution = {
  collection: clonedCollection,
  wasCreated: true,
};

const kueueAvailability: KueueAvailability = {
  enabled: true,
  scheduling_ready: true,
};

const hardwareProfile: HardwareProfileInfo = {
  name: 'default-profile',
  display_name: 'Default profile',
  scheduling_type: 'queue',
  queue_name: 'default',
  identifiers: [],
};

type Deferred<T> = {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
};

const createDeferred = <T,>(): Deferred<T> => {
  let resolve: (value: T) => void = () => undefined;
  let reject: (reason?: unknown) => void = () => undefined;
  const promise = new Promise<T>((promiseResolve, promiseReject) => {
    resolve = promiseResolve;
    reject = promiseReject;
  });

  return { promise, resolve, reject };
};

type ResolveCollection = NonNullable<
  React.ComponentProps<typeof StartEvaluationRunModal>['resolveCollection']
>;

const renderModal = (
  resolveCollection?: ResolveCollection,
  onClonePendingChange?: (isPending: boolean) => void,
  options: {
    collection?: Collection;
    defaultSourceMode?: SourceMode;
    omitCollection?: boolean;
    prerequisite?: string;
    projectChangeHandledByParent?: boolean;
  } = {},
) => {
  const onClose = jest.fn();
  const modalCollection = options.omitCollection ? undefined : (options.collection ?? collection);

  render(
    <MemoryRouter>
      <WorkingProjectProvider
        projects={[{ name: 'test-namespace' }, { name: 'other-project' }]}
        activeProject={{ name: 'test-namespace' }}
        onProjectChange={jest.fn()}
      >
        <ProjectObserver />
        {options.projectChangeHandledByParent ? (
          <EvalHubFormProjectChangeHandler onDiscard={mockParentDiscard} />
        ) : null}
        <StartEvaluationRunModal
          isOpen
          projectChangeHandledByParent={options.projectChangeHandledByParent}
          onClose={onClose}
          namespace="test-namespace"
          collection={modalCollection}
          isCollectionFlow
          defaultEvaluationName="Copied suite"
          defaultSourceMode={options.defaultSourceMode}
          trackingSource="copy_suite"
          resolveCollection={resolveCollection}
          onClonePendingChange={onClonePendingChange}
          prerequisite={options.prerequisite}
        />
      </WorkingProjectProvider>
    </MemoryRouter>,
  );

  return { onClose };
};

const selectClusterModel = async () => {
  fireEvent.click(screen.getByTestId('model-picker-toggle'));

  await waitFor(() => {
    expect(screen.getByTestId('model-picker-toggle')).toHaveAttribute('aria-expanded', 'true');
  });

  const option = screen.getByTestId('model-option-model-a');
  fireEvent.click(within(option).getByRole('option', { hidden: true }));

  await waitFor(() => {
    expect(screen.getByTestId('model-picker-toggle')).toHaveTextContent('model-a');
    expect(screen.getByTestId('start-evaluation-submit')).toBeEnabled();
  });
};

describe('StartEvaluationRunModal', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest
      .mocked(useIsAreaAvailable)
      .mockReturnValue({ status: true } as ReturnType<typeof useIsAreaAvailable>);
    mockUseHardwareProfiles.mockReturnValue({
      profiles: [],
      loaded: true,
      error: undefined,
    });
    mockUseKueueAvailability.mockReturnValue({
      availability: undefined,
      loaded: true,
      error: undefined,
    });
    mockCreateEvaluationJob.mockReturnValue(() => Promise.resolve(mockEvaluationJob()));
  });

  it('should register project-change protection for a standalone run modal', () => {
    renderModal();
    expect(workingProject.hasProjectChangeHandler).toBe(true);
  });

  it('should leave project-change ownership with the surrounding editor when requested', async () => {
    renderModal(undefined, undefined, { projectChangeHandledByParent: true });
    expect(workingProject.hasProjectChangeHandler).toBe(true);
    act(() => {
      void workingProject.requestProjectChange?.({ name: 'other-project' });
    });
    await act(async () => {
      await workingProject.confirmProjectChange?.();
    });
    expect(mockParentDiscard).toHaveBeenCalledTimes(1);
  });

  it('should preserve modal input on cancellation and discard it on confirmation', async () => {
    const { onClose } = renderModal();
    fireEvent.change(screen.getByTestId('evaluation-name-input'), {
      target: { value: 'Unsaved run' },
    });
    act(() => {
      void workingProject.requestProjectChange?.({ name: 'other-project' });
    });
    act(() => workingProject.cancelProjectChange?.());
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByTestId('evaluation-name-input')).toHaveValue('Unsaved run');

    act(() => {
      void workingProject.requestProjectChange?.({ name: 'other-project' });
    });
    await act(async () => {
      await workingProject.confirmProjectChange?.();
    });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(mockNavigate).toHaveBeenLastCalledWith('/evaluation/other-project', {
      replace: true,
      state: null,
    });
  });

  it('should track job create opened when the modal opens', () => {
    renderModal();

    expect(mockTrackEvent).toHaveBeenCalledTimes(1);
    expect(mockTrackEvent).toHaveBeenCalledWith(
      EVAL_HUB_EVENTS.JOB_CREATE_OPENED,
      expect.objectContaining({
        surface: 'copy_suite',
        collection_type: 'custom',
        provider_type: 'provider-a',
      }),
      expect.objectContaining({ pageContextPolicy: expect.any(Function) }),
    );
  });

  it('should render the prerequisite alert when a prerequisite is provided', () => {
    renderModal(undefined, undefined, {
      prerequisite: 'The model you are evaluating must support multiple tool/function calls.',
    });

    const alert = screen.getByTestId('start-evaluation-run-prerequisite');
    expect(alert).toHaveTextContent(
      'The model you are evaluating must support multiple tool/function calls.',
    );
  });

  it('should not render the prerequisite alert without a prerequisite', () => {
    renderModal();

    expect(screen.queryByTestId('start-evaluation-run-prerequisite')).not.toBeInTheDocument();
  });

  it('should replace the form with skeletons while the LocalQueue request is in flight', () => {
    mockUseHardwareProfiles.mockReturnValue({
      profiles: [],
      loaded: false,
      error: undefined,
    });
    mockUseKueueAvailability.mockReturnValue({
      availability: undefined,
      loaded: false,
      error: undefined,
    });
    renderModal();

    expect(screen.getByTestId('start-evaluation-form-skeleton')).toBeInTheDocument();
    expect(screen.queryByTestId('start-evaluation-form')).not.toBeInTheDocument();
    expect(screen.queryByTestId('hardware-profile-skeleton')).not.toBeInTheDocument();
    expect(screen.getByTestId('start-evaluation-run-collection-name')).toBeInTheDocument();
    expect(screen.getByTestId('start-evaluation-submit')).toBeDisabled();
  });

  it('should replace the skeletons with the form when the request errors', () => {
    mockUseHardwareProfiles.mockReturnValue({
      profiles: [],
      loaded: true,
      error: new Error('info request failed'),
    });
    mockUseKueueAvailability.mockReturnValue({
      availability: undefined,
      loaded: true,
      error: undefined,
    });
    renderModal();

    expect(screen.queryByTestId('start-evaluation-form-skeleton')).not.toBeInTheDocument();
    expect(screen.getByTestId('start-evaluation-form')).toBeInTheDocument();
  });

  it('shows the HardwareProfile with its default option before collapsed advanced configuration for Kueue', () => {
    mockUseKueueAvailability.mockReturnValue({
      availability: kueueAvailability,
      loaded: true,
      error: undefined,
    });
    mockUseHardwareProfiles.mockReturnValue({
      profiles: [hardwareProfile],
      loaded: true,
      error: undefined,
    });

    renderModal();

    const hardwareProfileToggle = screen.getByTestId('hardware-profile-toggle');
    const advancedToggle = screen.getByTestId('start-evaluation-run-advanced-toggle');

    expect(hardwareProfileToggle).toBeInTheDocument();
    expect(hardwareProfileToggle).toHaveTextContent('Default (no hardware profile)');
    expect(
      hardwareProfileToggle.compareDocumentPosition(advancedToggle) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('should open in model mode without a source selector for an agent-only collection', () => {
    renderModal(undefined, undefined, {
      collection: { ...collection, evaluation_targets: ['agent'] },
    });

    expect(screen.queryByTestId('source-mode-toggle')).not.toBeInTheDocument();
    expect(screen.queryByTestId('agent-name-input')).not.toBeInTheDocument();
    expect(screen.getByTestId('model-picker-toggle')).toBeInTheDocument();
  });

  it('should not render benchmark parameters for a collection run', () => {
    renderModal();

    expect(screen.queryByTestId('show-additional-args')).not.toBeInTheDocument();
    expect(screen.queryByTestId('additional-args-upload')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('start-evaluation-run-advanced-toggle'));

    expect(screen.queryByTestId('show-additional-args')).not.toBeInTheDocument();
    expect(screen.queryByTestId('additional-args-upload')).not.toBeInTheDocument();
  });

  it('should not render a source selector for a collection with one unknown evaluation target', () => {
    renderModal(undefined, undefined, {
      collection: { ...collection, evaluation_targets: ['unknown'] },
    });

    expect(screen.queryByTestId('source-mode-toggle')).not.toBeInTheDocument();
    expect(screen.getByTestId('model-picker-toggle')).toBeInTheDocument();
  });

  it('should not render a source selector for a collection with multiple evaluation targets', () => {
    renderModal(undefined, undefined, {
      collection: { ...collection, evaluation_targets: ['model', 'agent'] },
    });

    expect(screen.queryByTestId('source-mode-toggle')).not.toBeInTheDocument();
    expect(screen.getByTestId('model-picker-toggle')).toBeInTheDocument();
  });

  it('should disable fields and prevent a deferred clone from submitting after cancel', async () => {
    const deferredClone = createDeferred<CollectionResolution | undefined>();
    let cloneSignal: AbortSignal | undefined;
    const resolveCollection = jest.fn((signal?: AbortSignal) => {
      cloneSignal = signal;
      return deferredClone.promise;
    });
    const onClonePendingChange = jest.fn();
    const { onClose } = renderModal(resolveCollection, onClonePendingChange);

    await selectClusterModel();
    fireEvent.click(screen.getByTestId('start-evaluation-run-advanced-toggle'));

    fireEvent.click(screen.getByTestId('start-evaluation-submit'));
    await waitFor(() => expect(resolveCollection).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId('evaluation-name-input')).toBeDisabled();
    expect(screen.getByTestId('model-picker-toggle')).toBeDisabled();
    expect(screen.getByTestId('start-evaluation-submit')).toBeDisabled();
    expect(screen.getByTestId('start-evaluation-cancel')).toBeEnabled();
    expect(screen.queryByTestId('benchmark-threshold')).not.toBeInTheDocument();
    expect(onClonePendingChange).toHaveBeenCalledWith(true);

    fireEvent.click(screen.getByTestId('start-evaluation-cancel'));

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(cloneSignal?.aborted).toBe(true);
    expect(onClonePendingChange).toHaveBeenLastCalledWith(false);
    expect(mockTrackEvent).toHaveBeenCalledWith(
      EVAL_HUB_EVENTS.EVALUATION_RUN_STARTED,
      expect.objectContaining({
        source: 'copy_suite',
        evaluationName: 'Copied suite',
        outcome: TrackingOutcome.cancel,
      }),
      expect.objectContaining({ pageContextPolicy: expect.any(Function) }),
    );

    await act(async () => {
      deferredClone.resolve(clonedCollectionResolution);
      await deferredClone.promise;
    });

    expect(mockCreateEvaluationJob).not.toHaveBeenCalled();
  });

  it('should replace the MLflow selector with a disabled instance while cloning', async () => {
    const deferredClone = createDeferred<CollectionResolution | undefined>();
    const resolveCollection = jest.fn(() => deferredClone.promise);
    renderModal(resolveCollection);

    await selectClusterModel();
    fireEvent.click(screen.getByTestId('start-evaluation-run-advanced-toggle'));

    const readySelector = screen.getByTestId('mlflow-experiment-selector-probe');
    expect(readySelector).toBeEnabled();
    expect(mockMlflowSelectorMounted).toHaveBeenLastCalledWith(false);

    fireEvent.click(screen.getByTestId('start-evaluation-submit'));
    await waitFor(() => expect(resolveCollection).toHaveBeenCalledTimes(1));

    await waitFor(() => {
      const disabledSelector = screen.getByTestId('mlflow-experiment-selector-probe');
      expect(disabledSelector).not.toBe(readySelector);
      expect(disabledSelector).toBeDisabled();
      expect(mockMlflowSelectorUnmounted).toHaveBeenCalledWith(false);
      expect(mockMlflowSelectorMounted).toHaveBeenLastCalledWith(true);
    });

    fireEvent.click(screen.getByTestId('start-evaluation-cancel'));
    await act(async () => {
      deferredClone.resolve(clonedCollectionResolution);
      await deferredClone.promise;
    });
  });

  it('should prevent a deferred clone from submitting when the modal close control is used', async () => {
    const deferredClone = createDeferred<CollectionResolution | undefined>();
    const resolveCollection = jest.fn(() => deferredClone.promise);
    const { onClose } = renderModal(resolveCollection);

    await selectClusterModel();

    fireEvent.click(screen.getByTestId('start-evaluation-submit'));
    expect(resolveCollection).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(mockTrackEvent).toHaveBeenCalledWith(
      EVAL_HUB_EVENTS.EVALUATION_RUN_STARTED,
      expect.objectContaining({ outcome: TrackingOutcome.cancel }),
      expect.objectContaining({ pageContextPolicy: expect.any(Function) }),
    );

    await act(async () => {
      deferredClone.resolve(clonedCollectionResolution);
      await deferredClone.promise;
    });

    expect(mockCreateEvaluationJob).not.toHaveBeenCalled();
  });

  it('should submit without hardware_config after clearing a selection retained by a failed info refetch', async () => {
    let infoFailed = false;
    mockUseKueueAvailability.mockReturnValue({
      availability: kueueAvailability,
      loaded: true,
      error: undefined,
    });
    mockUseHardwareProfiles.mockImplementation(() => ({
      profiles: [hardwareProfile],
      loaded: true,
      error: infoFailed ? new Error('info request failed') : undefined,
    }));

    renderModal();

    fireEvent.click(screen.getByTestId('hardware-profile-toggle'));
    fireEvent.click(within(screen.getByRole('listbox')).getByText('Default profile'));

    infoFailed = true;
    // Any form-value change re-renders the form so the failed refetch state propagates.
    fireEvent.change(screen.getByTestId('evaluation-name-input'), {
      target: { value: 'Retained selection run' },
    });

    expect(screen.getByTestId('hardware-profile-toggle')).toBeDisabled();
    fireEvent.click(screen.getByTestId('hardware-profile-clear-selection'));

    await selectClusterModel();
    fireEvent.click(screen.getByTestId('start-evaluation-submit'));

    await waitFor(() => expect(mockCreateEvaluationJob).toHaveBeenCalledTimes(1));
    expect(mockCreateEvaluationJob).toHaveBeenCalledWith(
      '',
      'test-namespace',
      expect.not.objectContaining({ hardware_config: expect.anything() }),
    );
  });

  it('should submit the evaluation using the cloned collection', async () => {
    const resolveCollection = jest.fn(() => Promise.resolve(clonedCollectionResolution));
    renderModal(resolveCollection);

    await selectClusterModel();

    fireEvent.click(screen.getByTestId('start-evaluation-submit'));

    await waitFor(() => expect(mockCreateEvaluationJob).toHaveBeenCalledTimes(1));
    expect(mockCreateEvaluationJob).toHaveBeenCalledWith(
      '',
      'test-namespace',
      expect.objectContaining({
        collection: expect.objectContaining({ id: 'cloned-suite' }),
      }),
    );
  });

  it('should resolve a deferred collection before submitting a create run', async () => {
    const resolveCollection = jest.fn(() => Promise.resolve(clonedCollectionResolution));
    renderModal(resolveCollection, undefined, { omitCollection: true });

    await selectClusterModel();

    fireEvent.click(screen.getByTestId('start-evaluation-submit'));

    await waitFor(() => expect(resolveCollection).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(mockCreateEvaluationJob).toHaveBeenCalledTimes(1));
    expect(mockCreateEvaluationJob).toHaveBeenCalledWith(
      '',
      'test-namespace',
      expect.objectContaining({
        collection: expect.objectContaining({ id: 'cloned-suite' }),
      }),
    );
  });

  it('should not submit if cloning does not produce a collection', async () => {
    const resolveCollection = jest.fn(() => Promise.resolve(undefined));
    renderModal(resolveCollection);

    await selectClusterModel();

    fireEvent.click(screen.getByTestId('start-evaluation-submit'));

    await waitFor(() => expect(resolveCollection).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByTestId('start-evaluation-submit')).toBeEnabled());
    expect(mockCreateEvaluationJob).not.toHaveBeenCalled();
  });

  it('should not submit if cloning fails', async () => {
    const resolveCollection = jest.fn(() => Promise.reject(new Error('Clone failed')));
    renderModal(resolveCollection);

    await selectClusterModel();

    fireEvent.click(screen.getByTestId('start-evaluation-submit'));

    await waitFor(() => expect(resolveCollection).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByTestId('start-evaluation-submit')).toBeEnabled());
    expect(mockCreateEvaluationJob).not.toHaveBeenCalled();
  });

  it('should not report success or navigate when the job request resolves after cancel', async () => {
    const deferredJob = createDeferred<ReturnType<typeof mockEvaluationJob>>();
    mockCreateEvaluationJob.mockReturnValue(() => deferredJob.promise);
    const { onClose } = renderModal();

    await selectClusterModel();

    fireEvent.click(screen.getByTestId('start-evaluation-submit'));
    await waitFor(() => expect(mockCreateEvaluationJob).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByTestId('start-evaluation-cancel'));
    expect(onClose).toHaveBeenCalledTimes(1);

    await act(async () => {
      deferredJob.resolve(mockEvaluationJob());
      await deferredJob.promise;
    });

    expect(mockNavigate).not.toHaveBeenCalled();
    expect(mockTrackEvent).not.toHaveBeenCalledWith(
      EVAL_HUB_EVENTS.EVALUATION_RUN_STARTED,
      expect.objectContaining({ outcome: TrackingOutcome.submit, success: true }),
      expect.objectContaining({ pageContextPolicy: expect.any(Function) }),
    );
  });
});
