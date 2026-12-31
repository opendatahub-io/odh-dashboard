import * as React from 'react';
import {
  PageSection,
  Bullseye,
  EmptyState,
  EmptyStateBody,
  EmptyStateVariant,
  Spinner,
  Stack,
  StackItem,
  Title,
  ToggleGroup,
  ToggleGroupItem,
  Toolbar,
  ToolbarContent,
  ToolbarItem,
} from '@patternfly/react-core';
import { ExclamationCircleIcon } from '@patternfly/react-icons';
import FilterToolbar from '@odh-dashboard/ui-core/components/FilterToolbar';
import TypeaheadFilterField, {
  toSelectOptions,
  type TypeaheadFilterOption,
} from '~/app/components/TypeaheadFilterField';
import { useMaaSGovernanceContext } from '~/app/context/MaaSGovernanceContext';
import { useListOrganizationServiceTemplates } from '~/app/hooks/useListOrganizationServiceTemplates';
import AvailableSubscriptionTable from './AvailableSubscriptionTable';
import EnabledSubscriptionTable from './EnabledSubscriptionTable';
import {
  buildEnabledRows,
  filterOptions,
  matchesFilter,
  type FilterData,
  type FilterType,
  type FilterValue,
} from './ModelAccessTemplatesUtils';

/** Feature-flagged Model access view; lifecycle actions are wired in RHAI-156444/156445. */
const ModelAccessTemplatesPage: React.FC = () => {
  const { subscriptions, subscriptionsLoaded, subscriptionsError } = useMaaSGovernanceContext();
  const [templates, templatesLoaded, templatesError] = useListOrganizationServiceTemplates();
  const [view, setView] = React.useState<'all' | 'enabled'>('all');
  const [filterData, setFilterData] = React.useState<FilterData>({
    model: undefined,
    subscription: undefined,
  });
  const [paginationResetKey, setPaginationResetKey] = React.useState(0);
  const onFilterUpdate = React.useCallback((key: FilterType, value?: FilterValue) => {
    setFilterData((current) => ({
      ...current,
      [key]: value || undefined,
    }));
    setPaginationResetKey((current) => current + 1);
  }, []);
  const onClearFilters = React.useCallback(() => {
    setFilterData({ model: undefined, subscription: undefined });
    setPaginationResetKey((current) => current + 1);
  }, []);

  if (subscriptionsError || templatesError) {
    const errorMessage =
      subscriptionsError?.message || templatesError?.message || 'Please try again later.';
    return (
      <PageSection isFilled>
        <Bullseye>
          <EmptyState
            headingLevel="h2"
            icon={ExclamationCircleIcon}
            titleText="Error loading model access"
            variant={EmptyStateVariant.lg}
            data-testid="model-access-error-empty-state"
          >
            <EmptyStateBody role="alert">{errorMessage}</EmptyStateBody>
          </EmptyState>
        </Bullseye>
      </PageSection>
    );
  }
  if (!subscriptionsLoaded || !templatesLoaded) {
    return (
      <PageSection isFilled>
        <Bullseye>
          <Spinner aria-label="Loading model access" />
        </Bullseye>
      </PageSection>
    );
  }

  if (templates.length === 0 && subscriptions.length === 0) {
    return (
      <PageSection isFilled>
        <EmptyState headingLevel="h2" titleText="No model access subscriptions">
          <EmptyStateBody>
            There are no available or enabled subscriptions for your organization.
          </EmptyStateBody>
        </EmptyState>
      </PageSection>
    );
  }

  const modelLabels = new Map<string, TypeaheadFilterOption>();
  const subscriptionLabels = new Map<string, string>();
  templates.forEach((template) => {
    subscriptionLabels.set(template.id, template.displayName);
    template.models.forEach((model) =>
      modelLabels.set(model.name, {
        value: model.name,
        content: model.displayName || model.name,
      }),
    );
  });
  subscriptions.forEach((subscription) => {
    subscriptionLabels.set(subscription.name, subscription.displayName || subscription.name);
    subscription.modelRefs.forEach((model) =>
      modelLabels.set(model.name, {
        value: model.name,
        content: model.displayName || model.name,
        ...(model.description ? { searchAliases: [model.description] } : {}),
      }),
    );
  });
  const modelOptions = [...modelLabels.values()].toSorted((a, b) =>
    String(a.content).localeCompare(String(b.content)),
  );
  const subscriptionOptions = toSelectOptions(subscriptionLabels);

  const available = templates.filter(
    (template) =>
      template.status === 'Disabled' &&
      matchesFilter(
        filterData.model,
        template.models.flatMap((model) => [model.name, model.displayName]),
      ) &&
      matchesFilter(filterData.subscription, [
        template.displayName,
        template.id,
        template.description,
      ]),
  );
  const enabled = buildEnabledRows(templates, subscriptions).filter(
    ({ template, subscription }) =>
      matchesFilter(filterData.model, [
        ...(template?.models ?? []).flatMap((model) => [model.name, model.displayName]),
        ...(subscription?.modelRefs ?? []).flatMap((model) => [
          model.name,
          model.displayName,
          model.description,
        ]),
      ]) &&
      matchesFilter(filterData.subscription, [
        template?.displayName,
        template?.id,
        template?.description,
        subscription?.displayName,
        subscription?.name,
        subscription?.description,
      ]),
  );
  const hasEnabledSubscriptions = buildEnabledRows(templates, subscriptions).length > 0;
  const hasFilters = Boolean(filterData.model || filterData.subscription);

  return (
    <PageSection>
      <Stack hasGutter>
        <StackItem>
          <Toolbar data-testid="model-access-template-toolbar" clearAllFilters={onClearFilters}>
            <ToolbarContent>
              <ToolbarItem>
                <ToggleGroup aria-label="Subscription view">
                  <ToggleGroupItem
                    text="All"
                    buttonId="model-access-all"
                    isSelected={view === 'all'}
                    onChange={() => setView('all')}
                  />
                  <ToggleGroupItem
                    text="Enabled"
                    buttonId="model-access-enabled"
                    isSelected={view === 'enabled'}
                    onChange={() => setView('enabled')}
                  />
                </ToggleGroup>
              </ToolbarItem>
              <FilterToolbar<FilterType>
                testId="model-access-template-filter"
                filterOptions={filterOptions}
                filterOptionRenders={{
                  model: ({ onChange, value, label }) => (
                    <TypeaheadFilterField
                      options={modelOptions}
                      placeholder="Filter by model name, ID, or description"
                      testId="model-access-model-filter"
                      onChange={onChange}
                      value={value}
                      label={label}
                    />
                  ),
                  subscription: ({ onChange, value, label }) => (
                    <TypeaheadFilterField
                      options={subscriptionOptions}
                      placeholder="Filter by subscription name, ID, or description"
                      testId="model-access-subscription-filter"
                      onChange={onChange}
                      value={value}
                      label={label}
                    />
                  ),
                }}
                filterData={filterData}
                onFilterUpdate={onFilterUpdate}
              />
            </ToolbarContent>
          </Toolbar>
        </StackItem>
        {view === 'all' && (
          <StackItem>
            <section aria-label="Available subscriptions">
              <Title headingLevel="h2" size="lg">
                Available subscriptions
              </Title>
              {available.length ? (
                <AvailableSubscriptionTable key={paginationResetKey} templates={available} />
              ) : (
                <EmptyState
                  headingLevel="h3"
                  titleText={
                    templates.length > 0 &&
                    templates.every((template) => template.status !== 'Disabled') &&
                    !filterData.model &&
                    !filterData.subscription
                      ? 'All available subscriptions are enabled'
                      : 'No available subscriptions match your filter'
                  }
                  data-testid="no-available-templates"
                >
                  <EmptyStateBody>
                    {templates.length > 0 &&
                    templates.every((template) => template.status !== 'Disabled') &&
                    !filterData.model &&
                    !filterData.subscription
                      ? 'All available subscriptions are enabled for your organization.'
                      : 'No available subscriptions match your filter.'}
                  </EmptyStateBody>
                </EmptyState>
              )}
            </section>
          </StackItem>
        )}
        <StackItem>
          <section aria-label="Enabled subscriptions">
            {view === 'all' && (
              <Title headingLevel="h2" size="lg">
                Enabled subscriptions
              </Title>
            )}
            {enabled.length ? (
              <EnabledSubscriptionTable key={paginationResetKey} rows={enabled} />
            ) : (
              <EmptyState
                headingLevel="h3"
                titleText={
                  hasFilters && hasEnabledSubscriptions
                    ? 'No enabled subscriptions match your filter'
                    : 'No enabled subscriptions'
                }
              >
                <EmptyStateBody>
                  {hasFilters && hasEnabledSubscriptions
                    ? 'No enabled subscriptions match your filter.'
                    : 'No subscriptions are currently enabled for your organization.'}
                </EmptyStateBody>
              </EmptyState>
            )}
          </section>
        </StackItem>
      </Stack>
    </PageSection>
  );
};

export default ModelAccessTemplatesPage;
