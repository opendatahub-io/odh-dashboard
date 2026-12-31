import type { OrganizationServiceTemplate } from '~/app/types/organization-service-templates';
import type { MaaSSubscription } from '~/app/types/subscriptions';

export type EnabledRow = {
  key: string;
  template?: OrganizationServiceTemplate;
  subscription?: MaaSSubscription;
};

export type SortDirection = 'asc' | 'desc';

export const compareNames = (left: string, right: string): number =>
  left.localeCompare(right, undefined, { numeric: true, sensitivity: 'base' });

export const enabledName = (row: EnabledRow): string =>
  row.template?.displayName || row.subscription?.displayName || row.key;

export const enabledGroupCount = (row: EnabledRow): number =>
  row.template?.groups.length ?? row.subscription?.owner.groups.length ?? 0;

export const enabledModelCount = (row: EnabledRow): number =>
  row.subscription?.modelRefs.length ?? row.template?.models.length ?? 0;

export const enabledStatus = (row: EnabledRow): string =>
  row.template?.status === 'Enabled' ? 'Ready' : (row.template?.status ?? '');

export type FilterType = 'model' | 'subscription';
export type FilterValue = string | { label: string; value: string } | undefined;
export type FilterData = Record<FilterType, FilterValue>;

export const filterOptions: Record<FilterType, string> = {
  model: 'Model',
  subscription: 'Subscription',
};

export const matchesFilter = (filter: FilterValue, values: Array<string | undefined>): boolean => {
  if (!filter) {
    return true;
  }
  const query = (typeof filter === 'string' ? filter : filter.value).trim().toLowerCase();
  return (
    !query ||
    values.some((value) =>
      typeof filter === 'string'
        ? value?.toLowerCase().includes(query)
        : value?.toLowerCase() === query,
    )
  );
};

/** Join by the server-assigned subscription name so template subscriptions appear only once. */
export const buildEnabledRows = (
  templates: OrganizationServiceTemplate[],
  subscriptions: MaaSSubscription[],
): EnabledRow[] => {
  const activeTemplates = templates.filter((template) => template.status !== 'Disabled');
  const bySubscriptionName = new Map(
    activeTemplates
      .filter((template) => template.subscriptionName)
      .map((template) => [template.subscriptionName, template]),
  );
  const rows: EnabledRow[] = subscriptions.map((subscription) => ({
    key: subscription.name,
    subscription,
    template: bySubscriptionName.get(subscription.name),
  }));
  const listedNames = new Set(subscriptions.map((subscription) => subscription.name));
  activeTemplates.forEach((template) => {
    if (!template.subscriptionName || !listedNames.has(template.subscriptionName)) {
      rows.push({ key: `template:${template.id}`, template, subscription: undefined });
    }
  });
  return rows;
};
