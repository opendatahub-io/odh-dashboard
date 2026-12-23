import React from 'react';
import {
  Alert,
  Button,
  ClipboardCopyButton,
  CodeBlock,
  CodeBlockAction,
  CodeBlockCode,
  DescriptionList,
  DescriptionListDescription,
  DescriptionListGroup,
  DescriptionListTerm,
  Divider,
  Form,
  FormGroup,
  FormHelperText,
  HelperText,
  HelperTextItem,
  MenuToggle,
  MenuToggleElement,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  Select,
  SelectList,
  SelectOption,
  Stack,
  StackItem,
} from '@patternfly/react-core';
import { useTrackEvent } from '@odh-dashboard/analytics/react';
import { APIOptions, FetchStateCallbackPromise, NotReadyError, useFetchState } from 'mod-arch-core';
import FieldGroupHelpLabelIcon from '@odh-dashboard/ui-core/components/FieldGroupHelpLabelIcon';
import { getMaaSModelsList } from '~/app/api/maas-models';
import { MaaSModel } from '~/app/types/maas-model';
import { APIKey } from '~/app/types/api-key';
import { ModelRefInfo, UserSubscription } from '~/app/types/subscriptions';
import { useKeysAndSubsContext } from '~/app/context/KeysAndSubsContext';
import { useMaaSTenantOptions } from '~/app/context/MaaSTenantContext';
import {
  ApiKeyAccessDetailCopiedField,
  ApiKeyAccessDetailCopiedProperties,
  ApiKeyAccessInitiatedFrom,
  ApiKeyAccessModalClosedProperties,
  ApiKeyAccessModalClosedVia,
  ApiKeyAccessModalInitiatedFrom,
  ApiKeyAccessModalViewedProperties,
  ApiKeyAccessModelSelectedProperties,
  MaaSEvents,
} from '~/app/types/event-tracking';
import { getUserSubscription } from '~/app/api/subscriptions';
import {
  buildApiKeyUsageExample,
  findMaaSModelBySubscriptionRef,
  getApiKeyUsageExampleEndpointPath,
  resolveApiKeyUsageExampleKind,
} from '~/app/pages/keys-and-subs/utils';
import CopyableDisabledField from '~/app/shared/CopyableDisabledField';

const PLACEHOLDER_API_KEY = 'your_api_key_here';

const modelRefKey = (ref: ModelRefInfo): string => `${ref.namespace ?? ''}/${ref.name}`;

const formatDate = (dateString?: string, fallback = '—'): string => {
  if (!dateString) {
    return fallback;
  }
  const timestamp = Date.parse(dateString);
  if (Number.isNaN(timestamp)) {
    return fallback;
  }
  return new Date(timestamp).toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
};

type AccessDetailsModalProps = {
  apiKey: APIKey;
  /** Individually loaded subscription for the key, when the caller already has it. */
  subscription?: UserSubscription;
  /** Where the modal was opened from (used for event tracking). */
  initiatedFrom: ApiKeyAccessModalInitiatedFrom;
  onClose: () => void;
};

/**
 * Connection details for an existing API key. Reuses the content of the API key
 * copy (post-creation) modal, except the API key value itself is never shown —
 * the usage example uses a placeholder instead.
 */
const AccessDetailsModal: React.FC<AccessDetailsModalProps> = ({
  apiKey,
  subscription: subscriptionProp,
  initiatedFrom,
  onClose,
}) => {
  const trackEvent = useTrackEvent();
  const { subscriptions, subscriptionsLoaded } = useKeysAndSubsContext();
  const tenantOptions = useMaaSTenantOptions();
  const [isModelSelectOpen, setIsModelSelectOpen] = React.useState(false);
  const [selectedModel, setSelectedModel] = React.useState<string | undefined>(undefined);
  const [copied, setCopied] = React.useState(false);
  const openedAtRef = React.useRef(Date.now());
  const closedTrackedRef = React.useRef(false);
  const hasCopiedDetailRef = React.useRef(false);
  const viewedTrackedRef = React.useRef(false);
  // Latest resolved subscription for the close path, which can fire outside the
  // effect lifecycle (e.g. closing while the lookup is still pending).
  const resolvedSubscriptionRef = React.useRef<UserSubscription | undefined>(undefined);

  // Fires at most once per open; prefers the resolved subscription's model count
  // and falls back to false when it closed before resolution or is unavailable.
  const fireModalViewed = (resolved: UserSubscription | undefined) => {
    if (viewedTrackedRef.current) {
      return;
    }
    viewedTrackedRef.current = true;
    trackEvent(MaaSEvents.API_KEY_ACCESS_MODAL_VIEWED, {
      initiatedFrom,
      hasMultipleModels: (resolved?.model_refs.length ?? 0) > 1,
    } satisfies ApiKeyAccessModalViewedProperties);
  };

  const fireModalClosed = (closedVia: ApiKeyAccessModalClosedVia) => {
    if (closedTrackedRef.current) {
      return;
    }
    // Guarantee a Viewed event for every open, even when the modal is closed
    // while the subscription lookup is still pending.
    fireModalViewed(resolvedSubscriptionRef.current);
    closedTrackedRef.current = true;
    trackEvent(MaaSEvents.API_KEY_ACCESS_MODAL_CLOSED, {
      closedVia,
      confirmationChecked: false,
      keyCopied: hasCopiedDetailRef.current,
      detailsExpanded: true,
      secondsOpen: Math.round((Date.now() - openedAtRef.current) / 1000),
      initiatedFrom: ApiKeyAccessInitiatedFrom.ACCESS_MODAL,
    } satisfies ApiKeyAccessModalClosedProperties);
  };

  const fireDetailCopied = (copiedField: ApiKeyAccessDetailCopiedField) => {
    hasCopiedDetailRef.current = true;
    trackEvent(MaaSEvents.API_KEY_ACCESS_DETAIL_COPIED, {
      copied: copiedField,
      initiatedFrom: ApiKeyAccessInitiatedFrom.ACCESS_MODAL,
    } satisfies ApiKeyAccessDetailCopiedProperties);
  };

  const handleClose = (
    closedVia: ApiKeyAccessModalClosedVia = ApiKeyAccessModalClosedVia.CLOSE_BUTTON,
  ) => {
    fireModalClosed(closedVia);
    onClose();
  };

  // Prefer the individually loaded subscription (which is not filtered to the
  // viewer's My Subscriptions view); fall back to the context list, and lazily
  // fetch the key's subscription individually when neither has it.
  const contextSubscription = React.useMemo(
    () => subscriptions.find((s) => s.subscription_id_header === apiKey.subscription),
    [subscriptions, apiKey.subscription],
  );

  // Connection details are membership-scoped: when the caller's subscription list
  // has loaded and does not contain the key's subscription, the caller is not a
  // member and the individual lookup is expected to return not-found. Classify
  // that outcome as a members-only notice instead of a load failure.
  const isKnownNonMemberSubscription =
    !subscriptionProp && !!apiKey.subscription && subscriptionsLoaded && !contextSubscription;

  const fetchSubscriptionCallback = React.useCallback<
    FetchStateCallbackPromise<UserSubscription | undefined>
  >(
    (opts) => {
      if (subscriptionProp || contextSubscription || !apiKey.subscription) {
        return Promise.reject(new NotReadyError('Subscription already resolved or unknown'));
      }
      return getUserSubscription()(apiKey.subscription)({ ...opts, ...tenantOptions });
    },
    [subscriptionProp, contextSubscription, apiKey.subscription, tenantOptions],
  );
  const [fetchedSubscription, , fetchedSubscriptionError] = useFetchState(
    fetchSubscriptionCallback,
    undefined,
  );

  const subscription = subscriptionProp ?? contextSubscription ?? fetchedSubscription;

  const modelCount = subscription?.model_refs.length ?? 0;
  const hasMultipleModels = modelCount > 1;

  // Subscription resolution priority: caller prop, then individually fetched, then the loaded context list.
  const resolvedSubscription = React.useMemo(
    () =>
      subscriptionProp ??
      fetchedSubscription ??
      (subscriptionsLoaded ? contextSubscription : undefined),
    [subscriptionProp, fetchedSubscription, subscriptionsLoaded, contextSubscription],
  );

  // Track the modal view once the subscription is resolved (or terminally unavailable).
  // A key with no subscription ID skips the lookup entirely, so it is terminal immediately.
  React.useEffect(() => {
    if (!apiKey.subscription || resolvedSubscription || fetchedSubscriptionError) {
      fireModalViewed(resolvedSubscription);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [apiKey.subscription, resolvedSubscription, fetchedSubscriptionError]);

  resolvedSubscriptionRef.current = resolvedSubscription;

  const availableModelOptions = React.useMemo(
    () =>
      (subscription?.model_refs ?? []).map((ref) => ({
        value: modelRefKey(ref),
        label: ref.display_name?.trim() || ref.name,
      })),
    [subscription],
  );

  const effectiveSelectedModel =
    selectedModel !== undefined && availableModelOptions.some((opt) => opt.value === selectedModel)
      ? selectedModel
      : (availableModelOptions[0]?.value ?? '');
  const selectedModelOption = availableModelOptions.find(
    (opt) => opt.value === effectiveSelectedModel,
  );

  const modelsCallback = React.useCallback<FetchStateCallbackPromise<MaaSModel[]>>(
    (opts: APIOptions) => getMaaSModelsList()({ ...opts, ...tenantOptions }),
    [tenantOptions],
  );
  const [maasModels, maasModelsLoaded, maasModelsError, refreshMaasModels] = useFetchState(
    modelsCallback,
    [],
  );

  const selectedModelRef = subscription?.model_refs.find(
    (ref) => modelRefKey(ref) === effectiveSelectedModel,
  );
  const selectedMaaSModel = selectedModelRef
    ? findMaaSModelBySubscriptionRef(maasModels, {
        refName: selectedModelRef.name,
        refNamespace: selectedModelRef.namespace,
        catalogModelId: selectedModelRef.model_name,
        subscriptionId: subscription?.subscription_id_header,
        subscriptionModelRefCount: subscription?.model_refs.length,
      })
    : undefined;

  const baseUrl = selectedMaaSModel?.url;
  const modelId = selectedMaaSModel?.id ?? '';
  const usageExampleKind = resolveApiKeyUsageExampleKind(
    selectedMaaSModel?.modelDetails?.modelCapabilities,
  );
  const usageExampleEndpointPath = getApiKeyUsageExampleEndpointPath(usageExampleKind);
  const usageExample = buildApiKeyUsageExample(
    baseUrl,
    modelId,
    PLACEHOLDER_API_KEY,
    usageExampleKind,
  );

  const subscriptionDisplayName =
    subscription?.display_name ??
    subscription?.subscription_id_header ??
    apiKey.subscription ??
    '—';
  const subscriptionIdValue = subscription?.subscription_id_header ?? apiKey.subscription;

  const handleUsageExampleCopy = () => {
    hasCopiedDetailRef.current = true;
    fireDetailCopied(ApiKeyAccessDetailCopiedField.USAGE_EXAMPLE);
  };

  return (
    <Modal
      variant="medium"
      isOpen
      onClose={() => handleClose()}
      onEscapePress={() => handleClose(ApiKeyAccessModalClosedVia.ESCAPE_KEY)}
      aria-label="API key access details"
      data-testid="api-key-access-details-modal"
    >
      <ModalHeader title="Access details" />
      <ModalBody>
        <Stack hasGutter>
          <StackItem>
            <DescriptionList isHorizontal isCompact>
              <DescriptionListGroup>
                <DescriptionListTerm>API key name</DescriptionListTerm>
                <DescriptionListDescription data-testid="access-details-api-key-name">
                  {apiKey.name}
                </DescriptionListDescription>
              </DescriptionListGroup>
              {apiKey.description && (
                <DescriptionListGroup>
                  <DescriptionListTerm>Description</DescriptionListTerm>
                  <DescriptionListDescription data-testid="access-details-api-key-description">
                    {apiKey.description}
                  </DescriptionListDescription>
                </DescriptionListGroup>
              )}
              <DescriptionListGroup>
                <DescriptionListTerm>Subscription</DescriptionListTerm>
                <DescriptionListDescription data-testid="access-details-subscription">
                  {subscriptionDisplayName}
                </DescriptionListDescription>
              </DescriptionListGroup>
              <DescriptionListGroup>
                <DescriptionListTerm>Expiration</DescriptionListTerm>
                <DescriptionListDescription data-testid="access-details-expiration">
                  {formatDate(apiKey.expirationDate, 'Never')}
                </DescriptionListDescription>
              </DescriptionListGroup>
            </DescriptionList>
            <Divider className="pf-v6-u-mt-md" />
          </StackItem>
          <StackItem>
            {!subscription && fetchedSubscriptionError && !isKnownNonMemberSubscription && (
              <Alert
                variant="danger"
                isInline
                title="Failed to load subscription details"
                className="pf-v6-u-mb-lg"
                data-testid="access-details-subscription-error"
              >
                {fetchedSubscriptionError.message}
              </Alert>
            )}
            {maasModelsError && (
              <Alert
                variant="danger"
                isInline
                title="Failed to load the model catalog"
                className="pf-v6-u-mb-lg"
                data-testid="access-details-model-catalog-error"
                actionLinks={
                  <Button
                    variant="link"
                    isInline
                    onClick={() => refreshMaasModels()}
                    data-testid="access-details-model-catalog-retry"
                  >
                    Retry
                  </Button>
                }
              >
                Connection details cannot be shown until the model catalog loads.{' '}
                {maasModelsError.message}
              </Alert>
            )}
            <Form>
              {baseUrl && (
                <CopyableDisabledField
                  id="access-details-base-url"
                  label="Base URL"
                  value={baseUrl}
                  onCopy={() => fireDetailCopied(ApiKeyAccessDetailCopiedField.BASE_URL)}
                  labelHelp={
                    <FieldGroupHelpLabelIcon
                      buttonTestId="access-details-base-url-help-icon"
                      content="This is the base URL that is shared by all MaaS models in this subscription."
                    />
                  }
                />
              )}
              {subscriptionIdValue && (
                <CopyableDisabledField
                  id="access-details-subscription-id"
                  label="Subscription ID"
                  value={subscriptionIdValue}
                  onCopy={() => fireDetailCopied(ApiKeyAccessDetailCopiedField.SUBSCRIPTION_ID)}
                />
              )}
              {subscription && (
                <FormGroup
                  label="Model"
                  fieldId="access-details-available-models"
                  labelHelp={
                    <FieldGroupHelpLabelIcon
                      buttonTestId="access-details-model-help-icon"
                      content="Select a model to view its ID and documentation."
                    />
                  }
                >
                  <Select
                    id="access-details-available-models"
                    isOpen={isModelSelectOpen}
                    onOpenChange={setIsModelSelectOpen}
                    selected={effectiveSelectedModel}
                    onSelect={(_event, value) => {
                      if (typeof value === 'string' && value !== effectiveSelectedModel) {
                        setSelectedModel(value);
                        trackEvent(MaaSEvents.API_KEY_ACCESS_MODEL_SELECTED, {
                          hasMultipleModels,
                          modelCount,
                          initiatedFrom: ApiKeyAccessInitiatedFrom.ACCESS_MODAL,
                        } satisfies ApiKeyAccessModelSelectedProperties);
                      }
                      setIsModelSelectOpen(false);
                    }}
                    toggle={(toggleRef: React.Ref<MenuToggleElement>) => (
                      <MenuToggle
                        ref={toggleRef}
                        onClick={() => setIsModelSelectOpen(!isModelSelectOpen)}
                        isExpanded={isModelSelectOpen}
                        isFullWidth
                        isDisabled={availableModelOptions.length === 0}
                        data-testid="access-details-available-models-toggle"
                      >
                        {selectedModelOption?.label ?? 'No models available'}
                      </MenuToggle>
                    )}
                  >
                    <SelectList>
                      {availableModelOptions.map((opt) => (
                        <SelectOption
                          key={opt.value}
                          value={opt.value}
                          data-testid={`access-details-model-option-${opt.value}`}
                        >
                          {opt.label}
                        </SelectOption>
                      ))}
                    </SelectList>
                  </Select>
                </FormGroup>
              )}
              {modelId && (
                <CopyableDisabledField
                  id="access-details-model-id"
                  label="Model ID"
                  value={modelId}
                  onCopy={() => fireDetailCopied(ApiKeyAccessDetailCopiedField.MODEL_ID)}
                />
              )}
              {subscription &&
                !maasModelsError &&
                maasModelsLoaded &&
                selectedModelRef &&
                !selectedMaaSModel && (
                  <Alert
                    variant="warning"
                    isInline
                    title="Model details unavailable"
                    data-testid="access-details-model-unresolved"
                  >
                    The selected model could not be found in the model catalog, so its base URL,
                    model ID, and usage example cannot be shown.
                  </Alert>
                )}
              {usageExample && (
                <FormGroup label="Usage example" fieldId="access-details-usage-example">
                  <CodeBlock
                    actions={
                      <CodeBlockAction>
                        <ClipboardCopyButton
                          id="access-details-usage-example-copy"
                          data-testid="access-details-usage-example-copy-button"
                          aria-label="Copy usage example"
                          exitDelay={copied ? 1500 : 600}
                          onClick={() => {
                            void navigator.clipboard
                              .writeText(usageExample)
                              .then(() => {
                                setCopied(true);
                                handleUsageExampleCopy();
                              })
                              .catch(() => undefined);
                          }}
                          onTooltipHidden={() => setCopied(false)}
                          variant="plain"
                        >
                          {copied ? 'Copied' : 'Copy'}
                        </ClipboardCopyButton>
                      </CodeBlockAction>
                    }
                  >
                    <CodeBlockCode data-testid="access-details-usage-example">
                      {usageExample}
                    </CodeBlockCode>
                  </CodeBlock>
                  <FormHelperText>
                    <HelperText>
                      <HelperTextItem>
                        Replace <code>your_api_key_here</code> with your saved API key before
                        running the example.
                      </HelperTextItem>
                    </HelperText>
                  </FormHelperText>
                </FormGroup>
              )}
              {usageExample && (
                <Alert
                  variant="info"
                  isInline
                  data-testid="access-details-endpoint-compatibility-alert"
                  title={`This example uses the standard OpenAI-compatible ${usageExampleEndpointPath} endpoint.`}
                >
                  For other model types, consult the MaaS documentation.
                </Alert>
              )}
            </Form>
            {!subscription && fetchedSubscriptionError && isKnownNonMemberSubscription && (
              <Alert
                variant="info"
                isInline
                title="Connection details unavailable"
                className="pf-v6-u-mt-lg"
                data-testid="access-details-subscription-members-only"
              >
                You need to be a member of this subscription to view this key&apos;s connection
                details.
              </Alert>
            )}
          </StackItem>
        </Stack>
      </ModalBody>
      <ModalFooter>
        <Button
          key="close"
          variant="primary"
          onClick={() => handleClose()}
          data-testid="access-details-close"
        >
          Close
        </Button>
      </ModalFooter>
    </Modal>
  );
};

export default AccessDetailsModal;
