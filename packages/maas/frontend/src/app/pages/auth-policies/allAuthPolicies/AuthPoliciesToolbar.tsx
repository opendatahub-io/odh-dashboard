import * as React from 'react';
import { Button, ToolbarGroup, ToolbarItem } from '@patternfly/react-core';
import FilterToolbar from '@odh-dashboard/ui-core/components/FilterToolbar';
import { Link } from 'react-router-dom';
import { useTrackEvent } from '@odh-dashboard/analytics/react';
import { getAuthPolicyCreateUrl } from '~/app/utilities/maasGovernanceNavigation';
import { MaaSAuthPolicy } from '~/app/types/subscriptions';
import TypeaheadFilterField, { toSelectOptions } from '~/app/components/TypeaheadFilterField';
import {
  EventTrackingFilterAttribute,
  EventTrackingResourceType,
  MaaSEvents,
  MaaSSettingsListFilteredProperties,
} from '~/app/types/event-tracking';
import {
  AuthPoliciesFilterDataType,
  AuthPoliciesFilterOptions,
  authPoliciesFilterOptions,
} from './const';

type AuthPoliciesToolbarProps = {
  filterData: AuthPoliciesFilterDataType;
  onFilterUpdate: (
    key: AuthPoliciesFilterOptions,
    value?: string | { label: string; value: string },
  ) => void;
  /** Source of the typeahead filter options; values match on resource names. */
  authPolicies: MaaSAuthPolicy[];
  returnTo?: string;
};

/**
 * Toolbar for the MaaS governance authorization policies tab: filters the
 * policies table through Model / Group / Authorization policy typeahead
 * selects where the user picks a value from a list, types to narrow the list
 * and selects an item, or commits a partial text fragment to match all rows
 * containing it.
 */
const AuthPoliciesToolbar: React.FC<AuthPoliciesToolbarProps> = ({
  filterData,
  onFilterUpdate,
  authPolicies,
  returnTo,
}) => {
  const trackEvent = useTrackEvent();
  const { modelOptions, groupOptions, policyOptions } = React.useMemo(() => {
    const modelLabels = new Map<string, string>();
    const modelAliases = new Map<string, string[]>();
    const groupLabels = new Map<string, string>();
    const policyLabels = new Map<string, string>();
    authPolicies.forEach((policy) => {
      policyLabels.set(policy.name, policy.displayName ?? policy.name);
      policy.subjects.groups?.forEach((group) => groupLabels.set(group.name, group.name));
      policy.modelRefs.forEach((modelRef) => {
        const knownLabel = modelLabels.get(modelRef.name);
        if (!modelRef.displayName) {
          // A reference without a display name must not replace a label already
          // known for that model from another namespace's reference
          modelLabels.set(modelRef.name, knownLabel ?? modelRef.name);
          return;
        }
        if (knownLabel === undefined || knownLabel === modelRef.name) {
          modelLabels.set(modelRef.name, modelRef.displayName);
        } else if (knownLabel !== modelRef.displayName) {
          // Alternate display names stay searchable so the option is findable
          // by any name its references use
          const aliases = modelAliases.get(modelRef.name) ?? [];
          if (!aliases.includes(modelRef.displayName)) {
            modelAliases.set(modelRef.name, [...aliases, modelRef.displayName]);
          }
        }
      });
    });
    return {
      // The option value stays the model name so an exact selection matches
      // every policy referencing that model
      modelOptions: Array.from(modelLabels.entries())
        .toSorted(([, a], [, b]) => a.localeCompare(b))
        .map(([value, content]) => {
          const searchAliases = modelAliases.get(value);
          return { value, content, ...(searchAliases ? { searchAliases } : {}) };
        }),
      groupOptions: toSelectOptions(groupLabels),
      policyOptions: toSelectOptions(policyLabels),
    };
  }, [authPolicies]);

  const fireFiltered = (filterAttribute: EventTrackingFilterAttribute) =>
    trackEvent(MaaSEvents.MAAS_SETTINGS_LIST_FILTERED, {
      resourceType: EventTrackingResourceType.AUTHPOLICY,
      filterAttribute,
    } satisfies MaaSSettingsListFilteredProperties);

  return (
    <FilterToolbar<AuthPoliciesFilterOptions>
      testId="auth-policies-table-toolbar"
      filterOptions={authPoliciesFilterOptions}
      filterOptionRenders={{
        [AuthPoliciesFilterOptions.model]: ({ onChange, value, label }) => (
          <TypeaheadFilterField
            options={modelOptions}
            placeholder="Filter by model name, ID, or description"
            testId="auth-policies-model-filter-toggle"
            onChange={onChange}
            value={value}
            label={label}
            onFilterApplied={() => fireFiltered(EventTrackingFilterAttribute.MODEL)}
          />
        ),
        [AuthPoliciesFilterOptions.group]: ({ onChange, value, label }) => (
          <TypeaheadFilterField
            options={groupOptions}
            placeholder="Filter by group name"
            testId="auth-policies-group-filter-toggle"
            onChange={onChange}
            value={value}
            label={label}
            onFilterApplied={() => fireFiltered(EventTrackingFilterAttribute.GROUP)}
          />
        ),
        [AuthPoliciesFilterOptions.policy]: ({ onChange, value, label }) => (
          <TypeaheadFilterField
            options={policyOptions}
            placeholder="Filter by authorization policy name"
            testId="auth-policies-policy-filter-toggle"
            onChange={onChange}
            value={value}
            label={label}
            onFilterApplied={() => fireFiltered(EventTrackingFilterAttribute.POLICY)}
          />
        ),
      }}
      filterData={filterData}
      onFilterUpdate={onFilterUpdate}
    >
      <ToolbarGroup>
        <ToolbarItem>
          <Button
            variant="primary"
            component={(props) => (
              <Link
                {...props}
                to={getAuthPolicyCreateUrl()}
                state={returnTo ? { returnTo } : undefined}
              />
            )}
            data-testid="create-auth-policy-button"
          >
            Create authorization policy
          </Button>
        </ToolbarItem>
      </ToolbarGroup>
    </FilterToolbar>
  );
};

export default AuthPoliciesToolbar;
