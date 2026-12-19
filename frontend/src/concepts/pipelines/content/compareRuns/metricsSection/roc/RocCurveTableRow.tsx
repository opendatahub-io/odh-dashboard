import React from 'react';
import { Td, Tr } from '@patternfly/react-table';
import { ChartLegend } from '@patternfly/react-charts/victory';
import { CheckboxTd } from '#~/components/table';
import { RocCurveChartColorScale } from '#~/concepts/pipelines/content/artifacts/charts/ROCCurve';
import {
  getCompareArtifactId,
  getCompareArtifactLabel,
} from '#~/concepts/pipelines/content/compareRuns/metricsSection/utils';
import { RocArtifactConfig } from './types';

type RocCurveTableRowProps = {
  isChecked: boolean;
  onToggleCheck: () => void;
  fullArtifactPathAndConfig: RocArtifactConfig;
};

const RocCurveTableRow: React.FC<RocCurveTableRowProps> = ({
  isChecked,
  onToggleCheck,
  fullArtifactPathAndConfig: { artifact, config },
}) => (
  <Tr>
    <CheckboxTd
      id={getCompareArtifactId(artifact)}
      isChecked={isChecked}
      onToggle={onToggleCheck}
    />
    <Td dataLabel="Task > Artifact">{getCompareArtifactLabel(artifact)}</Td>
    <Td dataLabel="Run name">{artifact.run.display_name}</Td>
    <Td dataLabel="Curve legend">
      <ChartLegend
        responsive={false}
        height={20}
        width={20}
        data={[
          {
            name: '',
            symbol: {
              type: 'square',
              fill: RocCurveChartColorScale[config.index % RocCurveChartColorScale.length],
            },
          },
        ]}
      />
    </Td>
  </Tr>
);

export default RocCurveTableRow;
