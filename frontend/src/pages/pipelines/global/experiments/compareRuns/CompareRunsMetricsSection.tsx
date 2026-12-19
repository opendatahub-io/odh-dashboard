import React from 'react';
import * as _ from 'lodash-es';
import {
  ExpandableSection,
  Stack,
  Tab,
  TabContentBody,
  TabTitleText,
  Tabs,
} from '@patternfly/react-core';
import { useCompareRuns } from '#~/concepts/pipelines/content/compareRuns/CompareRunsContext';
import {
  MetricSectionTabLabels,
  MetricsType,
} from '#~/concepts/pipelines/content/compareRuns/metricsSection/const';
import { filterCompareArtifacts } from '#~/concepts/pipelines/content/compareRuns/metricsSection/utils';
import useCompareRunArtifacts from '#~/concepts/pipelines/content/compareRuns/metricsSection/useCompareRunArtifacts';
import ScalarMetricTable from '#~/concepts/pipelines/content/compareRuns/metricsSection/scalar/ScalarMetricTable';
import RocCurveCompare from '#~/concepts/pipelines/content/compareRuns/metricsSection/roc/RocCurveCompare';
import ConfusionMatrixCompare from '#~/concepts/pipelines/content/compareRuns/metricsSection/confusionMatrix/ConfusionMatrixCompare';
import MarkdownCompare from '#~/concepts/pipelines/content/compareRuns/metricsSection/markdown/MarkdownCompare';
import useFetchMarkdownMaps from '#~/concepts/pipelines/content/compareRuns/metricsSection/markdown/useFetchMarkdownMaps';
import { CompareRunArtifacts } from '#~/concepts/pipelines/content/compareRuns/metricsSection/types';
import { CompareRunArtifactsAlert } from '#~/concepts/pipelines/content/compareRuns/metricsSection/CompareRunArtifactsAlert';

export const CompareRunMetricsSection: React.FunctionComponent = () => {
  const { runs, selectedRuns } = useCompareRuns();
  const [compareLoad, compareRunsLoaded, , refreshCompareRuns] = useCompareRunArtifacts(runs);
  const compareRuns = compareLoad.runs;
  const [isSectionOpen, setIsSectionOpen] = React.useState(true);
  const [activeTabKey, setActiveTabKey] = React.useState<string | number>(
    MetricSectionTabLabels.SCALAR,
  );

  // Keep this tuple intact. Rest-destructuring it would allocate a new array every render
  // and reset ROC curve selection when another tab re-renders this section.
  const artifactGroups = React.useMemo((): [
    CompareRunArtifacts[],
    CompareRunArtifacts[],
    CompareRunArtifacts[],
    CompareRunArtifacts[],
    CompareRunArtifacts[],
  ] => {
    if (!compareRunsLoaded) {
      const none: CompareRunArtifacts[] = [];
      return [none, none, none, none, none];
    }

    return [
      filterCompareArtifacts(compareRuns, MetricsType.MARKDOWN),
      filterCompareArtifacts(compareRuns, MetricsType.HTML),
      filterCompareArtifacts(compareRuns, MetricsType.SCALAR_METRICS),
      filterCompareArtifacts(compareRuns, MetricsType.CONFUSION_MATRIX),
      filterCompareArtifacts(compareRuns, MetricsType.ROC_CURVE),
    ];
  }, [compareRuns, compareRunsLoaded]);
  const markdownArtifacts = artifactGroups[0];
  const htmlArtifacts = artifactGroups[1];

  const {
    configMap: markdownConfigMap,
    configsLoaded: markdownLoaded,
    runMap: markdownRunMap,
  } = useFetchMarkdownMaps(markdownArtifacts);
  const {
    configMap: htmlConfigMap,
    configsLoaded: htmlLoaded,
    runMap: htmlRunMap,
  } = useFetchMarkdownMaps(htmlArtifacts);
  const selectedIds = React.useMemo(() => selectedRuns.map((run) => run.run_id), [selectedRuns]);
  const selectedMarkdownConfigMap = React.useMemo(
    () => _.pick(markdownConfigMap, selectedIds),
    [markdownConfigMap, selectedIds],
  );
  const selectedMarkdownRunMap = React.useMemo(
    () => _.pick(markdownRunMap, selectedIds),
    [markdownRunMap, selectedIds],
  );
  const selectedHtmlConfigMap = React.useMemo(
    () => _.pick(htmlConfigMap, selectedIds),
    [htmlConfigMap, selectedIds],
  );
  const selectedHtmlRunMap = React.useMemo(
    () => _.pick(htmlRunMap, selectedIds),
    [htmlRunMap, selectedIds],
  );

  const isEmpty = selectedRuns.length === 0;

  const filterSelected = React.useCallback(
    (runArtifacts: CompareRunArtifacts) =>
      selectedRuns.some((run) => run.run_id === runArtifacts.run.run_id),
    [selectedRuns],
  );

  const [scalarMetricsArtifactData, confusionMatrixArtifactData, rocCurveArtifactData] =
    React.useMemo(
      () =>
        [artifactGroups[2], artifactGroups[3], artifactGroups[4]].map((artifacts) =>
          artifacts.filter(filterSelected),
        ),
      [artifactGroups, filterSelected],
    );

  return (
    <ExpandableSection
      toggleText="Metrics"
      onToggle={(_event, isOpen) => setIsSectionOpen(isOpen)}
      isExpanded={isSectionOpen}
      isIndented
      data-testid="compare-runs-metrics-content"
    >
      <Stack hasGutter>
        <CompareRunArtifactsAlert
          runs={runs}
          failedRunIds={compareRunsLoaded ? compareLoad.failedRunIds : []}
          partialRunIds={compareRunsLoaded ? compareLoad.partialRunIds : []}
          onRetry={() => {
            void refreshCompareRuns();
          }}
        />
        <Tabs activeKey={activeTabKey} onSelect={(_e, key) => setActiveTabKey(key)}>
          <Tab
            eventKey={MetricSectionTabLabels.SCALAR}
            title={<TabTitleText>{MetricSectionTabLabels.SCALAR}</TabTitleText>}
            data-testid="compare-runs-scalar-metrics-tab"
          >
            <TabContentBody hasPadding data-testid="compare-runs-scalar-metrics-tab-content">
              <ScalarMetricTable
                runArtifacts={scalarMetricsArtifactData}
                isEmpty={isEmpty}
                isLoaded={compareRunsLoaded}
              />
            </TabContentBody>
          </Tab>
          <Tab
            eventKey={MetricSectionTabLabels.CONFUSION_MATRIX}
            title={<TabTitleText>{MetricSectionTabLabels.CONFUSION_MATRIX}</TabTitleText>}
            data-testid="compare-runs-confusion-matrix-tab"
          >
            <TabContentBody hasPadding data-testid="compare-runs-confusion-matrix-tab-content">
              <ConfusionMatrixCompare
                runArtifacts={confusionMatrixArtifactData}
                isEmpty={isEmpty}
                isLoaded={compareRunsLoaded}
              />
            </TabContentBody>
          </Tab>
          <Tab
            eventKey={MetricSectionTabLabels.ROC_CURVE}
            title={<TabTitleText>{MetricSectionTabLabels.ROC_CURVE}</TabTitleText>}
            data-testid="compare-runs-roc-curve-tab"
          >
            <TabContentBody hasPadding data-testid="compare-runs-roc-curve-tab-content">
              <RocCurveCompare
                runArtifacts={rocCurveArtifactData}
                isEmpty={isEmpty}
                isLoaded={compareRunsLoaded}
              />
            </TabContentBody>
          </Tab>
          <Tab
            eventKey={MetricSectionTabLabels.MARKDOWN}
            title={<TabTitleText>{MetricSectionTabLabels.MARKDOWN}</TabTitleText>}
            data-testid="compare-runs-markdown-tab"
          >
            <TabContentBody hasPadding data-testid="compare-runs-markdown-tab-content">
              <MarkdownCompare
                configMap={selectedMarkdownConfigMap}
                runMap={selectedMarkdownRunMap}
                isEmpty={isEmpty}
                isLoaded={compareRunsLoaded && markdownLoaded}
              />
            </TabContentBody>
          </Tab>
          <Tab
            eventKey={MetricSectionTabLabels.HTML}
            title={<TabTitleText>{MetricSectionTabLabels.HTML}</TabTitleText>}
            data-testid="compare-runs-html-tab"
          >
            <TabContentBody hasPadding data-testid="compare-runs-html-tab-content">
              <MarkdownCompare
                configMap={selectedHtmlConfigMap}
                runMap={selectedHtmlRunMap}
                isEmpty={isEmpty}
                isLoaded={compareRunsLoaded && htmlLoaded}
              />
            </TabContentBody>
          </Tab>
        </Tabs>
      </Stack>
    </ExpandableSection>
  );
};
