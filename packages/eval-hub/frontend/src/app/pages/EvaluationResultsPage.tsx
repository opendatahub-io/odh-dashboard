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
  Tab,
  TabTitleText,
  Tabs,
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
import { useProviders } from '~/app/hooks/useProviders';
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
import BenchmarkResultSummary from '~/app/components/BenchmarkResultSummary';
import CollectionResultSummary from '~/app/components/CollectionResultSummary';
import MlflowRunTabs from '~/app/components/MlflowRunTabs';
import LabelHelpPopover from '~/app/components/LabelHelpPopover';
import { getCollectionResultCategories } from '~/app/utilities/collectionResultCategories';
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
  const benchmarkProviderIds = React.useMemo(
    () =>
      benchmarks.map((benchmark, index) => {
        const resolvedIndex = benchmark.benchmark_index ?? index;
        return (
          job?.results.benchmarks?.find(
            (result, resultIndex) =>
              result.id === benchmark.id &&
              (result.benchmark_index ?? resultIndex) === resolvedIndex,
          )?.provider_id ?? benchmark.provider_id
        );
      }),
    [benchmarks, job?.results.benchmarks],
  );

  // Composite key = "id:benchmark_index" when index is present, else "id:listIndex".
  // Guarantees uniqueness even when the same benchmark id appears multiple times.
  const benchmarkKeys = React.useMemo(
    () => benchmarks.map((b, i) => `${b.id}:${b.benchmark_index ?? i}`),
    [benchmarks],
  );

  const isDarkMode = useDarkMode();
  const { collectionNameMap } = useCollectionNameMap();
  const { providers, loaded: providersLoaded } = useProviders(namespace ?? '');
  const [selectedBenchmarkKey, setSelectedBenchmarkKey] = React.useState<string | null>(null);
  const [selectedCategoryKey, setSelectedCategoryKey] = React.useState<string | null>(null);
  const [showAllBenchmarks, setShowAllBenchmarks] = React.useState(false);
  const [showStatusModal, setShowStatusModal] = React.useState(false);
  const collectionCategories = React.useMemo(
    () => (job?.collection && providersLoaded ? getCollectionResultCategories(job, providers) : []),
    [job, providers, providersLoaded],
  );
  const activeCategory =
    collectionCategories.find((category) => category.key === selectedCategoryKey) ??
    collectionCategories.at(0);

  React.useEffect(() => {
    if (benchmarkKeys.length > 0) {
      setSelectedBenchmarkKey((prev) =>
        prev === null || !benchmarkKeys.includes(prev) ? benchmarkKeys[0] : prev,
      );
    } else {
      setSelectedBenchmarkKey(null);
    }
  }, [benchmarkKeys]);

  React.useEffect(() => {
    setSelectedCategoryKey(null);
    setShowAllBenchmarks(false);
  }, [jobId]);

  const visibleBenchmarkIndices = benchmarks
    .map((_, index) => index)
    .slice(0, showAllBenchmarks ? undefined : DEFAULT_VISIBLE_BENCHMARKS);

  const hiddenCount = Math.max(0, benchmarks.length - DEFAULT_VISIBLE_BENCHMARKS);
  const effectiveSelectedBenchmarkKey =
    activeCategory &&
    !activeCategory.benchmarks.some((benchmark) => benchmark.key === selectedBenchmarkKey)
      ? (activeCategory.benchmarks.at(0)?.key ?? null)
      : selectedBenchmarkKey;

  const isSingleBenchmarkResult = !job?.collection && benchmarks.length === 1;

  const evaluationName = job ? getEvaluationName(job) : '';
  const duration = job
    ? formatDuration(job.resource.created_at, job.resource.updated_at)
    : undefined;

  // Resolve the selected benchmark object and its occurrence index from the composite key.
  const { selectedBenchmark, selectedOccurrenceIndex } = React.useMemo(() => {
    if (!effectiveSelectedBenchmarkKey) {
      return { selectedBenchmark: undefined, selectedOccurrenceIndex: undefined };
    }
    const idx = benchmarkKeys.indexOf(effectiveSelectedBenchmarkKey);
    if (idx < 0) {
      return { selectedBenchmark: undefined, selectedOccurrenceIndex: undefined };
    }
    const bm = benchmarks[idx];
    return { selectedBenchmark: bm, selectedOccurrenceIndex: bm.benchmark_index ?? idx };
  }, [effectiveSelectedBenchmarkKey, benchmarkKeys, benchmarks]);
  const selectedProviderId =
    benchmarkProviderIds[benchmarkKeys.indexOf(effectiveSelectedBenchmarkKey ?? '')];
  const selectedProvider = providers.find(
    (provider) => provider.resource.id === selectedProviderId,
  );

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

  const mlflowRunTabs =
    deploymentMode === DeploymentMode.Federated && mlflowExperimentId && mlflowRunId ? (
      <div
        className={`eval-hub-results__mlflow-tabs ${job.collection ? 'eval-hub-results__collection-mlflow-tabs' : 'pf-v6-u-mt-lg'}`}
        data-testid="mlflow-run-tabs-section"
      >
        <MlflowRunTabs
          experimentId={mlflowExperimentId}
          runUuid={mlflowRunId}
          workspace={namespace}
        />
      </div>
    ) : null;

  const metadataRow = job ? (
    <Flex
      gap={{ default: 'gapMd' }}
      alignItems={{ default: 'alignItemsCenter' }}
      className="pf-v6-u-mt-md"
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

  const renderBenchmarkCard = (index: number) => {
    if (!job) {
      return null;
    }
    const benchmark = benchmarks[index];
    const cardKey = benchmarkKeys[index];
    const provider = providers.find((item) => item.resource.id === benchmarkProviderIds[index]);
    return (
      <BenchmarkResultCard
        key={cardKey}
        benchmarkId={benchmark.id}
        benchmarkIndex={benchmark.benchmark_index}
        occurrenceIndex={index}
        job={job}
        provider={provider}
        isSelected={effectiveSelectedBenchmarkKey === cardKey}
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
  };

  const collectionBenchmarkDetails =
    job?.collection && selectedBenchmark ? (
      <div
        className="eval-hub-results__collection-benchmark-details"
        data-testid={`benchmark-details-${selectedBenchmark.id}-${selectedOccurrenceIndex}`}
      >
        <BenchmarkResultSummary
          job={job}
          benchmarkId={selectedBenchmark.id}
          benchmarkIndex={selectedOccurrenceIndex}
          provider={selectedProvider}
        />
        {mlflowRunTabs}
      </div>
    ) : null;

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
              <BenchmarkResultSummary
                job={job}
                benchmarkId={benchmarks[0].id}
                benchmarkIndex={benchmarks[0].benchmark_index ?? 0}
                provider={providers.find(
                  (provider) => provider.resource.id === benchmarkProviderIds[0],
                )}
              />
            )}

            {job.collection && (
              <CollectionResultSummary job={job} categories={collectionCategories} />
            )}

            {/* The aggregate score remains available for runs with inline benchmarks. */}
            {!isSingleBenchmarkResult && !job.collection && (
              <div className="pf-v6-u-mb-lg" data-testid="evaluation-score-section">
                <Flex alignItems={{ default: 'alignItemsCenter' }} gap={{ default: 'gapSm' }}>
                  <FlexItem>
                    <Content component="h3">Result</Content>
                  </FlexItem>
                  <FlexItem>
                    <LabelHelpPopover
                      ariaLabel="About result"
                      title="Result"
                      content="Weighted average of benchmark primary metric scores when they share a displayable unit. Otherwise, the number of benchmark thresholds met."
                    />
                  </FlexItem>
                </Flex>
                <Title headingLevel="h2" size="4xl" data-testid="evaluation-score-value">
                  {scoreDisplay}
                </Title>
              </div>
            )}

            {(benchmarks.length > 1 || job.collection) && (
              <section
                id="individual-benchmark-results"
                className="pf-v6-u-mb-lg eval-hub-results__explorer"
                data-testid="benchmarks-grid"
              >
                <Title
                  headingLevel={job.collection ? 'h2' : 'h3'}
                  className={job.collection ? 'pf-v6-u-mb-sm' : 'pf-v6-u-mb-md'}
                >
                  {job.collection ? 'Explore individual benchmark results' : 'Benchmarks'}
                </Title>
                {job.collection && (
                  <Content component="p" className="pf-v6-u-mb-md">
                    Choose a benchmark to review its metrics, traces, and artifacts.
                  </Content>
                )}
                {job.collection && activeCategory && (
                  <Tabs
                    activeKey={activeCategory.key}
                    onSelect={(_event, categoryKey) => setSelectedCategoryKey(String(categoryKey))}
                    aria-label="Benchmark result categories"
                    className="pf-v6-u-mt-lg"
                    data-testid="collection-category-tabs"
                    inset={{ default: 'insetNone' }}
                    mountOnEnter
                  >
                    {collectionCategories.map((category) => (
                      <Tab
                        key={category.key}
                        eventKey={category.key}
                        title={
                          <TabTitleText>
                            {category.label}{' '}
                            <strong>
                              {category.passed}/{category.total}
                            </strong>
                          </TabTitleText>
                        }
                        data-testid={`collection-category-tab-${category.key}`}
                      >
                        <Gallery
                          hasGutter
                          minWidths={{ default: '250px', lg: '400px', '2xl': '500px' }}
                          className="eval-hub-results__category-gallery"
                        >
                          {category.benchmarks.map(({ occurrenceIndex }) =>
                            renderBenchmarkCard(occurrenceIndex),
                          )}
                        </Gallery>
                      </Tab>
                    ))}
                  </Tabs>
                )}
                {!activeCategory && (
                  <>
                    <Gallery hasGutter minWidths={{ default: '250px' }}>
                      {visibleBenchmarkIndices.map(renderBenchmarkCard)}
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
                  </>
                )}
                {collectionBenchmarkDetails}
              </section>
            )}

            {!isSingleBenchmarkResult && !job.collection && selectedBenchmark && (
              <div className="eval-hub-results__selected-benchmark">
                <BenchmarkResultDetails
                  benchmarkId={selectedBenchmark.id}
                  benchmarkIndex={selectedOccurrenceIndex}
                  job={job}
                  provider={selectedProvider}
                />
              </div>
            )}

            {!job.collection && mlflowRunTabs}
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
