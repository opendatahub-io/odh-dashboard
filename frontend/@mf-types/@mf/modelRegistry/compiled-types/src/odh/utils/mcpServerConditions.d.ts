import { McpConditionType, McpDeploymentCondition } from '~/odh/types/mcpDeploymentTypes';
export declare const getCondition: (conditions: McpDeploymentCondition[], type: McpConditionType) => McpDeploymentCondition | undefined;
export declare const isConditionTrue: (condition: McpDeploymentCondition | undefined) => boolean;
export declare enum McpServerPhase {
    REJECTED = "rejected",
    SCALED_TO_ZERO = "scaledToZero",
    UNAVAILABLE = "unavailable",
    CONFIG_INVALID = "configInvalid",
    INITIALIZING = "initializing",
    NOT_READY = "notReady",
    HANDSHAKE_FAILED = "handshakeFailed",
    RUNNING = "running",
    RUNNING_UNVERIFIED = "runningUnverified",
    HANDSHAKE_PENDING = "handshakePending",
    PENDING = "pending",
    UNKNOWN = "unknown"
}
type McpServerPhaseWithoutCondition = McpServerPhase.HANDSHAKE_PENDING | McpServerPhase.PENDING | McpServerPhase.UNKNOWN;
export type McpServerPhaseInfo = {
    phase: Exclude<McpServerPhase, McpServerPhaseWithoutCondition>;
    condition: McpDeploymentCondition;
} | {
    phase: McpServerPhaseWithoutCondition;
};
export declare const getMcpServerPhase: (conditions: McpDeploymentCondition[]) => McpServerPhaseInfo;
export declare const isMcpServerRunning: (conditions: McpDeploymentCondition[]) => boolean;
export {};
