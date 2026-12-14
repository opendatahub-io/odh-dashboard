import { setupAutoragCompletionSuite } from './autoragCompletionSuite';

describe('AutoRAG PGVector completion/results', () => {
  const completeRunAndVerifyResults = setupAutoragCompletionSuite('pgvector');

  it(
    'completes a PGVector run and exercises the full results matrix',
    {
      tags: ['@AutoRAG', '@AutoRAGOptimization', '@AutoRAGRegression', '@Featureflagged'],
      retries: { runMode: 0, openMode: 0 },
    },
    completeRunAndVerifyResults,
  );
});
