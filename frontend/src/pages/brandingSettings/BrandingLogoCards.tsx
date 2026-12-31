import * as React from 'react';
import {
  Card,
  CardBody,
  CardHeader,
  CardTitle,
  FormGroup,
  FormHelperText,
  Grid,
  GridItem,
  HelperText,
  HelperTextItem,
} from '@patternfly/react-core';
import type { BrandingSectionId } from './types';

type BrandingLogoCardsProps = {
  section: BrandingSectionId;
  isDual: boolean;
  /** What a save does with a dark logo that "Single" does not show. */
  darkLogoNote?: string;
  isDisabled: boolean;
  onChange: (isDual: boolean) => void;
};

const CARDS = [
  {
    id: 'single',
    isDualCard: false,
    title: 'Single',
    description: 'Use one logo for all color schemes.',
  },
  {
    id: 'dual',
    isDualCard: true,
    title: 'Dual',
    description: 'Use different logos for light and dark schemes.',
  },
];

const BrandingLogoCards: React.FC<BrandingLogoCardsProps> = ({
  section,
  isDual,
  darkLogoNote,
  isDisabled,
  onChange,
}) => {
  const groupId = `branding-${section}-logo`;
  const noteId = `${groupId}-note`;

  return (
    <FormGroup role="radiogroup" label="Logo" fieldId={groupId} aria-describedby={noteId}>
      <Grid hasGutter>
        {CARDS.map(({ id, isDualCard, title, description }) => {
          const cardId = `${groupId}-${id}`;
          return (
            <GridItem key={id} span={12} md={6}>
              <Card
                id={cardId}
                isCompact
                isFullHeight
                isSelectable
                isSelected={isDual === isDualCard}
                isDisabled={isDisabled}
                data-testid={cardId}
              >
                <CardHeader
                  selectableActions={{
                    selectableActionId: `${cardId}-radio`,
                    selectableActionAriaLabelledby: `${cardId}-title`,
                    name: groupId,
                    variant: 'single',
                    onChange: () => onChange(isDualCard),
                  }}
                >
                  <CardTitle id={`${cardId}-title`}>{title}</CardTitle>
                </CardHeader>
                <CardBody>{description}</CardBody>
              </Card>
            </GridItem>
          );
        })}
      </Grid>
      <FormHelperText>
        <HelperText id={noteId} isLiveRegion>
          {darkLogoNote ? (
            <HelperTextItem variant="warning" data-testid={`${groupId}-dark-note`}>
              {darkLogoNote}
            </HelperTextItem>
          ) : null}
        </HelperText>
      </FormHelperText>
    </FormGroup>
  );
};

export default BrandingLogoCards;
