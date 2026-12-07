import * as React from 'react';
import { Bullseye, Flex, Spinner, Split, SplitItem, Content } from '@patternfly/react-core';
import DashboardHelpTooltip from '@odh-dashboard/ui-core/components/DashboardHelpTooltip';
import { useCheckboxTableBase } from '#~/components/table';
import ROCCurve from '#~/concepts/pipelines/content/artifacts/charts/ROCCurve';
import { CompareRunArtifacts } from '#~/concepts/pipelines/content/compareRuns/metricsSection/types';
import {
  flattenCompareArtifacts,
  getCompareArtifactId,
  getCompareArtifactLabel,
} from '#~/concepts/pipelines/content/compareRuns/metricsSection/utils';
import { CompareRunsEmptyState } from '#~/concepts/pipelines/content/compareRuns/CompareRunsEmptyState';
import { CompareRunsNoMetrics } from '#~/concepts/pipelines/content/compareRuns/CompareRunsNoMetrics';
import { confidenceMetricsValue } from '#~/concepts/pipelines/content/pipelinesDetails/pipelineRun/artifacts/classificationMetadata';
import RocCurveTable from './RocCurveTable';
import { RocArtifactConfig } from './types';
import { buildRocCurveConfig } from './utils';

type RocCurveCompareProps = {
  runArtifacts?: CompareRunArtifacts[];
  isLoaded: boolean;
  isEmpty: boolean;
};

const RocCurveCompare: React.FC<RocCurveCompareProps> = ({ runArtifacts, isLoaded, isEmpty }) => {
  const [search, setSearch] = React.useState<string>('');
  const [selected, setSelected] = React.useState<RocArtifactConfig[]>([]);

  const configs = React.useMemo(() => {
    if (!runArtifacts) {
      return [];
    }

    return flattenCompareArtifacts(runArtifacts).flatMap((artifact, index) => {
      const confidenceMetrics = confidenceMetricsValue(
        artifact.artifact.metadata?.confidenceMetrics,
      );
      if (!confidenceMetrics) {
        return [];
      }
      return [{ artifact, config: buildRocCurveConfig(confidenceMetrics, index) }];
    });
  }, [runArtifacts]);

  // Set the selected artifacts to all by default
  React.useEffect(() => {
    setSelected(configs);
  }, [configs]);

  const checkboxTableProps = useCheckboxTableBase<RocArtifactConfig>(
    configs,
    selected,
    setSelected,
    React.useCallback(({ artifact }) => getCompareArtifactId(artifact), []),
  );

  const filteredConfigs = configs.filter(({ artifact }) =>
    getCompareArtifactLabel(artifact).includes(search),
  );

  if (!isLoaded) {
    return (
      <Bullseye>
        <Spinner />
      </Bullseye>
    );
  }

  if (isEmpty) {
    return <CompareRunsEmptyState data-testid="compare-runs-roc-curve-empty-state" />;
  }
  if (Object.keys(configs).length === 0) {
    return <CompareRunsNoMetrics data-testid="compare-runs-roc-curve-no-data-state" />;
  }

  return (
    <Flex direction={{ default: 'column' }} spaceItems={{ default: 'spaceItemsMd' }}>
      <Split hasGutter>
        <SplitItem>
          <Content component="p">ROC curve: multiple artifacts</Content>
        </SplitItem>
        <SplitItem>
          <DashboardHelpTooltip content="The receiver operating characteristic (ROC) curve shows the performance of a model at varying threshold values by plotting the true positive rate against the false positive rate." />
        </SplitItem>
      </Split>
      <ROCCurve configs={selected.map((r) => r.config)} />
      <RocCurveTable
        fullArtifactPaths={filteredConfigs}
        setSearch={setSearch}
        {...checkboxTableProps}
      />
    </Flex>
  );
};
export default RocCurveCompare;
