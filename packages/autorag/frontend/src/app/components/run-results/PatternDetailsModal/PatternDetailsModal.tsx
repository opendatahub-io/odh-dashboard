import { useTrackEvent } from '@odh-dashboard/analytics/react';
import React from 'react';
import ReactDOM from 'react-dom';
import {
  Button,
  Content,
  ContentVariants,
  Flex,
  FlexItem,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  ModalVariant,
  Popover,
  Switch,
  Title,
} from '@patternfly/react-core';
import { OutlinedQuestionCircleIcon } from '@patternfly/react-icons';
import classNames from 'classnames';
import type {
  AutoragPattern,
  MetricReference,
  PatternDataBundle,
  TabDefinition,
} from '~/app/types/autoragPattern';
import { usePatternEvaluationResults } from '~/app/hooks/usePatternEvaluationResults';
import { formatPatternName } from '~/app/utilities/utils';
import {
  computePatternRankMap,
  formatMetricValue,
  getObjectiveMetric,
  getOptimizedScore,
  metricLabel,
} from '~/app/utilities/metricUtils';
import { DEFAULT_OPTIMIZATION_METRIC } from '~/app/utilities/const';
import {
  fireAutoragPatternsCompared,
  fireAutoragPatternDetailsDownloadInitiated,
} from '~/app/utilities/tracking';
import { getVisibleTabs, OVERVIEW_KEY, SAMPLE_QA_KEY } from './tabConfig';
import PatternDetailsModalHeader from './PatternDetailsModalHeader';
import PatternComparisonSelectModal from './PatternComparisonSelectModal';
import { buildTopLevelFields } from './tabs/PatternInformationTab';
import { settingsSectionEntries } from './tabs/KeyValueTab';
import KeyValueList from './components/KeyValueList';
import ComparisonKeyValueList from './components/ComparisonKeyValueList';
import ConfidenceIntervalChart, {
  hasConfidenceIntervalData,
} from './components/ConfidenceIntervalChart';
import './PatternDetailsModal.scss';

export type PatternDetailsModalProps = {
  isOpen: boolean;
  onClose: () => void;
  patterns: AutoragPattern[];
  patternKeys?: string[];
  selectedIndex: number;
  rank?: number;
  patternRankMap?: Partial<Record<string, number>>;
  optimizationMetric?: MetricReference;
  onPatternChange: (index: number) => void;
  namespace?: string;
  ragPatternsBasePath?: string;
  databaseSecretName?: string;
  maasSecretName?: string;
  onSaveNotebook?: (patternName: string, notebookType: 'indexing' | 'inference') => void;
  onTryPattern?: (patternName: string) => void;
  onViewCode?: (patternName: string) => void;
  onRunIndexingPipeline?: (patternName: string) => void;
};

/** Group tabs by their section for sidebar rendering. */
function groupTabsBySection(tabs: TabDefinition[]): Map<string, TabDefinition[]> {
  const groups = new Map<string, TabDefinition[]>();
  for (const tab of tabs) {
    const existing = groups.get(tab.section) ?? [];
    existing.push(tab);
    groups.set(tab.section, existing);
  }
  return groups;
}

const PatternDetailsModal: React.FC<PatternDetailsModalProps> = ({
  isOpen,
  onClose,
  patterns,
  patternKeys = patterns.map((_, index) => String(index)),
  selectedIndex,
  rank,
  patternRankMap,
  optimizationMetric,
  onPatternChange,
  namespace,
  ragPatternsBasePath,
  databaseSecretName,
  maasSecretName,
  onSaveNotebook,
  onTryPattern,
  onViewCode,
  onRunIndexingPipeline,
}) => {
  const trackEvent = useTrackEvent();
  const [activeTabKey, setActiveTabKey] = React.useState<string>(OVERVIEW_KEY);
  const [isPrinting, setIsPrinting] = React.useState(false);

  // Comparison state
  const [comparisonEnabled, setComparisonEnabled] = React.useState(false);
  const [comparisonPatternIndex, setComparisonPatternIndex] = React.useState<number | null>(null);
  const [isComparisonSelectOpen, setIsComparisonSelectOpen] = React.useState(false);

  const data = patterns[selectedIndex];
  const rankMap = React.useMemo<Partial<Record<string, number>>>(
    () =>
      patternRankMap ??
      computePatternRankMap(
        Object.fromEntries(patterns.map((pattern, index) => [patternKeys[index], pattern])),
        optimizationMetric ?? DEFAULT_OPTIMIZATION_METRIC,
      ),
    [patterns, patternKeys, optimizationMetric, patternRankMap],
  );

  // Primary pattern evaluation results
  const {
    data: primaryEvaluationResults,
    isLoading: primaryEvaluationLoading,
    isError: primaryEvaluationError,
  } = usePatternEvaluationResults(namespace, ragPatternsBasePath, data.name, isOpen);

  // Comparison pattern evaluation results
  const comparisonPatternData =
    comparisonEnabled && comparisonPatternIndex !== null ? patterns[comparisonPatternIndex] : null;

  const {
    data: comparisonEvaluationResults,
    isLoading: comparisonEvaluationLoading,
    isError: comparisonEvaluationError,
  } = usePatternEvaluationResults(
    namespace,
    ragPatternsBasePath,
    comparisonPatternData?.name ?? '',
    isOpen && !!comparisonPatternData,
  );

  // Reset state when modal opens
  const prevIsOpen = React.useRef(false);
  React.useEffect(() => {
    if (isOpen && !prevIsOpen.current) {
      setActiveTabKey(OVERVIEW_KEY);
      setComparisonEnabled(false);
      setComparisonPatternIndex(null);
    }
    prevIsOpen.current = isOpen;
  }, [isOpen]);

  // Print handling
  React.useEffect(() => {
    if (!isPrinting) {
      return;
    }
    const handleAfterPrint = () => setIsPrinting(false);
    window.addEventListener('afterprint', handleAfterPrint);
    window.print();
    return () => {
      window.removeEventListener('afterprint', handleAfterPrint);
    };
  }, [isPrinting]);

  // Build tab list — keep the tab visible on error so activeTabKey stays consistent
  const showSampleQA =
    primaryEvaluationLoading ||
    primaryEvaluationError ||
    (primaryEvaluationResults && primaryEvaluationResults.length > 0);
  const settingsKeys = React.useMemo(() => new Set(Object.keys(data.settings)), [data.settings]);
  const visibleTabs = React.useMemo(
    () => getVisibleTabs(settingsKeys, !!showSampleQA),
    [settingsKeys, showSampleQA],
  );
  const groupedTabs = React.useMemo(() => groupTabsBySection(visibleTabs), [visibleTabs]);

  React.useEffect(() => {
    if (!visibleTabs.some((t) => t.key === activeTabKey)) {
      setActiveTabKey(OVERVIEW_KEY);
    }
  }, [visibleTabs, activeTabKey]);

  const activeTab =
    visibleTabs.find((t) => t.key === activeTabKey) ??
    visibleTabs.find((t) => t.key === OVERVIEW_KEY);
  const ActiveComponent = activeTab?.component;

  // Build pattern data bundles for tab components
  const primaryBundle: PatternDataBundle = React.useMemo(
    () => ({
      pattern: data,
      rank,
      evaluationResults: primaryEvaluationResults || undefined,
      isEvaluationLoading: primaryEvaluationLoading,
      isEvaluationError: primaryEvaluationError,
    }),
    [data, rank, primaryEvaluationResults, primaryEvaluationLoading, primaryEvaluationError],
  );

  const comparisonBundle: PatternDataBundle | null = React.useMemo(() => {
    if (!comparisonEnabled || !comparisonPatternData) {
      return null;
    }
    return {
      pattern: comparisonPatternData,
      rank: rankMap[patternKeys[comparisonPatternIndex!]],
      evaluationResults: comparisonEvaluationResults || undefined,
      isEvaluationLoading: comparisonEvaluationLoading,
      isEvaluationError: comparisonEvaluationError,
    };
  }, [
    comparisonEnabled,
    comparisonPatternData,
    comparisonPatternIndex,
    patternKeys,
    rankMap,
    comparisonEvaluationResults,
    comparisonEvaluationLoading,
    comparisonEvaluationError,
  ]);

  const handleToggleComparison = React.useCallback(() => {
    if (comparisonEnabled) {
      setComparisonEnabled(false);
      setComparisonPatternIndex(null);
    } else {
      setIsComparisonSelectOpen(true);
    }
  }, [comparisonEnabled]);

  return (
    <>
      <Modal
        variant={ModalVariant.large}
        isOpen={isOpen}
        onClose={onClose}
        className="autorag-pattern-details-modal"
        data-testid="pattern-details-modal"
      >
        <ModalHeader title="Pattern Details" />
        <ModalBody>
          <PatternDetailsModalHeader
            patterns={patterns}
            selectedIndex={selectedIndex}
            rank={rank}
            optimizationMetric={optimizationMetric}
            onPatternChange={onPatternChange}
            onDownload={() => {
              fireAutoragPatternDetailsDownloadInitiated(trackEvent);
              setIsPrinting(true);
            }}
            onSaveNotebook={onSaveNotebook}
            onTryPattern={
              onTryPattern
                ? (patternName) => {
                    onClose();
                    onTryPattern(patternName);
                  }
                : undefined
            }
            onViewCode={
              onViewCode
                ? (patternName) => {
                    onClose();
                    onViewCode(patternName);
                  }
                : undefined
            }
            onRunIndexingPipeline={
              onRunIndexingPipeline
                ? (patternName) => {
                    onClose();
                    onRunIndexingPipeline(patternName);
                  }
                : undefined
            }
            databaseSecretName={databaseSecretName}
            maasSecretName={maasSecretName}
            comparisonEnabled={comparisonEnabled}
            comparisonPatternIndex={comparisonPatternIndex}
          />
          <Flex
            alignItems={{ default: 'alignItemsStretch' }}
            className="autorag-pattern-details-grid"
            data-testid="pattern-details-nav"
          >
            <FlexItem
              className="autorag-pattern-details-sidebar"
              role="tablist"
              aria-orientation="vertical"
              aria-label="Pattern detail sections"
            >
              {[...groupedTabs.entries()].map(([section, tabs]) => (
                <div key={section}>
                  <div className="autorag-pattern-details-sidebar-section">{section}</div>
                  <ul className="autorag-pattern-details-nav-list">
                    {tabs.map((tab) => (
                      <li key={tab.key} role="presentation">
                        <button
                          type="button"
                          role="tab"
                          aria-selected={activeTabKey === tab.key}
                          aria-controls="pattern-details-tabpanel"
                          className={classNames('autorag-pattern-details-nav-item', {
                            'm-active': activeTabKey === tab.key,
                          })}
                          onClick={() => setActiveTabKey(tab.key)}
                          data-testid={`tab-${tab.key}`}
                        >
                          {tab.label}
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </FlexItem>
            <FlexItem
              flex={{ default: 'flex_1' }}
              className="autorag-pattern-details-content-wrapper"
              data-testid="pattern-details-content"
              role="tabpanel"
              id="pattern-details-tabpanel"
              aria-label={activeTab?.label}
            >
              <div className="autorag-pattern-details-content">
                {activeTab && ActiveComponent && (
                  <>
                    <Flex
                      justifyContent={{ default: 'justifyContentSpaceBetween' }}
                      alignItems={{ default: 'alignItemsCenter' }}
                    >
                      <FlexItem>
                        <div className="autorag-pattern-details-tab-title">
                          <Title headingLevel="h2" data-testid="pattern-details-tab-title">
                            {activeTab.label}
                          </Title>
                          <Popover bodyContent={activeTab.tooltip} position="top">
                            <Button
                              variant="plain"
                              aria-label={`${activeTab.label} info`}
                              data-testid="pattern-details-tab-info"
                              icon={<OutlinedQuestionCircleIcon />}
                            />
                          </Popover>
                        </div>
                      </FlexItem>
                      <FlexItem>
                        <Switch
                          id="compare-patterns-toggle"
                          label="Compare patterns"
                          isChecked={comparisonEnabled}
                          onChange={handleToggleComparison}
                          isDisabled={
                            activeTabKey === SAMPLE_QA_KEY &&
                            (primaryEvaluationError || comparisonEvaluationError)
                          }
                          data-testid="compare-patterns-toggle"
                        />
                      </FlexItem>
                    </Flex>
                    {activeTab.description && (
                      <Content
                        component={ContentVariants.p}
                        className="autorag-pattern-details-tab-description"
                      >
                        {activeTab.description}
                      </Content>
                    )}
                    <div className="autorag-pattern-details-tab-content">
                      <ActiveComponent
                        primaryPattern={primaryBundle}
                        comparisonPattern={comparisonBundle}
                        optimizationMetric={optimizationMetric}
                        onChangeComparisonPattern={() => setIsComparisonSelectOpen(true)}
                      />
                    </div>
                  </>
                )}
              </div>
            </FlexItem>
          </Flex>
        </ModalBody>
        <ModalFooter>
          <Button variant="link" onClick={onClose} data-testid="pattern-details-close">
            Close
          </Button>
        </ModalFooter>
      </Modal>

      <PatternComparisonSelectModal
        isOpen={isComparisonSelectOpen}
        onClose={() => {
          setIsComparisonSelectOpen(false);
        }}
        patterns={patterns}
        patternKeys={patternKeys}
        rankMap={rankMap}
        currentPatternIndex={comparisonPatternIndex ?? -1}
        excludePatternIndex={selectedIndex}
        optimizationMetric={optimizationMetric ?? { name: DEFAULT_OPTIMIZATION_METRIC }}
        onSelectPattern={(index) => {
          const comparisonPattern = patterns[index];
          const primaryRank = rankMap[patternKeys[selectedIndex]] ?? rank;
          const comparisonRank = rankMap[patternKeys[index]];
          const getComparisonScore = (pattern: AutoragPattern): number | undefined => {
            const mean = getObjectiveMetric(
              pattern,
              optimizationMetric ?? DEFAULT_OPTIMIZATION_METRIC,
            )?.scores.mean;
            return typeof mean === 'number' && Number.isFinite(mean) ? mean : undefined;
          };
          const comparisonScore = getComparisonScore(comparisonPattern);
          const primaryScore = getComparisonScore(data);
          const hasValidRank = (value: number | undefined): value is number =>
            typeof value === 'number' && Number.isInteger(value) && value > 0;
          if (
            hasValidRank(primaryRank) &&
            hasValidRank(comparisonRank) &&
            typeof primaryScore === 'number' &&
            Number.isFinite(primaryScore) &&
            typeof comparisonScore === 'number' &&
            Number.isFinite(comparisonScore)
          ) {
            fireAutoragPatternsCompared(
              trackEvent,
              comparisonEnabled ? 'changed' : 'initial',
              comparisonRank - primaryRank,
              comparisonScore - primaryScore,
            );
          }
          setComparisonPatternIndex(index);
          setComparisonEnabled(true);
        }}
      />

      {/* Print-only container: portalled to document.body so it sits outside
        the PF modal DOM — avoids backdrop/overflow/centering issues across
        browsers. Each section is rendered as a separate print page. */}
      {isPrinting &&
        ReactDOM.createPortal(
          <div className="odh-autox-print-only" data-testid="print-container">
            <div className="autorag-print-page autorag-print-page--first">
              <div className="autorag-print-header">
                <h1>{formatPatternName(data.name)}</h1>
                <p>
                  {formatPatternName(data.name)} |{' '}
                  {optimizationMetric
                    ? `${metricLabel(optimizationMetric)} (optimized): ${formatMetricValue(
                        getObjectiveMetric(data, optimizationMetric)?.scores.mean ?? 'N/A',
                      )}`
                    : `Final score: ${getOptimizedScore(data)}`}
                </p>
              </div>
              <Title headingLevel="h2">Pattern information</Title>
              {comparisonBundle ? (
                <ComparisonKeyValueList
                  primaryPattern={primaryBundle}
                  comparisonPattern={comparisonBundle}
                  primaryEntries={buildTopLevelFields(data, optimizationMetric)}
                  comparisonEntries={buildTopLevelFields(
                    comparisonBundle.pattern,
                    optimizationMetric,
                  )}
                />
              ) : (
                <KeyValueList entries={buildTopLevelFields(data, optimizationMetric)} />
              )}
            </div>
            {(hasConfidenceIntervalData(data.evaluation.metrics) ||
              (comparisonBundle &&
                hasConfidenceIntervalData(comparisonBundle.pattern.evaluation.metrics))) && (
              <div className="autorag-print-page">
                <div className="autorag-print-header">
                  <h1>{formatPatternName(data.name)}</h1>
                </div>
                {comparisonBundle ? (
                  <ConfidenceIntervalChart
                    scores={data.evaluation.metrics}
                    comparisonScores={comparisonBundle.pattern.evaluation.metrics}
                    primaryLabel={formatPatternName(data.name)}
                    comparisonLabel={formatPatternName(comparisonBundle.pattern.name)}
                  />
                ) : (
                  <ConfidenceIntervalChart scores={data.evaluation.metrics} />
                )}
              </div>
            )}
            {visibleTabs
              .filter((tab) => tab.key !== OVERVIEW_KEY && tab.key !== SAMPLE_QA_KEY)
              .map((tab) => {
                const primaryEntries = settingsSectionEntries(data.settings, tab.key);
                const comparisonEntries = comparisonBundle
                  ? settingsSectionEntries(comparisonBundle.pattern.settings, tab.key)
                  : undefined;
                return (
                  <div key={tab.key} className="autorag-print-page">
                    <div className="autorag-print-header">
                      <h1>{formatPatternName(data.name)}</h1>
                    </div>
                    <Title headingLevel="h2">{tab.label}</Title>
                    {comparisonBundle && comparisonEntries ? (
                      <ComparisonKeyValueList
                        primaryPattern={primaryBundle}
                        comparisonPattern={comparisonBundle}
                        primaryEntries={primaryEntries}
                        comparisonEntries={comparisonEntries}
                      />
                    ) : (
                      <KeyValueList entries={primaryEntries} />
                    )}
                  </div>
                );
              })}
            {primaryEvaluationResults && primaryEvaluationResults.length > 0 && (
              <div className="autorag-print-page">
                <div className="autorag-print-header">
                  <h1>{formatPatternName(data.name)}</h1>
                </div>
                <Title headingLevel="h2">Sample Q&A</Title>
                {primaryEvaluationResults.map((result, index) => (
                  <div key={`print-qa-${result.question_id || index}`} className="pf-v6-u-mb-md">
                    <strong>Question:</strong> {result.question}
                    <br />
                    <strong>Answer:</strong> {result.answer}
                    {result.correct_answers.map((answer, i) => (
                      <div key={`print-answer-${index}-${i}`}>
                        <strong>Expected answer {i + 1}:</strong> {answer}
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            )}
          </div>,
          document.body,
        )}
    </>
  );
};

export default PatternDetailsModal;
