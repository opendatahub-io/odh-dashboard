import React from 'react';
import { ExclamationCircleIcon, QuestionCircleIcon } from '@patternfly/react-icons';
import {
  PageGroup,
  PageSection,
  Content,
  EmptyState,
  EmptyStateVariant,
  Spinner,
  EmptyStateBody,
  PageBreadcrumb,
  StackItem,
  Stack,
  Flex,
  FlexItem,
  Divider,
} from '@patternfly/react-core';
import './ApplicationsPage.scss';

export type ApplicationsPageProps = {
  title?: React.ReactNode;
  breadcrumb?: React.ReactNode;
  description?: React.ReactNode;
  loaded: boolean;
  empty: boolean;
  loadError?: Error;
  loadErrorPage?: React.ReactNode;
  children?: React.ReactNode;
  errorMessage?: string;
  emptyMessage?: string;
  emptyStatePage?: React.ReactNode;
  headerAction?: React.ReactNode;
  headerContent?: React.ReactNode;
  provideChildrenPadding?: boolean;
  removeChildrenTopPadding?: boolean;
  subtext?: React.ReactNode;
  subtitle?: React.ReactNode;
  isHeaderSticky?: boolean;
  loadingContent?: React.ReactNode;
  noHeader?: boolean;
  noTitle?: boolean;
  keepBodyWrapper?: boolean;
  footer?: React.ReactNode;
  scrollableContentId?: string;
  scrollableContentAriaLabel?: string;
};

const ApplicationsPage: React.FC<ApplicationsPageProps> = ({
  title,
  breadcrumb,
  description,
  loaded,
  empty,
  loadError,
  loadErrorPage,
  children,
  errorMessage,
  emptyMessage,
  emptyStatePage,
  headerAction,
  headerContent,
  provideChildrenPadding,
  removeChildrenTopPadding,
  keepBodyWrapper = true,
  subtext,
  subtitle,
  isHeaderSticky,
  loadingContent,
  noHeader,
  noTitle,
  footer,
  scrollableContentId,
  scrollableContentAriaLabel = 'Form content',
}) => {
  const renderHeader = () => (
    <PageSection
      hasBodyWrapper={false}
      className="odh-dashboard-applications-page-header"
      data-testid="app-page-header"
    >
      <Stack hasGutter>
        <StackItem>
          <Flex
            justifyContent={{ default: 'justifyContentSpaceBetween' }}
            alignItems={{ default: 'alignItemsFlexStart' }}
          >
            <FlexItem flex={{ default: 'flex_1' }}>
              {!noTitle && (
                <Content
                  component="h1"
                  className="odh-dashboard-applications-page-header__title"
                  data-testid="app-page-title"
                >
                  {title}
                </Content>
              )}
              <Stack hasGutter className="odh-dashboard-applications-page-header__description">
                {subtitle && (
                  <StackItem>
                    <Content
                      component="p"
                      className="pf-v6-u-color-200"
                      data-testid="app-page-subtitle"
                    >
                      {subtitle}
                    </Content>
                  </StackItem>
                )}
                {subtext && <StackItem>{subtext}</StackItem>}
                {description && (
                  <StackItem data-testid="app-page-description">{description}</StackItem>
                )}
              </Stack>
            </FlexItem>
            <FlexItem>{headerAction}</FlexItem>
          </Flex>
        </StackItem>
        {headerContent && <StackItem>{headerContent}</StackItem>}
      </Stack>
    </PageSection>
  );

  const renderContents = () => {
    if (loadError) {
      return !loadErrorPage ? (
        <PageSection hasBodyWrapper={false} isFilled>
          <EmptyState
            headingLevel="h1"
            icon={ExclamationCircleIcon}
            titleText={errorMessage !== undefined ? errorMessage : 'Error loading components'}
            variant={EmptyStateVariant.lg}
            data-id="error-empty-state"
            data-testid="error-empty-state"
          >
            <EmptyStateBody data-testid="error-empty-state-body">
              {loadError.message}
            </EmptyStateBody>
          </EmptyState>
        </PageSection>
      ) : (
        loadErrorPage
      );
    }

    if (!loaded) {
      return (
        loadingContent || (
          <PageSection hasBodyWrapper={false} isFilled>
            <EmptyState
              headingLevel="h1"
              titleText="Loading"
              variant={EmptyStateVariant.lg}
              data-id="loading-empty-state"
              data-testid="loading-empty-state"
            >
              <Spinner size="xl" />
            </EmptyState>
          </PageSection>
        )
      );
    }

    if (empty) {
      return !emptyStatePage ? (
        <PageSection hasBodyWrapper={false} isFilled>
          <EmptyState
            headingLevel="h1"
            icon={QuestionCircleIcon}
            titleText={emptyMessage !== undefined ? emptyMessage : 'No Components Found'}
            variant={EmptyStateVariant.lg}
            data-id="empty-empty-state"
          />
        </PageSection>
      ) : (
        emptyStatePage
      );
    }

    if (provideChildrenPadding) {
      return (
        <PageSection
          isFilled
          hasBodyWrapper={keepBodyWrapper}
          style={removeChildrenTopPadding ? { paddingTop: 0 } : undefined}
        >
          {children}
        </PageSection>
      );
    }

    return children;
  };

  return (
    // TODO: PageBreadcrumb and the PageSection items here are children of the DrawerBody not the PageMain. DrawerBody is not flex which the Page items expect the parent to be.
    <Flex
      direction={{ default: 'column' }}
      flexWrap={{ default: 'nowrap' }}
      className="pf-v6-u-h-100"
    >
      <FlexItem>
        {breadcrumb && <PageBreadcrumb hasBodyWrapper={false}>{breadcrumb}</PageBreadcrumb>}
      </FlexItem>
      {isHeaderSticky && !noHeader ? (
        <PageGroup isFilled={false} stickyOnBreakpoint={{ default: 'top' }}>
          {renderHeader()}
        </PageGroup>
      ) : (
        <FlexItem>{!noHeader && renderHeader()}</FlexItem>
      )}
      {footer && loaded && !empty && !loadError ? (
        <>
          <PageSection
            isFilled
            hasOverflowScroll
            hasBodyWrapper={false}
            padding={{ default: 'noPadding' }}
            className="odh-dashboard-applications-page__scroll-content"
            aria-label={scrollableContentAriaLabel}
            id={scrollableContentId}
            data-testid={scrollableContentId ?? 'applications-page-scroll-content'}
          >
            {renderContents()}
          </PageSection>
          <Divider />
          <PageSection component="footer" hasBodyWrapper={false}>
            {footer}
          </PageSection>
        </>
      ) : (
        <FlexItem flex={{ default: 'flex_1' }}>
          <Flex
            direction={{ default: 'column' }}
            className="pf-v6-u-h-100"
            flexWrap={{ default: 'nowrap' }}
          >
            {renderContents()}
          </Flex>
        </FlexItem>
      )}
    </Flex>
  );
};

export default ApplicationsPage;
