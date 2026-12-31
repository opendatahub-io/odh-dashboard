import * as React from 'react';
import {
  Flex,
  FlexItem,
  FormFieldGroup,
  FormFieldGroupHeader,
  Popover,
} from '@patternfly/react-core';
import { OutlinedQuestionCircleIcon } from '@patternfly/react-icons';
import { DashboardPopupIconButton } from '@odh-dashboard/ui-core';
import FormSection from '#~/components/pf-overrides/FormSection';
import type { BrandingSectionId } from './types';

type BrandingSectionProps = {
  id: BrandingSectionId;
  title: string;
  description?: string;
  helpContent: React.ReactNode;
  visualAssets: React.ReactNode;
  children: React.ReactNode;
};

/** One UI's settings: a header with a help popover, then its text fields and its images. */
const BrandingSection: React.FC<BrandingSectionProps> = ({
  id,
  title,
  description,
  helpContent,
  visualAssets,
  children,
}) => (
  <FormSection
    data-testid={`branding-section-${id}`}
    titleElement="h2"
    title={
      <Flex
        alignItems={{ default: 'alignItemsCenter' }}
        columnGap={{ default: 'columnGapSm' }}
        flexWrap={{ default: 'nowrap' }}
      >
        <FlexItem>{title}</FlexItem>
        <FlexItem>
          <Popover
            headerContent={title}
            bodyContent={helpContent}
            data-testid={`branding-help-content-${id}`}
          >
            <DashboardPopupIconButton
              icon={<OutlinedQuestionCircleIcon />}
              aria-label={`More info about ${title}`}
              data-testid={`branding-help-${id}`}
            />
          </Popover>
        </FlexItem>
      </Flex>
    }
    description={description}
  >
    <FormFieldGroup
      header={
        <FormFieldGroupHeader
          titleText={{ text: 'Text and identity', id: `branding-${id}-text-title` }}
        />
      }
    >
      {children}
    </FormFieldGroup>
    <FormFieldGroup
      header={
        <FormFieldGroupHeader
          titleText={{ text: 'Visual assets', id: `branding-${id}-assets-title` }}
        />
      }
    >
      {visualAssets}
    </FormFieldGroup>
  </FormSection>
);

export default BrandingSection;
