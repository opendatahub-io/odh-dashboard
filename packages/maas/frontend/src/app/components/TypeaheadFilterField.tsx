import * as React from 'react';
import TypeaheadSelect, {
  TypeaheadSelectOption,
} from '@odh-dashboard/ui-core/components/TypeaheadSelect';

export type TypeaheadFilterOption = TypeaheadSelectOption & {
  /** Additional strings the typeahead search matches besides the option label and value. */
  searchAliases?: string[];
};

export type TypeaheadFilterFieldProps = {
  options: TypeaheadFilterOption[];
  placeholder: string;
  testId: string;
  onChange: (value?: string, label?: string) => void;
  /** Current filter value: the selected option value or a typed text fragment. */
  value?: string;
  /** Label of an exact selection; a value without a label is a typed text fragment. */
  label?: string;
  /** Fired when a filter is applied, either by selecting an option or committing a typed fragment. */
  onFilterApplied?: () => void;
};

/** Matches the typed filter text against the option label, its resource name, or its search aliases. */
export const filterByLabelOrValue = (
  filterValue: string,
  options: TypeaheadFilterOption[],
): TypeaheadFilterOption[] => {
  const search = filterValue.trim().toLowerCase();
  return search
    ? options.filter(
        (option) =>
          String(option.content).toLowerCase().includes(search) ||
          String(option.value).toLowerCase().includes(search) ||
          option.searchAliases?.some((alias) => alias.toLowerCase().includes(search)),
      )
    : options;
};

/**
 * Base prefix for a synthesized fragment option. The component extends it past
 * any option value that already uses it, so a fragment value never collides
 * with a resource option value and a committed fragment keeps fragment
 * semantics even when its text equals an existing resource name.
 */
const FRAGMENT_VALUE_PREFIX = '__maas-fragment__:';

/**
 * Base prefix for the toggle's display identity of a committed fragment. It is
 * a different family from FRAGMENT_VALUE_PREFIX so the aria-disabled display
 * option never shares a value with the selectable fragment option for the same
 * text. TypeaheadSelect resolves a click to the first option with a matching
 * value, so a shared value would select the disabled display option and drop
 * the "Filter by" action.
 */
const DISPLAY_VALUE_PREFIX = '__maas-display__:';

/**
 * Builds the "Filter by" fragment option for the currently typed text. Unlike
 * TypeaheadSelect's built-in creatable behavior, the fragment option is offered
 * even when the typed text exactly matches an existing option, so committing a
 * partial-text fragment stays possible for every query.
 */
const toFragmentOption = (filterValue: string, prefix: string): TypeaheadSelectOption => ({
  value: `${prefix}${filterValue}`,
  content: `Filter by "${filterValue}"`,
  isCreateOption: true,
});

/** Extends a base prefix past any option value that already uses it. */
const unusedValuePrefix = (base: string, options: TypeaheadSelectOption[]): string => {
  let prefix = base;
  while (options.some((option) => String(option.value).startsWith(prefix))) {
    prefix += '_';
  }
  return prefix;
};

/** Deduplicates labels by resource name and sorts them for display. */
export const toSelectOptions = (labels: Map<string, string>): TypeaheadSelectOption[] =>
  Array.from(labels.entries())
    .toSorted(([, a], [, b]) => a.localeCompare(b))
    .map(([value, content]) => ({ value, content }));

/**
 * Typeahead select for table filtering: users pick a specific value from the
 * menu or type a partial text fragment (e.g. "7B") and commit it via the
 * "Filter by" create option to match all rows containing that fragment.
 */
const TypeaheadFilterField: React.FC<TypeaheadFilterFieldProps> = ({
  options,
  placeholder,
  testId,
  onChange,
  value,
  label,
  onFilterApplied,
}) => {
  // Track the typed text so the fragment option can be part of selectOptions;
  // TypeaheadSelect only resolves selections against selectOptions.
  const [filterValue, setFilterValue] = React.useState('');

  // No option value starts with either prefix, so a synthesized value can never
  // equal a resource option value (which would resolve the selection into an
  // exact resource selection). The prefixes also have distinct bases, so a
  // fragment option value can never equal a display option value.
  const { fragmentPrefix, displayPrefix } = React.useMemo(
    () => ({
      fragmentPrefix: unusedValuePrefix(FRAGMENT_VALUE_PREFIX, options),
      displayPrefix: unusedValuePrefix(DISPLAY_VALUE_PREFIX, options),
    }),
    [options],
  );

  // An exact selection carries its label; a value without one is a fragment.
  const isFragment = Boolean(value) && label === undefined;
  // A fragment's display option gets its own identity so it can never resolve
  // to a resource value or to the selectable fragment option; the toggle then
  // shows the typed text even when that text equals a resource name.
  const displayValue = isFragment ? `${displayPrefix}${value}` : value;

  // A committed fragment (or a navigation-initialized display name) has no
  // option with a matching resource value; synthesize one so it stays visible
  // in the toggle and can be cleared like a regular selection. It is aria
  // disabled so the menu never presents it as a selectable resource.
  const selectOptions = React.useMemo(() => {
    const base =
      displayValue && !options.some((o) => String(o.value) === displayValue)
        ? [
            ...options,
            { value: displayValue, content: label ?? String(value), isAriaDisabled: true },
          ]
        : options;
    // Whitespace-only input must not offer a fragment: the overview filtering
    // logic treats an all-whitespace fragment as no filter at all.
    const trimmed = filterValue.trim();
    return trimmed ? [...base, toFragmentOption(trimmed, fragmentPrefix)] : base;
  }, [options, displayValue, value, label, filterValue, fragmentPrefix]);

  return (
    <TypeaheadSelect
      selectOptions={selectOptions}
      selected={displayValue}
      onSelect={(event, selection) => {
        const selected = String(selection);
        // Resolve against the original options first: a resource value that
        // happens to begin with the fragment prefix must stay an exact
        // selection with its own label, not be truncated into a fragment.
        const option = options.find((o) => String(o.value) === selected);
        // A displayed fragment selection carries the display identity;
        // TypeaheadSelect replays it when clearing edited input, which is not a
        // new choice.
        if (selected.startsWith(displayPrefix)) {
          return;
        }
        const selectedFragment = !option && selected.startsWith(fragmentPrefix);
        const nextValue = selectedFragment ? selected.slice(fragmentPrefix.length) : selected;
        // TypeaheadSelect replays the current selection without an event when
        // clearing edited input. A replay carries no new choice, so leave the
        // applied filter untouched; committing the same text as the other kind
        // does change how it filters.
        if (!event && nextValue === value && selectedFragment === isFragment) {
          return;
        }
        if (option) {
          onChange(selected, String(option.content));
        } else {
          // A fragment option selection commits the typed text as a fragment.
          onChange(nextValue);
        }
        onFilterApplied?.();
      }}
      onClearSelection={() => onChange('')}
      onInputChange={setFilterValue}
      onToggle={(nextIsOpen) => {
        // Drop the typed text once the menu closes so the fragment option
        // does not linger in the option list
        if (!nextIsOpen) {
          setFilterValue('');
        }
      }}
      filterFunction={filterByLabelOrValue}
      allowClear
      isRequired={false}
      isScrollable
      placeholder={placeholder}
      toggleWidth="350px"
      dataTestId={testId}
    />
  );
};

export default TypeaheadFilterField;
