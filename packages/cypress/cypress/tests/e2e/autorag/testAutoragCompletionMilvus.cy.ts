import { setupAutoragCompletionSuite } from './autoragCompletionSuite';

describe('AutoRAG Milvus completion/results', () => {
  const completeRunAndVerifyResults = setupAutoragCompletionSuite('milvus');

  it(
    'completes a Milvus run and exercises the full results matrix',
    {
      tags: ['@AutoRAG', '@AutoRAGOptimization', '@AutoRAGRegression', '@Featureflagged'],
      retries: { runMode: 0, openMode: 0 },
    },
    completeRunAndVerifyResults,
  );
});
