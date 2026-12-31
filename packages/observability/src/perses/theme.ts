import React from 'react';
import { Theme, ThemeOptions } from '@mui/material';
import { ChartThemeColor, getThemeColors } from '@patternfly/react-charts/victory';
import {
  generateChartsTheme,
  getTheme,
  PersesChartsTheme,
  typography,
} from '@perses-dev/components';
import {
  t_color_gray_95,
  t_color_white,
  t_global_color_brand_default,
  t_global_color_brand_hover,
  t_global_spacer_md,
} from '@patternfly/react-tokens';
import { useThemeContext } from '@odh-dashboard/ui-core/contexts/ThemeContext';

// Extend MUI theme to include x-date-pickers components
declare module '@mui/material/styles' {
  interface Components {
    MuiPickersDay?: object;
    MuiClock?: object;
    MuiClockPointer?: object;
    MuiClockNumber?: object;
    MuiStaticDateTimePicker?: {
      defaultProps?: {
        minDate?: Date;
        maxDate?: Date;
      };
    };
    MuiDateTimeField?: {
      defaultProps?: {
        minDate?: Date;
        maxDate?: Date;
      };
    };
  }
}

/**
 * MUI X defaults Custom Time Range years to 1900–2099. Bound the picker via theme
 * defaultProps (Perses DateTimeRangePicker does not expose minDate/maxDate).
 * Keep a little future headroom for timezone / "now" edge cases.
 *
 * Custom range becomes 2020 to current year + 1.
 */
const getCustomTimeRangeDateBounds = (currentYear: number): { minDate: Date; maxDate: Date } => ({
  minDate: new Date(2020, 0, 1),
  maxDate: new Date(currentYear + 1, 11, 31),
});

// Override eChart defaults with PatternFly colors.
const patternflyBlue400 = '#0066cc';
const patternflyBlue500 = '#004080';
const patternflyBlue600 = '#002952';
const defaultPaletteColors = [patternflyBlue400, patternflyBlue500, patternflyBlue600];

const chartColorScale = getThemeColors(ChartThemeColor.multiUnordered).chart?.colorScale;
const patternflyChartsMultiUnorderedPalette = Array.isArray(chartColorScale)
  ? chartColorScale.flatMap((cssColor) => {
      // colors stored as 'var(--pf-chart-theme--multi-color-unordered--ColorScale--3400, #73c5c5)'
      // need to extract the hex value, because fillStyle() of <canvas> does not support CSS vars
      const match = cssColor.match(/#[a-fA-F0-9]+/);
      return match ? [match[0]] : [];
    })
  : [];

type PatternFlyTheme = 'light' | 'dark';

const mapPatterflyThemeToMUI = (theme: PatternFlyTheme, currentYear: number): ThemeOptions => {
  const isDark = theme === 'dark';
  const primaryTextColor = isDark ? t_color_white.value : t_color_gray_95.value;
  // MUI color utilities need a concrete palette value, not a CSS variable.
  const primaryBackgroundColor = isDark ? '#000000' : t_color_white.value;
  const { minDate, maxDate } = getCustomTimeRangeDateBounds(currentYear);

  return {
    typography: {
      ...typography,
      fontFamily: 'var(--pf-t--global--font--family--body)',
      subtitle1: {
        // Card Heading
        fontFamily: 'var(--pf-t--global--font--family--heading)',
        fontWeight: 'var(--pf-t--global--font--weight--heading--default)',
        lineHeight: 'var(--pf-v6-c-card__title-text--LineHeight)',
        fontSize: 'var(--pf-t--global--font--size--heading--sm)',
      },
      h2: {
        // Panel Group Heading
        color: 'var(--pf-t--global--text--color--regular)',
        fontFamily: 'var(--pf-t--global--font--family--heading)',
        fontWeight: 'var(--pf-t--global--font--weight--heading--default)',
        fontSize: 'var(--pf-t--global--font--size--600)',
      },
    },
    palette: {
      primary: {
        // Maps to PatternFly brand tokens: default, hover, clicked
        light: t_global_color_brand_default.value,
        main: t_global_color_brand_default.value,
        dark: t_global_color_brand_hover.value, // MUI uses 'dark' for hover
        contrastText: t_color_white.value,
      },
      secondary: {
        main: primaryTextColor,
        light: primaryTextColor,
        dark: primaryTextColor,
      },
      background: {
        default: primaryBackgroundColor,
        paper: primaryBackgroundColor,
      },
      text: {
        primary: primaryTextColor,
        secondary: primaryTextColor,
        disabled: primaryTextColor,
      },
    },
    components: {
      MuiTypography: {
        styleOverrides: {
          root: {
            // Custom Time Range Selector
            '&.MuiClock-meridiemText': {
              color: primaryTextColor,
            },
          },
        },
      },
      MuiSvgIcon: {
        styleOverrides: {
          root: {
            color: theme === 'dark' ? t_color_white.value : t_color_gray_95.value,
          },
        },
      },
      MuiCard: {
        styleOverrides: {
          root: {
            borderRadius: 'var(--pf-t--global--border--radius--medium)',
            borderColor: 'var(--pf-t--global--border--color--default)',
          },
        },
      },
      MuiCardHeader: {
        styleOverrides: {
          root: {
            '&.MuiCardHeader-root': {
              borderBottom: 'none',
              paddingBlockEnd: 'var(--pf-t--global--spacer--md)',
              paddingBlockStart: 'var(--pf-t--global--spacer--lg)',
              paddingLeft: 'var(--pf-t--global--spacer--lg)',
              paddingRight: 'var(--pf-t--global--spacer--lg)',
            },
          },
        },
      },
      MuiCardContent: {
        styleOverrides: {
          root: {
            '&.MuiCardContent-root': {
              borderTop: 'none',
              '&:last-child': {
                paddingBottom: 'var(--pf-t--global--spacer--lg)',
                paddingLeft: 'var(--pf-t--global--spacer--lg)',
                paddingRight: 'var(--pf-t--global--spacer--lg)',
              },
            },
          },
        },
      },
      MuiOutlinedInput: {
        styleOverrides: {
          // Hide the notched outline (no floating label in border)
          notchedOutline: {
            border: 'none',
          },
          root: {
            // Bootstrap-style: full border on the root instead
            borderRadius: 'var(--pf-t--global--border--radius--small)',
            border: '1px solid',
            borderColor: 'var(--pf-t--global--border--color--default)',
            backgroundColor: 'var(--pf-t--global--background--color--primary--default)',
            '&:hover': {
              borderColor: 'var(--pf-t--global--border--color--hover)',
            },
            '&.Mui-focused': {
              borderColor: 'var(--pf-t--global--border--color--clicked)',
            },
          },
          input: {
            padding: 'var(--pf-t--global--spacer--sm) var(--pf-t--global--spacer--md)',
          },
        },
      },
      MuiAutocomplete: {
        styleOverrides: {
          option: {
            padding: 'var(--pf-t--global--spacer--sm) var(--pf-t--global--spacer--md)',
            paddingRight: 'var(--pf-t--global--spacer--lg) !important',
          },
          paper: {
            backgroundColor: 'var(--pf-t--global--background--color--floating--default)',
          },
        },
      },
      MuiSelect: {
        styleOverrides: {
          icon: {
            color: primaryTextColor,
          },
        },
      },
      MuiCheckbox: {
        styleOverrides: {
          root: {
            color: 'var(--pf-t--global--border--color--default)',
            '& .MuiSvgIcon-root': {
              color: 'inherit',
            },
            '&.Mui-checked': {
              color: 'var(--pf-t--global--color--brand--default)',
            },
            '&.MuiCheckbox-indeterminate': {
              color: 'var(--pf-t--global--color--brand--default)',
            },
          },
        },
      },
      MuiFormLabel: {
        styleOverrides: {
          root: {
            color: 'var(--pf-t--global--text--color--regular)',
            fontWeight: 'var(--pf-t--global--font--weight--body--bold)',
            // Ensure consistent left alignment
            paddingLeft: 0,
            marginLeft: 0,
            '&.Mui-focused': {
              color: 'var(--pf-t--global--text--color--regular)',
            },
          },
        },
      },
      MuiInputLabel: {
        styleOverrides: {
          root: {
            color: 'var(--pf-t--global--text--color--regular)',
            fontWeight: 'var(--pf-t--global--font--weight--body--bold)',
            // Position label above input (standard-like behavior)
            position: 'relative',
            transform: 'none',
            marginBottom: 'var(--pf-t--global--spacer--sm)',
            marginLeft: 0,
            paddingLeft: 0,
            fontSize: 'var(--pf-t--global--font--size--body--default)',
            '&.Mui-focused': {
              color: 'var(--pf-t--global--text--color--regular)',
            },
            '&.MuiInputLabel-shrink': {
              transform: 'none',
              fontWeight: 'var(--pf-t--global--font--weight--body--bold)',
              marginLeft: 0,
              paddingLeft: 0,
            },
            '&.MuiInputLabel-outlined': {
              fontWeight: 'var(--pf-t--global--font--weight--body--bold)',
            },
            '&.MuiInputLabel-outlined.MuiInputLabel-shrink': {
              fontWeight: 'var(--pf-t--global--font--weight--body--bold)',
            },
          },
          shrink: {
            fontWeight: 'var(--pf-t--global--font--weight--body--bold)',
          },
          outlined: {
            fontWeight: 'var(--pf-t--global--font--weight--body--bold)',
          },
        },
      },
      MuiFormControl: {},
      MuiFormHelperText: {
        styleOverrides: {
          root: {
            marginLeft: 0,
          },
        },
      },
      MuiStack: {},
      MuiDialogTitle: {
        styleOverrides: {
          root: {
            padding: 'var(--pf-t--global--spacer--lg)',
            fontSize: 'var(--pf-t--global--font--size--heading--md)',
            fontWeight: 'var(--pf-t--global--font--weight--heading--default)',
          },
        },
      },
      MuiDialogActions: {
        styleOverrides: {
          root: {
            padding: 'var(--pf-t--global--spacer--lg)',
          },
        },
      },
      // Floating overlays must stay opaque in glass mode — the primary surface
      // token they would inherit is translucent under glass, letting the page
      // content behind a dropdown show through. PatternFly's own menus use the
      // floating token for exactly this distinction.
      MuiMenu: {
        styleOverrides: {
          paper: {
            backgroundColor: 'var(--pf-t--global--background--color--floating--default)',
          },
        },
      },
      MuiPopover: {
        styleOverrides: {
          paper: {
            backgroundColor: 'var(--pf-t--global--background--color--floating--default)',
          },
        },
      },
      MuiDialog: {
        styleOverrides: {
          paper: {
            borderRadius: 'var(--pf-t--global--border--radius--large)',
          },
          root: {
            // Styles scoped to modal/dialog only
            '& .MuiStack-root': {
              paddingTop: t_global_spacer_md.value,
            },
            '& .MuiFormLabel-root, & .MuiInputLabel-root': {
              paddingLeft: 0,
              fontWeight: 'var(--pf-t--global--font--weight--body--bold)',
            },
            // Target the label that's a sibling of the PromQL expression editor
            '& .MuiStack-root:has([data-testid="promql_expression_editor"]) > .MuiInputLabel-root':
              {
                left: 0,
                marginLeft: 0,
              },
            // Only apply margin-top to icon button directly adjacent to PromQL expression editor
            '& [data-testid="promql_expression_editor"] + .MuiIconButton-root': {
              marginTop: t_global_spacer_md.value,
            },
            // CodeMirror editor text - always dark
            '& .cm-line': {
              color: t_color_gray_95.value,
            },
          },
        },
      },
      MuiTooltip: {
        styleOverrides: {
          tooltip: {
            // Use PatternFly inverse colors for tooltip
            backgroundColor: 'var(--pf-t--global--background--color--inverse--default)',
            color: 'var(--pf-t--global--text--color--inverse)',
            // Override Typography color inside tooltip
            '& .MuiTypography-root': {
              color: 'var(--pf-t--global--text--color--inverse)',
            },
          },
          arrow: {
            color: 'var(--pf-t--global--background--color--inverse--default)',
          },
        },
      },
      MuiPickersDay: {
        styleOverrides: {
          root: {
            '&.Mui-selected': {
              // Lighter brand bg + dark text in dark theme, default brand bg + white text in light theme
              backgroundColor: 'var(--pf-t--global--color--brand--default)',
              color: 'var(--pf-t--global--text--color--on-brand--default)',
            },
          },
        },
      },
      // Bound year grid / typed absolute ranges (RHOAIENG-77625); Perses does not pass these props.
      MuiStaticDateTimePicker: {
        defaultProps: {
          minDate,
          maxDate,
        },
      },
      MuiDateTimeField: {
        defaultProps: {
          minDate,
          maxDate,
        },
      },
      MuiButton: {
        styleOverrides: {
          root: {
            borderRadius: 'var(--pf-t--global--border--radius--pill)',
          },
          containedPrimary: {
            // Text color for content on brand background
            color: 'var(--pf-t--global--text--color--on-brand--default)',
            backgroundColor: 'var(--pf-t--global--color--brand--default)',
            '&:hover': {
              backgroundColor: 'var(--pf-t--global--color--brand--hover)',
            },
            '&:active': {
              backgroundColor: 'var(--pf-t--global--color--brand--clicked)',
            },
          },
          outlinedPrimary: {
            color: 'var(--pf-t--global--color--brand--default)',
            borderColor: 'var(--pf-t--global--color--brand--default)',
            '&:hover': {
              borderColor: 'var(--pf-t--global--color--brand--hover)',
            },
          },
          outlinedSecondary: {
            // Icon-style buttons (refresh, etc.) - use small radius instead of pill
            borderRadius: 'var(--pf-t--global--border--radius--small)',
            borderColor: 'var(--pf-t--global--border--color--default)',
            '&:hover': {
              borderColor: 'var(--pf-t--global--border--color--hover)',
              backgroundColor: 'var(--pf-t--global--background--color--control--default)',
            },
          },
        },
      },
      MuiClock: {
        styleOverrides: {
          root: {
            // Clock pin (center dot)
            '& .MuiClock-pin': {
              backgroundColor: 'var(--pf-t--global--color--brand--default)',
            },
            // AM/PM buttons when selected
            '& .MuiClock-amButton.Mui-selected, & .MuiClock-pmButton.Mui-selected': {
              backgroundColor: 'var(--pf-t--global--color--brand--default)',
              '&:hover': {
                backgroundColor: 'var(--pf-t--global--color--brand--hover)',
              },
              // AM/PM text inside selected button - use inverse color
              '& .MuiClock-meridiemText': {
                color: 'var(--pf-t--global--text--color--inverse)',
              },
            },
          },
        },
      },
      MuiClockPointer: {
        styleOverrides: {
          root: {
            // Clock hand/pointer
            backgroundColor: 'var(--pf-t--global--color--brand--default)',
          },
          thumb: {
            // Clock pointer thumb (circle at the end)
            backgroundColor: 'var(--pf-t--global--color--brand--default)',
            borderColor: 'var(--pf-t--global--color--brand--default)',
            // Text color - inverse
            color: 'var(--pf-t--global--text--color--inverse)',
          },
        },
      },
      MuiClockNumber: {
        styleOverrides: {
          root: {
            // Selected clock number - use inverse text color
            '&.Mui-selected': {
              color: 'var(--pf-t--global--text--color--inverse)',
            },
          },
        },
      },
      MuiIconButton: {
        styleOverrides: {
          root: {
            // Hide Query Viewer button (aria-label contains "query view")
            '&[aria-label*="query view" i]': {
              display: 'none',
            },
            // Hide panel notices (eg warning: PromQL info: metric might not be a counter, name does not end in _total/_sum/_count/_bucket: "...")
            '&[aria-label="panel notices"]': {
              display: 'none',
            },
          },
        },
      },
    },
  };
};

export const usePatternFlyTheme = (): { muiTheme: Theme; chartsTheme: PersesChartsTheme } => {
  const { theme: contextTheme } = useThemeContext();
  const theme: PatternFlyTheme = contextTheme === 'dark' ? 'dark' : 'light';

  // Rebuild theme when the calendar year changes so maxDate (year + 1) stays current.
  const currentYear = new Date().getFullYear();

  return React.useMemo(() => {
    // MUI buttons are DOM-rendered, so the live PF control-radius token can be
    // passed through as a CSS variable: it follows theme changes without
    // re-creating the MUI theme and keeps the token's unit intact. Falls back
    // to 6px when the token is not defined.
    const controlRadius = 'var(--pf-t--global--border--radius--control--default, 6px)';

    const patternflyMuiTheme = mapPatterflyThemeToMUI(theme, currentYear);
    // Preserve the mapped MuiButton colors/interaction states and override
    // only the root radius so MUI buttons follow the active PF control radius.
    const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
      typeof value === 'object' && value !== null && !Array.isArray(value);
    const muiButton = patternflyMuiTheme.components?.MuiButton;
    const rawStyleOverrides = muiButton?.styleOverrides;
    const muiButtonStyleOverrides: Record<string, unknown> = isPlainRecord(rawStyleOverrides)
      ? rawStyleOverrides
      : {};
    const muiButtonRoot: Record<string, unknown> = isPlainRecord(muiButtonStyleOverrides.root)
      ? muiButtonStyleOverrides.root
      : {};

    const muiTheme = getTheme(theme, {
      shape: {
        borderRadius: 6,
      },
      ...patternflyMuiTheme,
      components: {
        ...(patternflyMuiTheme.components ?? {}),
        MuiButton: {
          ...muiButton,
          styleOverrides: {
            ...muiButtonStyleOverrides,
            root: {
              ...muiButtonRoot,
              borderRadius: controlRadius,
            },
          },
        },
      },
    });

    // PatternFly default text color as hex (ECharts does not resolve CSS variables)
    const defaultTextColor = theme === 'dark' ? t_color_white.value : t_color_gray_95.value;

    const chartsTheme: PersesChartsTheme = generateChartsTheme(muiTheme, {
      echartsTheme: {
        color: patternflyChartsMultiUnorderedPalette,
        tooltip: {
          backgroundColor: 'var(--pf-t--global--background--color--inverse--default)',
        },
      },
      thresholds: {
        defaultColor: defaultTextColor,
        palette: defaultPaletteColors,
      },
    });

    return { muiTheme, chartsTheme };
  }, [theme, currentYear]);
};
