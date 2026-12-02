import * as React from 'react';
import {
  BreadcrumbItem,
  Bullseye,
  Button,
  Content,
  Flex,
  FlexItem,
  Gallery,
  Label,
  Modal,
  ModalBody,
  ModalHeader,
  Spinner,
  Title,
} from '@patternfly/react-core';
import { CalendarAltIcon, ListIcon, OutlinedClockIcon } from '@patternfly/react-icons';
import { Link, useParams } from 'react-router-dom';
import { ApplicationsPage } from '@odh-dashboard/ui-core';
import { DeploymentMode, useModularArchContext } from 'mod-arch-core';
import ContextBreadcrumb from '~/app/components/ContextBreadcrumb';
import { useProjectDisplayName } from '~/app/hooks/useProjectDisplayName';
import '~/app/components/EvaluationStatusModal.scss';
import './EvaluationResultsPage.scss';
import { evaluationRunsRoute, evaluationsBaseRoute, projectHomeRoute } from '~/app/routes';
import { useEvaluationJob } from '~/app/hooks/useEvaluationJob';
import { useCollectionNameMap } from '~/app/hooks/useCollectionNameMap';
import useDarkMode from '~/app/hooks/useDarkMode';
import aiModelIconDark from '~/app/bgimages/ai-model-white.svg';
import aiModelIconLight from '~/app/bgimages/ai-model.svg';
import paperStackIconDark from '~/app/bgimages/paper-stack-lined-white.svg';
import paperStackIconLight from '~/app/bgimages/paper-stack-lined-black.svg';
import {
  formatDate,
  formatDuration,
  getBenchmarkName,
  getEvaluationName,
  getJobBenchmarks,
  getResultScore,
  getRunTableResult,
} from '~/app/utilities/evaluationUtils';
import BenchmarkResultCard from '~/app/components/BenchmarkResultCard';
import BenchmarkResultDetails from '~/app/components/BenchmarkResultDetails';
import SingleBenchmarkResultSummary from '~/app/components/SingleBenchmarkResultSummary';
import MlflowRunTabs from '~/app/components/MlflowRunTabs';
import LabelHelpPopover from '~/app/components/LabelHelpPopover';
import { EVAL_HUB_EVENTS } from '~/app/tracking/evalhubTrackingConstants';
import { useEvalHubTracking } from '~/app/tracking/useEvalHubTracking';

const EvaluationEventLog = React.lazy(() => import('~/app/components/EvaluationEventLog'));

const DEFAULT_VISIBLE_BENCHMARKS = 4;

const EvaluationResultsPage: React.FC = () => {
  const { trackEvalHubEvent } = useEvalHubTracking();

  const { namespace, jobId } = useParams<{ namespace: string; jobId: string }>();
  const projectDisplayName = useProjectDisplayName(namespace);
  const [job, loaded, error] = useEvaluationJob(namespace, jobId);

  const {
    config: { deploymentMode },
  } = useModularArchContext();

  const benchmarks = React.useMemo(() => (job ? getJobBenchmarks(job) : []), [job]);

  // Composite key = "id:benchmark_index" when index is present, else "id:listIndex".
  // Guarantees uniqueness even when the same benchmark id appears multiple times.
  const benchmarkKeys = React.useMemo(
    () => benchmarks.map((b, i) => `${b.id}:${b.benchmark_index ?? i}`),
    [benchmarks],
  );

  const isDarkMode = useDarkMode();
  const { collectionNameMap } = useCollectionNameMap();
  const [selectedBenchmarkKey, setSelectedBenchmarkKey] = React.useState<string | null>(null);
  const [showAllBenchmarks, setShowAllBenchmarks] = React.useState(false);
  const [showStatusModal, setShowStatusModal] = React.useState(false);

  React.useEffect(() => {
    if (benchmarkKeys.length > 0) {
      setSelectedBenchmarkKey((prev) =>
        prev === null || !benchmarkKeys.includes(prev) ? benchmarkKeys[0] : prev,
      );
    } else {
      setSelectedBenchmarkKey(null);
    }
    setShowAllBenchmarks(false);
  }, [benchmarkKeys]);

  const visibleBenchmarks = showAllBenchmarks
    ? benchmarks
    : benchmarks.slice(0, DEFAULT_VISIBLE_BENCHMARKS);

  const hiddenCount = Math.max(0, benchmarks.length - DEFAULT_VISIBLE_BENCHMARKS);
  const isSingleBenchmarkResult = !job?.collection && benchmarks.length === 1;

  const evaluationName = job ? getEvaluationName(job) : '';
  const duration = job
    ? formatDuration(job.resource.created_at, job.resource.updated_at)
    : undefined;

  // Resolve the selected benchmark object and its occurrence index from the composite key.
  const { selectedBenchmark, selectedOccurrenceIndex } = React.useMemo(() => {
    if (!selectedBenchmarkKey) {
      return { selectedBenchmark: undefined, selectedOccurrenceIndex: undefined };
    }
    const idx = benchmarkKeys.indexOf(selectedBenchmarkKey);
    if (idx < 0) {
      return { selectedBenchmark: undefined, selectedOccurrenceIndex: undefined };
    }
    const bm = benchmarks[idx];
    return { selectedBenchmark: bm, selectedOccurrenceIndex: bm.benchmark_index ?? idx };
  }, [selectedBenchmarkKey, benchmarkKeys, benchmarks]);

  const scoreDisplay = React.useMemo(() => {
    if (!job) {
      return '-';
    }
    const score = getResultScore(job);
    return score === '-' ? getRunTableResult(job) : score;
  }, [job]);

  const mlflowExperimentId = job?.resource.mlflow_experiment_id;
  const mlflowRunId = React.useMemo(() => {
    if (!selectedBenchmark || !job?.results.benchmarks) {
      return undefined;
    }
    return job.results.benchmarks.find(
      (b, idx) =>
        b.id === selectedBenchmark.id && (b.benchmark_index ?? idx) === selectedOccurrenceIndex,
    )?.mlflow_run_id;
  }, [selectedBenchmark, selectedOccurrenceIndex, job?.results.benchmarks]);

  const mlflowRunTabsKey = React.useMemo(() => {
    if (!mlflowExperimentId || !mlflowRunId || !selectedBenchmarkKey) {
      return undefined;
    }
    return `${namespace ?? ''}:${mlflowExperimentId}:${selectedBenchmarkKey}:${mlflowRunId}`;
  }, [namespace, mlflowExperimentId, mlflowRunId, selectedBenchmarkKey]);

  const metadataRow = job ? (
    <Flex
      gap={{ default: 'gapMd' }}
      alignItems={{ default: 'alignItemsCenter' }}
      data-testid="evaluation-metadata"
    >
      {job.resource.created_at && (
        <FlexItem>
          <Content component="p" className="eval-hub-results__metadata-text">
            <CalendarAltIcon className="pf-v6-u-mr-xs eval-hub-results__metadata-icon" />
            {formatDate(job.resource.created_at)}
          </Content>
        </FlexItem>
      )}
      <FlexItem>
        <Content component="p" className="eval-hub-results__metadata-text">
          <img
            src={isDarkMode ? aiModelIconDark : aiModelIconLight}
            alt=""
            aria-hidden="true"
            className="pf-v6-u-mr-xs"
            style={{ width: '1em', height: '1em', verticalAlign: '-0.125em' }}
          />
          {job.model.name}
        </Content>
      </FlexItem>
      <FlexItem>
        <Content component="p" className="eval-hub-results__metadata-text">
          <img
            src={isDarkMode ? paperStackIconDark : paperStackIconLight}
            alt=""
            aria-hidden="true"
            className="pf-v6-u-mr-xs"
            style={{ width: '1em', height: '1em', verticalAlign: '-0.125em' }}
          />
          {getBenchmarkName(job, collectionNameMap)}
        </Content>
      </FlexItem>
      {duration && (
        <FlexItem>
          <Content component="p" className="eval-hub-results__metadata-text">
            <OutlinedClockIcon className="pf-v6-u-mr-xs eval-hub-results__metadata-icon" />
            {duration}
          </Content>
        </FlexItem>
      )}
      <FlexItem>
        <Button
          variant="link"
          isInline
          icon={<ListIcon />}
          onClick={() => setShowStatusModal(true)}
          data-testid="view-log-button"
        >
          View log
        </Button>
      </FlexItem>
    </Flex>
  ) : undefined;

  return (
    <>
      <ApplicationsPage
        title={
          <span className="eval-hub-results__title" data-testid="evaluation-results-title">
            {evaluationName}
            {job?.tags?.map((tag) => (
              <Label key={tag} color="yellow">
                {tag}
              </Label>
            ))}
          </span>
        }
        subtext={metadataRow}
        breadcrumb={
          <ContextBreadcrumb
            pageName="Evaluations"
            projectDisplayName={projectDisplayName}
            homePath={evaluationsBaseRoute(namespace)}
            projectHomePath={projectHomeRoute(namespace)}
          >
            <BreadcrumbItem
              render={() => (
                <Link to={evaluationRunsRoute(namespace)} data-testid="runs-breadcrumb-link">
                  Runs
                </Link>
              )}
            />
            <BreadcrumbItem isActive>{evaluationName}</BreadcrumbItem>
          </ContextBreadcrumb>
        }
        loaded={loaded}
        loadError={error}
        empty={!job}
        provideChildrenPadding
        removeChildrenTopPadding
      >
        {job && (
          <div data-testid="evaluation-results-content">
            {isSingleBenchmarkResult && (
              <SingleBenchmarkResultSummary
                job={job}
                benchmarkId={benchmarks[0].id}
                benchmarkIndex={benchmarks[0].benchmark_index ?? 0}
              />
            )}

            {/* Evaluation score for collections and multi-benchmark runs */}
            {!isSingleBenchmarkResult && (
              <div className="pf-v6-u-mb-lg" data-testid="evaluation-score-section">
                <Flex alignItems={{ default: 'alignItemsCenter' }} gap={{ default: 'gapSm' }}>
                  <FlexItem>
                    <Content component="h3">Result</Content>
                  </FlexItem>
                  <FlexItem>
                    <LabelHelpPopover
                      ariaLabel="About result"
                      title="Result"
                      content={
                        job.collection
                          ? 'Weighted average of benchmark primary metric scores when they share a displayable unit. Otherwise, the number of benchmark thresholds met.'
                          : "Value of the benchmark run's primary metric."
                      }
                    />
                  </FlexItem>
                </Flex>
                <Title headingLevel="h2" size="4xl" data-testid="evaluation-score-value">
                  {scoreDisplay}
                </Title>
              </div>
            )}

            {/* Benchmark cards grid (shown whenever there are multiple benchmarks) */}
            {benchmarks.length > 1 && (
              <div className="pf-v6-u-mb-lg" data-testid="benchmarks-grid">
                <Title headingLevel="h3" className="pf-v6-u-mb-md">
                  Benchmarks
                </Title>
                <Gallery hasGutter minWidths={{ default: '250px' }}>
                  {visibleBenchmarks.map((benchmark, i) => {
                    const cardKey = benchmarkKeys[i];
                    return (
                      <BenchmarkResultCard
                        key={cardKey}
                        benchmarkId={benchmark.id}
                        benchmarkIndex={benchmark.benchmark_index}
                        occurrenceIndex={i}
                        job={job}
                        isSelected={selectedBenchmarkKey === cardKey}
                        onClick={() => {
                          setSelectedBenchmarkKey(cardKey);
                          trackEvalHubEvent(EVAL_HUB_EVENTS.RESULT_BENCHMARK_CARD_SELECTED, {
                            benchmarkId: benchmark.id,
                            evaluationName,
                            collectionName: job.collection?.id,
                          });
                        }}
                      />
                    );
                  })}
                </Gallery>
                {!showAllBenchmarks && hiddenCount > 0 && (
                  <Button
                    variant="link"
                    className="pf-v6-u-mt-sm"
                    onClick={() => setShowAllBenchmarks(true)}
                    data-testid="view-more-benchmarks"
                  >
                    View more ({hiddenCount})
                  </Button>
                )}
              </div>
            )}

            {/* Selected benchmark summary (primary metric + threshold) */}
            {!isSingleBenchmarkResult && selectedBenchmark && (
              <BenchmarkResultDetails
                benchmarkId={selectedBenchmark.id}
                benchmarkIndex={selectedOccurrenceIndex}
                job={job}
              />
            )}

            {/* MLflow run tabs for the selected benchmark */}
            {deploymentMode === DeploymentMode.Federated && mlflowExperimentId && mlflowRunId && (
              <div className="pf-v6-u-mt-lg" data-testid="mlflow-run-tabs-section">
                <MlflowRunTabs
                  key={mlflowRunTabsKey}
                  experimentId={mlflowExperimentId}
                  runUuid={mlflowRunId}
                  workspace={namespace}
                />
              </div>
            )}
          </div>
        )}
      </ApplicationsPage>
      {showStatusModal && job && namespace && (
        <Modal
          isOpen
          onClose={() => setShowStatusModal(false)}
          variant="medium"
          aria-label="Event log"
          data-testid="evaluation-event-log-modal"
          className="evalhub-status-modal evalhub-status-modal--full-height"
        >
          <ModalHeader title="Event log" />
          <ModalBody>
            <React.Suspense
              fallback={
                <Bullseye>
                  <Spinner />
                </Bullseye>
              }
            >
              <EvaluationEventLog
                namespace={namespace}
                jobId={job.resource.id}
                evaluationName={evaluationName}
                benchmarks={(job.status.benchmarks ?? [])
                  .toSorted((a, b) => {
                    if (a.benchmark_index != null && b.benchmark_index != null) {
                      return a.benchmark_index - b.benchmark_index;
                    }
                    return a.id.localeCompare(b.id);
                  })
                  .map((bm, i) => ({
                    key: bm.benchmark_index != null ? String(bm.benchmark_index) : `${bm.id}-${i}`,
                    id: bm.id,
                    // eslint-disable-next-line camelcase
                    benchmark_index: bm.benchmark_index,
                  }))}
                isInProgress={
                  job.status.state === 'running' ||
                  job.status.state === 'pending' ||
                  job.status.state === 'stopping'
                }
              />
            </React.Suspense>
          </ModalBody>
        </Modal>
      )}
    </>
  );
};

export default EvaluationResultsPage;
