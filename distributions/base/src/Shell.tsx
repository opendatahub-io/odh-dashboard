import React from 'react';
import '@patternfly/patternfly/patternfly.min.css';
import '@patternfly/patternfly/patternfly-addons.css';
import { Page, Bullseye, Spinner } from '@patternfly/react-core';

type ShellProps = {
  masthead: React.ReactNode;
  sidebar: React.ReactNode;
  banner?: React.ReactNode;
  children: React.ReactNode;
  loading?: boolean;
};

const Shell: React.FC<ShellProps> = ({ masthead, sidebar, banner, children, loading }) => {
  if (loading) {
    return (
      <Bullseye>
        <Spinner />
      </Bullseye>
    );
  }

  return (
    <Page
      className="base-app-shell"
      isManagedSidebar
      isContentFilled
      masthead={masthead}
      sidebar={sidebar}
      banner={banner}
      mainContainerId="base-app-shell-main"
    >
      {children}
    </Page>
  );
};

export default Shell;
