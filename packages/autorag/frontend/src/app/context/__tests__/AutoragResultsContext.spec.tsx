/* eslint-disable camelcase */
import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';
import React from 'react';
import {
  AutoragResultsContext,
  useAutoragResultsContext,
  getAutoragContext,
} from '~/app/context/AutoragResultsContext';
import type { AutoragPattern } from '~/app/types/autoragPattern';
import type { PipelineRun } from '~/app/types';

// ============================================================================
// Mock Data
// ============================================================================

const createMockPattern = (name: string, metrics: Record<string, number>): AutoragPattern => ({
  name,
  iteration: 1,
  max_combinations: 10,
  duration_seconds: 120,
  settings: {
    store_binding: {
      provider_type: 'milvus',
      collection_name: 'vs_collection0',
    },
    chunking: {
      method: 'sequential',
      chunk_size: 512,
      chunk_overlap: 50,
    },
    embedding: {
      model_id: 'text-embedding-3',
      distance_metric: 'cosine',
      embedding_params: {
        embedding_dimension: 1536,
        context_length: 8192,
        timeout: null,
        model_type: null,
        provider_id: null,
        provider_resource_id: null,
      },
    },
    retrieval: {
      method: 'simple',
      number_of_chunks: 5,
      search_mode: 'vector',
    },
    generation: {
      model_id: 'llama-3',
      context_template_text: 'Context: {context}',
      user_message_text: 'Question: {question}',
      system_message_text: 'You are a helpful assistant.',
    },
  },
  evaluation: {
    metrics: [
      ...Object.entries(metrics).map(([metricName, value]) => ({
        evaluator: 'unitxt' as const,
        name: metricName,
        scores: { mean: value, ci_high: value + 0.05, ci_low: value - 0.05 },
      })),
      {
        evaluator: 'custom' as const,
        name: 'overall_score',
        scores: { mean: Object.values(metrics)[0] ?? 0, ci_low: null, ci_high: null },
        optimization_metric: true,
      },
    ],
  },
});

const mockPatterns: Record<string, AutoragPattern> = {
  'pattern-1': createMockPattern('Pattern 1', { faithfulness: 0.95, answer_correctness: 0.92 }),
  'pattern-2': createMockPattern('Pattern 2', { faithfulness: 0.88, answer_correctness: 0.85 }),
};

const createMockPipelineRun = (parameters?: Record<string, unknown>): PipelineRun => ({
  run_id: 'run-123',
  display_name: 'Test Run',
  state: 'SUCCEEDED',
  created_at: '2025-01-17T00:00:00Z',
  runtime_config: parameters ? ({ parameters } as PipelineRun['runtime_config']) : undefined,
});

// ============================================================================
// getAutoragContext Tests
// ============================================================================

describe('getAutoragContext', () => {
  describe('basic functionality', () => {
    it('should create context with all provided values', () => {
      const pipelineRun = createMockPipelineRun({ optimization_metric: 'unitxt:faithfulness' });
      const patterns = mockPatterns;

      const context = getAutoragContext({
        pipelineRun,
        patterns,
        pipelineRunLoading: true,
        patternsLoading: false,
      });

      expect(context).toEqual(
        expect.objectContaining({
          pipelineRun,
          pipelineRunLoading: true,
          patterns,
          patternsLoading: false,
          parameters: { optimization_metric: 'unitxt:faithfulness' },
          ragPatternsBasePath: undefined,
          rankOnePatternKey: 'pattern-1',
          optimizationMetric: { name: 'faithfulness', evaluator: 'unitxt' },
        }),
      );
    });

    it('should handle undefined pipelineRun', () => {
      const context = getAutoragContext({
        pipelineRun: undefined,
        patterns: mockPatterns,
      });

      expect(context).toEqual(
        expect.objectContaining({
          pipelineRun: undefined,
          pipelineRunLoading: undefined,
          patterns: mockPatterns,
          patternsLoading: undefined,
          parameters: undefined,
          ragPatternsBasePath: undefined,
          rankOnePatternKey: 'pattern-1',
          optimizationMetric: { name: 'overall_score', evaluator: 'custom' },
        }),
      );
    });

    it('should handle empty patterns object', () => {
      const pipelineRun = createMockPipelineRun({ optimization_metric: 'answer_correctness' });

      const context = getAutoragContext({
        pipelineRun,
        patterns: {},
      });

      expect(context.patterns).toEqual({});
    });

    it('should default patterns to empty object when not provided', () => {
      const pipelineRun = createMockPipelineRun();

      const context = getAutoragContext({
        pipelineRun,
      });

      expect(context.patterns).toEqual({});
    });
  });

  describe('parameters extraction', () => {
    it('should extract all runtime_config parameters', () => {
      const pipelineRun = createMockPipelineRun({
        display_name: 'My RAG Run',
        description: 'Test description',
        input_data_secret_name: 'my-secret',
        input_data_bucket_name: 'my-bucket',
        input_data_key: 'input.csv',
        test_data_secret_name: 'test-secret',
        test_data_bucket_name: 'test-bucket',
        test_data_key: 'test.csv',
        ogx_secret_name: 'ogx-secret',
        generation_models: ['llama-3', 'gpt-4'],
        embedding_models: ['text-embedding-3'],
        optimization_metric: 'unitxt:faithfulness',
        optimization_max_rag_patterns: 9,
      });

      const context = getAutoragContext({
        pipelineRun,
      });

      expect(context.parameters).toEqual(pipelineRun.runtime_config?.parameters);
    });

    it('should preserve historical and canonical runtime fields without schema filtering', () => {
      const parameters = {
        input_data_key: 'legacy/input.pdf',
        ogx_secret_name: 'legacy-ogx',
        vector_io_provider_id: 'milvus',
        input_data_keys: ['current/input.pdf'],
        maas_secret_name: 'maas-secret',
        db_secret_name: 'vector-db-secret',
      };

      const context = getAutoragContext({ pipelineRun: createMockPipelineRun(parameters) });

      expect(context.parameters).toEqual(parameters);
    });

    it('should still parse a legacy run whose optimization_max_rag_patterns exceeds the current maximum', () => {
      const pipelineRun = createMockPipelineRun({
        display_name: 'Legacy Run',
        input_data_secret_name: 'my-secret',
        input_data_bucket_name: 'my-bucket',
        input_data_key: 'input.csv',
        test_data_secret_name: 'test-secret',
        test_data_bucket_name: 'test-bucket',
        test_data_key: 'test.csv',
        ogx_secret_name: 'ogx-secret',
        optimization_metric: 'faithfulness',
        // Created before MAX_RAG_PATTERNS was lowered from 20 to 10.
        optimization_max_rag_patterns: 20,
      });

      const context = getAutoragContext({
        pipelineRun,
      });

      expect(context.parameters?.optimization_max_rag_patterns).toBe(20);
    });

    it('should extract detected language metadata from runtime_config parameters', () => {
      const pipelineRun = createMockPipelineRun({
        detected_language: 'de',
        detected_language_confidence: 0.94,
      });

      const context = getAutoragContext({
        pipelineRun,
      });

      expect(context.parameters?.detected_language).toBe('de');
      expect(context.parameters?.detected_language_confidence).toBe(0.94);
    });

    it('should handle pipeline run with no runtime_config', () => {
      const pipelineRun: PipelineRun = {
        run_id: 'run-123',
        display_name: 'Test Run',
        state: 'SUCCEEDED',
        created_at: '2025-01-17T00:00:00Z',
      };

      const context = getAutoragContext({
        pipelineRun,
      });

      expect(context.parameters).toBeUndefined();
    });

    it('should handle pipeline run with empty parameters', () => {
      const pipelineRun = createMockPipelineRun({});

      const context = getAutoragContext({
        pipelineRun,
      });

      expect(context.parameters).toEqual({});
    });
  });

  describe('optimization_metric handling', () => {
    it.each([
      ['unitxt:faithfulness', 'unitxt'],
      ['ragas:faithfulness', 'ragas'],
    ])('should resolve qualified %s to the matching evaluator', (runtimeMetric, evaluator) => {
      const pattern = createMockPattern('Pattern 1', { faithfulness: 0.95 });
      pattern.evaluation.metrics = [
        {
          evaluator: 'unitxt',
          name: 'faithfulness',
          scores: { mean: 0.95, ci_high: 1, ci_low: 0.9 },
        },
        {
          evaluator: 'ragas',
          name: 'faithfulness',
          scores: { mean: 0.85, ci_high: 0.9, ci_low: 0.8 },
        },
        {
          evaluator: 'custom',
          name: 'overall_score',
          scores: { mean: 0.9, ci_high: null, ci_low: null },
          optimization_metric: true,
        },
      ];

      const context = getAutoragContext({
        pipelineRun: createMockPipelineRun({ optimization_metric: runtimeMetric }),
        patterns: { 'pattern-1': pattern },
      });

      expect(context.optimizationMetric).toEqual({ name: 'faithfulness', evaluator });
      expect(context.rankOnePatternKey).toBe('pattern-1');
    });

    it('should preserve optimization_metric when provided', () => {
      const metrics = ['faithfulness', 'answer_correctness', 'context_correctness'] as const;

      metrics.forEach((metric) => {
        const pipelineRun = createMockPipelineRun({ optimization_metric: metric });
        const context = getAutoragContext({ pipelineRun });

        expect(context.parameters?.optimization_metric).toBe(metric);
      });
    });

    it('should leave optimization_metric undefined when not provided', () => {
      const pipelineRun = createMockPipelineRun({
        generation_models: ['llama-3'],
      });
      const context = getAutoragContext({ pipelineRun });

      expect(context.parameters?.optimization_metric).toBeUndefined();
    });
  });

  describe('loading states', () => {
    it('should handle both loading states as true', () => {
      const context = getAutoragContext({
        pipelineRun: createMockPipelineRun(),
        pipelineRunLoading: true,
        patternsLoading: true,
      });

      expect(context.pipelineRunLoading).toBe(true);
      expect(context.patternsLoading).toBe(true);
    });

    it('should handle both loading states as false', () => {
      const context = getAutoragContext({
        pipelineRun: createMockPipelineRun(),
        pipelineRunLoading: false,
        patternsLoading: false,
      });

      expect(context.pipelineRunLoading).toBe(false);
      expect(context.patternsLoading).toBe(false);
    });

    it('should default loading states to undefined when not provided', () => {
      const context = getAutoragContext({
        pipelineRun: createMockPipelineRun(),
      });

      expect(context.pipelineRunLoading).toBeUndefined();
      expect(context.patternsLoading).toBeUndefined();
    });
  });

  describe('rankOnePatternKey', () => {
    it('should expose rankOnePatternKey as the rank-1 pattern by objective score', () => {
      const context = getAutoragContext({
        pipelineRun: createMockPipelineRun(),
        patterns: mockPatterns,
      });

      expect(context.rankOnePatternKey).toBe('pattern-1');
    });

    it('should update rankOnePatternKey when the higher-scoring pattern changes', () => {
      const patternsWithDifferentWinner: Record<string, AutoragPattern> = {
        'pattern-1': createMockPattern('Pattern 1', { faithfulness: 0.7 }),
        'pattern-2': createMockPattern('Pattern 2', { faithfulness: 0.99 }),
      };

      const context = getAutoragContext({
        pipelineRun: createMockPipelineRun(),
        patterns: patternsWithDifferentWinner,
      });

      expect(context.rankOnePatternKey).toBe('pattern-2');
    });

    it('should expose rankOnePatternKey as the higher-scoring record key when names collide', () => {
      const patternsWithDuplicateNames: Record<string, AutoragPattern> = {
        'pattern-a': createMockPattern('Shared Name', { faithfulness: 0.55 }),
        'pattern-b': createMockPattern('Shared Name', { faithfulness: 0.97 }),
        'pattern-c': createMockPattern('Shared Name', { faithfulness: 0.8 }),
      };

      const context = getAutoragContext({
        pipelineRun: createMockPipelineRun(),
        patterns: patternsWithDuplicateNames,
      });

      expect(context.rankOnePatternKey).toBe('pattern-b');
    });

    it('should prefer backend rank one over a higher client-side objective score', () => {
      const context = getAutoragContext({
        pipelineRun: createMockPipelineRun(),
        patterns: {
          'pattern-a': { ...createMockPattern('Pattern A', { faithfulness: 0.99 }), rank: 2 },
          'pattern-b': { ...createMockPattern('Pattern B', { faithfulness: 0.1 }), rank: 1 },
        },
      });

      expect(context.rankOnePatternKey).toBe('pattern-b');
      expect(context.patternRankMap).toEqual({ 'pattern-a': 2, 'pattern-b': 1 });
    });

    it('should fall back to objective order when artifact loading is incomplete', () => {
      const context = getAutoragContext({
        pipelineRun: createMockPipelineRun(),
        patterns: {
          'pattern-a': { ...createMockPattern('Pattern A', { faithfulness: 0.99 }), rank: 2 },
          'pattern-b': { ...createMockPattern('Pattern B', { faithfulness: 0.1 }), rank: 1 },
        },
        resultsIncomplete: true,
      });

      expect(context.rankOnePatternKey).toBe('pattern-a');
      expect(context.patternRankMap).toEqual({ 'pattern-a': 1, 'pattern-b': 2 });
    });

    it('should leave rankOnePatternKey undefined when patterns is empty', () => {
      const context = getAutoragContext({
        pipelineRun: createMockPipelineRun(),
        patterns: {},
      });

      expect(context.rankOnePatternKey).toBeUndefined();
    });

    it('should leave rankOnePatternKey undefined when patterns is not provided', () => {
      const context = getAutoragContext({
        pipelineRun: createMockPipelineRun(),
      });

      expect(context.rankOnePatternKey).toBeUndefined();
    });
  });

  describe('componentStageMap fields', () => {
    it('should pass through componentStageMap when provided', () => {
      const mockStageMap = {
        pipeline_id: 'test',
        description: 'test',
        components: [],
        kfp_run_id: 'run-1',
        published_at: '2026-01-01T00:00:00Z',
      };
      const context = getAutoragContext({
        pipelineRun: createMockPipelineRun(),
        componentStageMap: mockStageMap,
        componentStageMapLoading: false,
        componentStageMapError: false,
      });

      expect(context.componentStageMap).toBe(mockStageMap);
      expect(context.componentStageMapLoading).toBe(false);
      expect(context.componentStageMapError).toBe(false);
    });

    it('should default componentStageMap fields to undefined when not provided', () => {
      const context = getAutoragContext({
        pipelineRun: createMockPipelineRun(),
      });

      expect(context.componentStageMap).toBeUndefined();
      expect(context.componentStageMapLoading).toBeUndefined();
      expect(context.componentStageMapError).toBeUndefined();
    });
  });
});

// ============================================================================
// Context Provider and Hook Tests
// ============================================================================

describe('AutoragResultsContext and useAutoragResultsContext', () => {
  describe('context provider', () => {
    it('should provide context values to children', () => {
      const TestComponent = () => {
        const context = useAutoragResultsContext();
        return (
          <div>
            <div data-testid="pipeline-run-id">{context.pipelineRun?.run_id}</div>
            <div data-testid="patterns-count">{Object.keys(context.patterns).length}</div>
            <div data-testid="pipeline-loading">{String(context.pipelineRunLoading)}</div>
            <div data-testid="patterns-loading">{String(context.patternsLoading)}</div>
            <div data-testid="optimization-metric">
              {typeof context.parameters?.optimization_metric === 'string'
                ? context.parameters.optimization_metric
                : ''}
            </div>
          </div>
        );
      };

      const contextValue = getAutoragContext({
        pipelineRun: createMockPipelineRun({ optimization_metric: 'unitxt:faithfulness' }),
        patterns: mockPatterns,
        pipelineRunLoading: true,
        patternsLoading: false,
      });

      render(
        <AutoragResultsContext.Provider value={contextValue}>
          <TestComponent />
        </AutoragResultsContext.Provider>,
      );

      expect(screen.getByTestId('pipeline-run-id')).toHaveTextContent('run-123');
      expect(screen.getByTestId('patterns-count')).toHaveTextContent('2');
      expect(screen.getByTestId('pipeline-loading')).toHaveTextContent('true');
      expect(screen.getByTestId('patterns-loading')).toHaveTextContent('false');
      expect(screen.getByTestId('optimization-metric')).toHaveTextContent('unitxt:faithfulness');
    });

    it('should handle empty context values', () => {
      const TestComponent = () => {
        const context = useAutoragResultsContext();
        return (
          <div>
            <div data-testid="has-pipeline">{context.pipelineRun ? 'yes' : 'no'}</div>
            <div data-testid="patterns-count">{Object.keys(context.patterns).length}</div>
          </div>
        );
      };

      const contextValue = getAutoragContext({
        pipelineRun: undefined,
        patterns: {},
      });

      render(
        <AutoragResultsContext.Provider value={contextValue}>
          <TestComponent />
        </AutoragResultsContext.Provider>,
      );

      expect(screen.getByTestId('has-pipeline')).toHaveTextContent('no');
      expect(screen.getByTestId('patterns-count')).toHaveTextContent('0');
    });
  });

  describe('context updates', () => {
    it('should update when context value changes', () => {
      const TestComponent = () => {
        const context = useAutoragResultsContext();
        return (
          <div data-testid="optimization-metric">
            {typeof context.parameters?.optimization_metric === 'string'
              ? context.parameters.optimization_metric
              : ''}
          </div>
        );
      };

      const initialContext = getAutoragContext({
        pipelineRun: createMockPipelineRun({ optimization_metric: 'unitxt:faithfulness' }),
      });

      const { rerender } = render(
        <AutoragResultsContext.Provider value={initialContext}>
          <TestComponent />
        </AutoragResultsContext.Provider>,
      );

      expect(screen.getByTestId('optimization-metric')).toHaveTextContent('unitxt:faithfulness');

      // Update context
      const updatedContext = getAutoragContext({
        pipelineRun: createMockPipelineRun({ optimization_metric: 'unitxt:answer_correctness' }),
      });

      rerender(
        <AutoragResultsContext.Provider value={updatedContext}>
          <TestComponent />
        </AutoragResultsContext.Provider>,
      );

      expect(screen.getByTestId('optimization-metric')).toHaveTextContent('answer_correctness');
    });

    it('should update when patterns change', () => {
      const TestComponent = () => {
        const context = useAutoragResultsContext();
        return (
          <div>
            <div data-testid="patterns-count">{Object.keys(context.patterns).length}</div>
            <div data-testid="pattern-names">
              {Object.keys(context.patterns)
                .map((key) => context.patterns[key].name)
                .join(', ')}
            </div>
          </div>
        );
      };

      const initialContext = getAutoragContext({
        pipelineRun: createMockPipelineRun(),
        patterns: {},
      });

      const { rerender } = render(
        <AutoragResultsContext.Provider value={initialContext}>
          <TestComponent />
        </AutoragResultsContext.Provider>,
      );

      expect(screen.getByTestId('patterns-count')).toHaveTextContent('0');
      expect(screen.getByTestId('pattern-names')).toHaveTextContent('');

      // Update with patterns
      const updatedContext = getAutoragContext({
        pipelineRun: createMockPipelineRun(),
        patterns: mockPatterns,
      });

      rerender(
        <AutoragResultsContext.Provider value={updatedContext}>
          <TestComponent />
        </AutoragResultsContext.Provider>,
      );

      expect(screen.getByTestId('patterns-count')).toHaveTextContent('2');
      expect(screen.getByTestId('pattern-names')).toHaveTextContent('Pattern 1, Pattern 2');
    });

    it('should update loading states', () => {
      const TestComponent = () => {
        const context = useAutoragResultsContext();
        return (
          <div>
            <div data-testid="pipeline-loading">{String(context.pipelineRunLoading)}</div>
            <div data-testid="patterns-loading">{String(context.patternsLoading)}</div>
          </div>
        );
      };

      const initialContext = getAutoragContext({
        pipelineRun: createMockPipelineRun(),
        pipelineRunLoading: true,
        patternsLoading: true,
      });

      const { rerender } = render(
        <AutoragResultsContext.Provider value={initialContext}>
          <TestComponent />
        </AutoragResultsContext.Provider>,
      );

      expect(screen.getByTestId('pipeline-loading')).toHaveTextContent('true');
      expect(screen.getByTestId('patterns-loading')).toHaveTextContent('true');

      // Update to loaded state
      const updatedContext = getAutoragContext({
        pipelineRun: createMockPipelineRun(),
        pipelineRunLoading: false,
        patternsLoading: false,
      });

      rerender(
        <AutoragResultsContext.Provider value={updatedContext}>
          <TestComponent />
        </AutoragResultsContext.Provider>,
      );

      expect(screen.getByTestId('pipeline-loading')).toHaveTextContent('false');
      expect(screen.getByTestId('patterns-loading')).toHaveTextContent('false');
    });
  });

  describe('nested components', () => {
    it('should provide context to deeply nested components', () => {
      const DeepComponent = () => {
        const context = useAutoragResultsContext();
        return (
          <div data-testid="deep-optimization-metric">
            {typeof context.parameters?.optimization_metric === 'string'
              ? context.parameters.optimization_metric
              : ''}
          </div>
        );
      };

      const MiddleComponent = () => (
        <div>
          <DeepComponent />
        </div>
      );

      const contextValue = getAutoragContext({
        pipelineRun: createMockPipelineRun({ optimization_metric: 'context_correctness' }),
      });

      render(
        <AutoragResultsContext.Provider value={contextValue}>
          <MiddleComponent />
        </AutoragResultsContext.Provider>,
      );

      expect(screen.getByTestId('deep-optimization-metric')).toHaveTextContent(
        'context_correctness',
      );
    });
  });
});
