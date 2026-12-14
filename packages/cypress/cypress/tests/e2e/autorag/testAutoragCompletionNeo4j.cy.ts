import { setupAutoragCompletionSuite } from './autoragCompletionSuite';

describe('AutoRAG Neo4j completion/results', () => {
  const completeRunAndVerifyResults = setupAutoragCompletionSuite('neo4j');

  it(
    'completes a Neo4j run and exercises the full results matrix',
    {
      tags: ['@AutoRAG', '@AutoRAGOptimization', '@AutoRAGRegression', '@Featureflagged'],
      retries: { runMode: 0, openMode: 0 },
    },
    completeRunAndVerifyResults,
  );
});
