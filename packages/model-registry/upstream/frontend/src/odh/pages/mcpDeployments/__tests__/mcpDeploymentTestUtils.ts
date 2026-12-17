import { McpDeployment } from '~/odh/types/mcpDeploymentTypes';
import {
  mockCrashLoopingConditions,
  mockReadyConditions,
  mockStartingConditions,
} from '~/__mocks__/mockMcpDeployment';

export {
  mockReadyConditions as createReadyConditions,
  mockStartingConditions as createInitializingConditions,
  mockCrashLoopingConditions as createFailedConditions,
};

export const createMockDeployment = (overrides: Partial<McpDeployment> = {}): McpDeployment => ({
  name: 'kubernetes-mcp',
  namespace: 'mcp-servers',
  uid: 'test-uid-1234',
  creationTimestamp: '2026-03-10T14:30:00Z',
  image: 'quay.io/mcp-servers/kubernetes:1.0.0',
  port: 8080,
  conditions: mockReadyConditions(),
  ...overrides,
});
