import * as React from 'react';
import { Dashboard, type DashboardProps } from '@perses-dev/dashboards';

const DEFAULT_EMPTY_DASHBOARD_PROPS = {
  title: 'No metrics',
  description:
    'Either no observability metrics are available yet, or none exist in the selected time period. Choose a different time period, or check back later.',
};

export type PersesDashboardProps = DashboardProps;

/**
 * Renders the Perses dashboard panel grid.
 * Must be rendered inside a PersesProvider.
 */
const PersesDashboard: React.FC<PersesDashboardProps> = ({
  emptyDashboardProps = DEFAULT_EMPTY_DASHBOARD_PROPS,
  ...rest
}) => <Dashboard emptyDashboardProps={emptyDashboardProps} {...rest} />;

export default PersesDashboard;
