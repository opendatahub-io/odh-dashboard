import type { ComponentStageMap } from '~/app/hooks/useComponentStageMap';
import type { PipelineRun } from '~/app/types';
import type { AutoragPattern } from '~/app/types/autoragPattern';
import { getPipelineSummaryDetails } from '~/app/components/run-results/pipelineSummaryMetadata';
import { DEFAULT_OPTIMIZATION_METRIC, OPTIMIZATION_METRIC_LABELS } from '~/app/utilities/const';

/* eslint-disable camelcase */

const mockPattern = (name: string): AutoragPattern => ({
  name,
  iteration: 0,
  max_combinations: 1,
  duration_seconds: 12,
  settings: {
    chunking: { method: 'fixed', chunk_size: 512, chunk_overlap: 50 },
    embedding: {
      model_id: 'embed-model',
      embedding_params: {
        embedding_dimension: 768,
      },
    },
    retrieval: { method: 'vector', number_of_chunks: 5 },
    generation: {
      model_id: 'gen-model',
    },
  },
  evaluation: { metrics: [] },
});

const mockStageMap: ComponentStageMap = {
  pipeline_id: 'documents-rag-optimization-pipeline',
  description: 'AutoRAG pipeline',
  kfp_run_id: 'run-123',
  published_at: '2026-06-04T17:47:14.948493Z',
  components: [
    {
      id: 'rag_templates_optimization',
      description: 'RAG templates optimization',
      stages: [
        {
          id: 'optimize_templates',
          description: 'Evaluate candidate RAG pattern configurations',
          status: 'completed',
          selected_patterns: ['Pattern1', 'Pattern2', 'Pattern3'],
        },
      ],
    },
  ],
};

const mockPipelineRun: PipelineRun = {
  run_id: 'run-123',
  display_name: 'Test run',
  created_at: '2026-06-04T17:47:14.948493Z',
  finished_at: '2026-06-04T17:50:10.290690Z',
  state: 'SUCCEEDED',
};

const patterns = {
  Pattern1: mockPattern('Pattern1'),
  Pattern2: mockPattern('Pattern2'),
};

describe('getPipelineSummaryDetails', () => {
  it('returns pipeline summary fields for a successful run', () => {
    const details = getPipelineSummaryDetails(mockPipelineRun, mockStageMap, patterns, 'Pattern1');

    expect(details).toEqual([
      { label: 'Total run time', value: '2 m 55 s' },
      {
        label: 'Patterns evaluated',
        value: '2',
        help: {
          header: 'Pattern',
          body: 'A specific combination of chunking, embedding, retrieval, and generation settings being tested.',
        },
      },
      {
        label: 'Winning pattern',
        value: 'Pattern\u00a0A',
        help: {
          header: 'Winning pattern',
          body: 'The configuration that achieved the highest evaluation score during optimization.',
        },
      },
      {
        label: 'Evaluation metric',
        value: `${OPTIMIZATION_METRIC_LABELS[DEFAULT_OPTIMIZATION_METRIC]} (custom)`,
      },
    ]);
  });

  it('falls back to loaded pattern count when stage map has no selected_patterns', () => {
    const stageMap: ComponentStageMap = {
      ...mockStageMap,
      components: [
        {
          ...mockStageMap.components[0],
          stages: [],
        },
      ],
    };

    const details = getPipelineSummaryDetails(mockPipelineRun, stageMap, patterns, 'Pattern1');

    expect(details.find((detail) => detail.label === 'Patterns evaluated')?.value).toBe('2');
  });

  it('counts only unique non-empty selected_patterns that exist in patterns and falls back when none remain', () => {
    const stageMapWithJunk = {
      ...mockStageMap,
      components: [
        {
          ...mockStageMap.components[0],
          stages: [
            {
              ...mockStageMap.components[0].stages[0],
              selected_patterns: [
                'Pattern1',
                '',
                'Pattern1',
                42,
                null,
                'Pattern2',
                'MissingPattern',
              ],
            },
          ],
        },
      ],
    } as unknown as ComponentStageMap;

    const detailsWithJunk = getPipelineSummaryDetails(mockPipelineRun, stageMapWithJunk, patterns);
    expect(detailsWithJunk.find((detail) => detail.label === 'Patterns evaluated')?.value).toBe(
      '2',
    );

    const detailsWithNoMatchingKeys = getPipelineSummaryDetails(
      mockPipelineRun,
      stageMapWithJunk,
      {},
    );
    expect(
      detailsWithNoMatchingKeys.find((detail) => detail.label === 'Patterns evaluated')?.value,
    ).toBe('—');

    const stageMapWithoutValid = {
      ...mockStageMap,
      components: [
        {
          ...mockStageMap.components[0],
          stages: [
            {
              ...mockStageMap.components[0].stages[0],
              selected_patterns: ['', 42, null, '', 'MissingPattern'],
            },
          ],
        },
      ],
    } as unknown as ComponentStageMap;

    const detailsWithoutValid = getPipelineSummaryDetails(
      mockPipelineRun,
      stageMapWithoutValid,
      patterns,
    );
    expect(detailsWithoutValid.find((detail) => detail.label === 'Patterns evaluated')?.value).toBe(
      '2',
    );
  });

  it('uses em dashes when data is unavailable', () => {
    const details = getPipelineSummaryDetails(undefined, undefined, {});

    expect(details).toEqual([
      { label: 'Total run time', value: '—' },
      {
        label: 'Patterns evaluated',
        value: '—',
        help: {
          header: 'Pattern',
          body: 'A specific combination of chunking, embedding, retrieval, and generation settings being tested.',
        },
      },
      {
        label: 'Winning pattern',
        value: '—',
        help: {
          header: 'Winning pattern',
          body: 'The configuration that achieved the highest evaluation score during optimization.',
        },
      },
      {
        label: 'Evaluation metric',
        value: `${OPTIMIZATION_METRIC_LABELS[DEFAULT_OPTIMIZATION_METRIC]} (custom)`,
      },
    ]);
  });

  it('should skip malformed components and stages without throwing', () => {
    const stageMap = {
      ...mockStageMap,
      components: [
        null,
        undefined,
        'not-a-component',
        {
          id: 'rag_templates_optimization',
          description: '',
          stages: null,
        },
        {
          id: 'rag_templates_optimization',
          description: '',
          stages: [
            null,
            { id: 'optimize_templates', selected_patterns: ['Pattern1'] },
            {
              id: 'optimize_templates',
              description: 'Evaluate candidate RAG pattern configurations',
              selected_patterns: ['Pattern1'],
            },
          ],
        },
      ],
    } as unknown as ComponentStageMap;

    const details = getPipelineSummaryDetails(mockPipelineRun, stageMap, patterns, 'Pattern1');

    expect(details.find((detail) => detail.label === 'Patterns evaluated')?.value).toBe('1');
  });

  it('does not use pattern count as evaluated when no observed data exists and no patterns loaded', () => {
    const details = getPipelineSummaryDetails(mockPipelineRun, undefined, {});

    expect(details.find((detail) => detail.label === 'Patterns evaluated')?.value).toBe('—');
  });

  it('resolves the winning pattern display name from bestPatternKey', () => {
    const details = getPipelineSummaryDetails(mockPipelineRun, mockStageMap, patterns, 'Pattern2');

    expect(details.find((detail) => detail.label === 'Winning pattern')?.value).toBe(
      'Pattern\u00a0B',
    );
  });

  it('does not use stage-map best_pattern metadata when rank one is provided', () => {
    const stageMap: ComponentStageMap = {
      ...mockStageMap,
      components: [
        ...mockStageMap.components,
        {
          id: 'leaderboard_evaluation',
          description: 'Leaderboard',
          stages: [
            {
              id: 'build_leaderboard',
              description: 'Build leaderboard',
              status: 'completed',
              metadata: { best_pattern: 'Pattern2' },
            },
          ],
        },
      ],
    };

    const details = getPipelineSummaryDetails(mockPipelineRun, stageMap, patterns, 'Pattern1');

    expect(details.find((detail) => detail.label === 'Winning pattern')?.value).toBe(
      'Pattern\u00a0A',
    );
  });

  it('uses objective fallback rank one when stage-map best_pattern disagrees', () => {
    const ranklessPatterns = {
      Pattern1: {
        ...mockPattern('Pattern1'),
        evaluation: {
          metrics: [
            {
              name: 'faithfulness',
              evaluator: 'unitxt',
              optimization_metric: true,
              scores: { mean: 0.95, ci_low: 0.9, ci_high: 0.99 },
            },
          ],
        },
      },
      Pattern2: {
        ...mockPattern('Pattern2'),
        evaluation: {
          metrics: [
            {
              name: 'faithfulness',
              evaluator: 'unitxt',
              optimization_metric: true,
              scores: { mean: 0.1, ci_low: 0.05, ci_high: 0.2 },
            },
          ],
        },
      },
    };

    const stageMap: ComponentStageMap = {
      ...mockStageMap,
      components: [
        ...mockStageMap.components,
        {
          id: 'leaderboard_evaluation',
          description: 'Leaderboard',
          stages: [
            {
              id: 'build_leaderboard',
              description: 'Build leaderboard',
              status: 'completed',
              metadata: { best_pattern: 'Pattern2' },
            },
          ],
        },
      ],
    };

    const details = getPipelineSummaryDetails(
      mockPipelineRun,
      stageMap,
      ranklessPatterns,
      undefined,
      { name: 'faithfulness', evaluator: 'unitxt' },
    );

    expect(details.find((detail) => detail.label === 'Winning pattern')?.value).toBe(
      'Pattern\u00a0A',
    );
  });

  it('uses backend rank one when objective scores disagree', () => {
    const rankedPatterns: Record<string, AutoragPattern> = {
      Pattern1: {
        ...mockPattern('Pattern1'),
        rank: 2,
        evaluation: {
          metrics: [
            {
              name: 'faithfulness',
              evaluator: 'unitxt',
              optimization_metric: true,
              scores: { mean: 0.95, ci_low: 0.9, ci_high: 0.99 },
            },
          ],
        },
      },
      Pattern2: {
        ...mockPattern('Pattern2'),
        rank: 1,
        evaluation: {
          metrics: [
            {
              name: 'faithfulness',
              evaluator: 'unitxt',
              optimization_metric: true,
              scores: { mean: 0.1, ci_low: 0.05, ci_high: 0.2 },
            },
          ],
        },
      },
    };

    const details = getPipelineSummaryDetails(
      mockPipelineRun,
      mockStageMap,
      rankedPatterns,
      undefined,
      { name: 'faithfulness', evaluator: 'unitxt' },
    );

    expect(details.find((detail) => detail.label === 'Winning pattern')?.value).toBe(
      'Pattern\u00a0B',
    );
  });

  it('shows em dash when bestPatternKey is missing from patterns', () => {
    const details = getPipelineSummaryDetails(
      mockPipelineRun,
      mockStageMap,
      patterns,
      'NotAPattern',
    );

    expect(details.find((detail) => detail.label === 'Winning pattern')?.value).toBe('—');
  });

  it('shows em dash when bestPatternKey is undefined', () => {
    const details = getPipelineSummaryDetails(mockPipelineRun, mockStageMap, patterns, undefined);

    expect(details.find((detail) => detail.label === 'Winning pattern')?.value).toBe('—');
  });

  it('formats the evaluation metric from pipeline run parameters', () => {
    const pipelineRunWithMetric: PipelineRun = {
      ...mockPipelineRun,
      runtime_config: { parameters: { optimization_metric: 'answer_correctness' } },
    };

    const details = getPipelineSummaryDetails(
      pipelineRunWithMetric,
      mockStageMap,
      patterns,
      undefined,
      {
        name: 'answer_correctness',
      },
    );

    expect(details.find((detail) => detail.label === 'Evaluation metric')?.value).toBe(
      'Answer correctness',
    );
  });

  it('includes the evaluator for the optimization metric when pattern metadata provides it', () => {
    const details = getPipelineSummaryDetails(
      {
        ...mockPipelineRun,
        runtime_config: { parameters: { optimization_metric: 'faithfulness' } },
      },
      mockStageMap,
      {
        Pattern1: {
          ...mockPattern('Pattern1'),
          evaluation: {
            metrics: [
              {
                name: 'faithfulness',
                evaluator: 'ragas',
                optimization_metric: true,
                scores: { mean: 0.77, ci_low: 0.6, ci_high: 0.9 },
              },
            ],
          },
        },
      },
      undefined,
      { name: 'faithfulness', evaluator: 'ragas' },
    );

    expect(details.find((detail) => detail.label === 'Evaluation metric')?.value).toBe(
      'Faithfulness (RAGAS)',
    );
  });

  it.each([
    {
      runtimeMetric: 'unitxt:faithfulness',
      optimizationMetric: { name: 'faithfulness', evaluator: 'unitxt' },
      expectedLabel: 'Faithfulness (Unitxt)',
    },
    {
      runtimeMetric: 'ragas:faithfulness',
      optimizationMetric: { name: 'faithfulness', evaluator: 'ragas' },
      expectedLabel: 'Faithfulness (RAGAS)',
    },
  ])(
    'renders qualified runtime metric $runtimeMetric',
    ({ runtimeMetric, optimizationMetric, expectedLabel }) => {
      const details = getPipelineSummaryDetails(
        {
          ...mockPipelineRun,
          runtime_config: { parameters: { optimization_metric: runtimeMetric } },
        },
        mockStageMap,
        patterns,
        undefined,
        optimizationMetric,
      );

      expect(details.find((detail) => detail.label === 'Evaluation metric')?.value).toBe(
        expectedLabel,
      );
    },
  );
});
