export type MaaSSubscription = {
  name: string;
  displayName?: string;
  description?: string;
  namespace: string;
  phase?: string;
  statusMessage?: string;
  status?: string;
  conditionType?: string;
  lastTransitionTime?: string;
  reason?: string;
  inferencePriority?: number;
  resourceVersion?: string;
  owner: OwnerSpec;
  modelRefs: ModelSubscriptionRef[];
  tokenMetadata?: TokenMetadata;
  creationTimestamp?: string;
  deletionTimestamp?: string;
};

export type ModelSubscriptionRef = {
  name: string;
  namespace: string;
  displayName?: string;
  description?: string;
  unlimited?: boolean;
  tokenRateLimits: TokenRateLimit[];
  billingRate?: BillingRate;
  objectiveName?: string;
  targetPool?: string;
  ready?: boolean;
  reason?: string;
  message?: string;
};

export type BillingRate = {
  perToken: string;
};

export type TokenRateLimit = {
  limit: number;
  window: string;
};

export type OwnerSpec = {
  groups: GroupReference[];
};

export type GroupReference = {
  name: string;
};

// All fields are optional per the BFF OpenAPI TokenMetadata schema; e.g. an
// auth policy may carry only labels for metering.
export type TokenMetadata = {
  organizationId?: string;
  costCenter?: string;
  labels?: Record<string, string>;
};

export type MaaSSubscriptionListResponse = {
  object: string;
  data: MaaSSubscription[];
};

export type ModelRef = {
  name: string;
  namespace: string;
  displayName?: string;
  description?: string;
};

export type ModelReference = {
  kind: string;
  name: string;
};

export type MaaSModelRefSummary = {
  name: string;
  namespace: string;
  displayName?: string;
  description?: string;
  modelRef: ModelReference;
  phase?: string;
  endpoint?: string;
  status?: string;
  reason?: string;
  statusMessage?: string;
  conditionType?: string;
  lastTransitionTime?: string;
};

export type SubjectSpec = {
  groups?: GroupReference[];
};

export type ModelSubscriptionRefRequest = Pick<
  ModelSubscriptionRef,
  'name' | 'namespace' | 'billingRate'
> &
  (
    | { unlimited: true; tokenRateLimits?: never }
    | { tokenRateLimits: TokenRateLimit[]; unlimited?: never }
  );

export type CreateSubscriptionRequest = {
  name: string;
  displayName?: string;
  description?: string;
  owner: OwnerSpec;
  modelRefs: ModelSubscriptionRefRequest[];
  inferencePriority?: number;
  createAuthPolicy: boolean;
};

export type UpdateSubscriptionRequest = {
  displayName?: string;
  description?: string;
  owner: OwnerSpec;
  modelRefs: ModelSubscriptionRefRequest[];
  tokenMetadata?: TokenMetadata;
  inferencePriority?: number;
  resourceVersion?: string;
};

export type CreateSubscriptionResponse = {
  subscription: MaaSSubscription;
  authPolicy?: MaaSAuthPolicy;
};

export type MaaSAuthPolicy = {
  displayName?: string;
  description?: string;
  name: string;
  namespace: string;
  phase?: string;
  statusMessage?: string;
  reason?: string;
  status?: string;
  conditionType?: string;
  lastTransitionTime?: string;
  creationTimestamp?: string;
  modelRefs: ModelRef[];
  subjects: SubjectSpec;
  meteringMetadata?: TokenMetadata;
  deletionTimestamp?: string;
};

export type SubscriptionInfoResponse = {
  subscription: MaaSSubscription;
  modelRefs: MaaSModelRefSummary[];
  authPolicies: MaaSAuthPolicy[];
  meteringMetadata?: TokenMetadata;
};

export type SubscriptionModelEntry = {
  modelRefSummary: MaaSModelRefSummary;
  unlimited?: boolean;
  tokenRateLimits: TokenRateLimit[];
};

export type TokenRateLimitInfo = {
  limit: number;
  window: string;
};

export type BillingRateInfo = {
  per_token: string;
};

export type ModelRefInfo = {
  name: string;
  model_name?: string;
  display_name?: string;
  source?: string;
  description?: string;
  namespace?: string;
  unlimited?: boolean;
  token_rate_limits?: TokenRateLimitInfo[];
  billing_rate?: BillingRateInfo;
};

export type UserSubscription = {
  subscription_id_header: string;
  subscription_description: string;
  display_name?: string;
  priority?: number;
  inference_priority?: number;
  key_count?: number;
  model_refs: ModelRefInfo[];
  organization_id?: string;
  cost_center?: string;
  labels?: Record<string, string>;
  /** Owner group references from the maas-api passthrough; populated for admins. */
  owner?: OwnerSpec;
};

export type RateLimit = {
  count: number;
  time: number;
  unit: 'hour' | 'minute' | 'second';
};

export type ModelOverviewSubscription = {
  name: string;
  namespace?: string;
  displayName?: string;
  phase?: string;
  statusMessage?: string;
  reason?: string;
  status?: string;
  conditionType?: string;
  lastTransitionTime?: string;
  groups?: string[];
  unlimited?: boolean;
  tokenRateLimits?: TokenRateLimit[];
  deletionTimestamp?: string;
};

export type ModelOverviewPolicy = {
  name: string;
  namespace?: string;
  displayName?: string;
  phase?: string;
  statusMessage?: string;
  reason?: string;
  status?: string;
  conditionType?: string;
  lastTransitionTime?: string;
  groups?: string[];
  deletionTimestamp?: string;
};

export type ModelOverviewDetails = {
  displayName?: string;
  description?: string;
  phase?: string;
  statusMessage?: string;
  reason?: string;
  status?: string;
  conditionType?: string;
  lastTransitionTime?: string;
};

export type ModelOverviewItem = {
  id: string;
  namespace: string;
  modelDetails: ModelOverviewDetails;
  subscriptions: ModelOverviewSubscription[];
  authPolicies: ModelOverviewPolicy[];
};

export const SYSTEM_AUTHENTICATED_GROUP = 'system:authenticated';

/** Registered metadata kept searchable when a model ref supplies its own label. */
export type GroupModelRefAliases = {
  searchAliases?: string[];
};

/** Subscription as shown in a group row; carries model refs for model/project filtering. */
export type GroupOverviewSubscription = ModelOverviewSubscription & {
  modelRefs: Array<ModelSubscriptionRef & GroupModelRefAliases>;
};

/** Authorization policy as shown in a group row; carries model refs for model/project filtering. */
export type GroupOverviewPolicy = ModelOverviewPolicy & {
  modelRefs: Array<ModelRef & GroupModelRefAliases>;
};

export type GroupOverviewItem = {
  name: string;
  subscriptions: GroupOverviewSubscription[];
  authPolicies: GroupOverviewPolicy[];
};
