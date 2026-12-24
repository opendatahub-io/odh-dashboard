// eslint-disable-next-line no-relative-import-paths/no-relative-import-paths -- Exported mocks cannot rely on Eval Hub's ~ alias.
import { EvalHubHealthResponse } from '../app/types';

export const mockEvalHubHealth = (
  options: Partial<EvalHubHealthResponse> = {},
): EvalHubHealthResponse => ({
  status: options.status ?? 'healthy',
  available: options.available ?? true,
});
