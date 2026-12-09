import React from 'react';
import {
  Alert,
  Bullseye,
  Button,
  Card,
  CardBody,
  CardFooter,
  CardHeader,
  CardTitle,
  EmptyState,
  EmptyStateBody,
  EmptyStateVariant,
  Gallery,
  GalleryItem,
  Label,
  LabelGroup,
  SearchInput,
  Spinner,
  Title,
  Toolbar,
  ToolbarContent,
  ToolbarItem,
} from '@patternfly/react-core';
import { getTemplateDisplayName } from '~/app/utilities/guardrailsUtils';
import { GuardrailTemplate } from '~/app/types';
import './TemplatesTab.scss';

type TemplateCardProps = {
  template: GuardrailTemplate;
  onSelect: (template: GuardrailTemplate) => void;
};

// The design's shield mark: outline with the left half filled, right half
// transparent. Uses currentColor so it follows the theme text color.
const HalfShieldIcon: React.FC<{ size?: number }> = ({ size = 22 }) => (
  <svg
    viewBox="0 0 24 24"
    width={size}
    height={size}
    aria-hidden="true"
    focusable="false"
    role="presentation"
  >
    <path
      d="M12 2 L20 5 V11 C20 16 16.5 19.5 12 22 C7.5 19.5 4 16 4 11 V5 Z"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinejoin="round"
    />
    <path d="M12 2 L4 5 V11 C4 16 7.5 19.5 12 22 Z" fill="currentColor" />
  </svg>
);

const TemplateCard: React.FC<TemplateCardProps> = ({ template, onSelect }) => {
  const displayName = getTemplateDisplayName(template.name);
  return (
    <Card
      isClickable
      onClick={(event: React.MouseEvent) => {
        // Ignore clicks that propagate up from the title link, the add
        // button, and other interactive descendants — they have their own
        // handlers.
        const clickedInteractiveDescendant =
          event.target instanceof Element && !!event.target.closest('a, button, input, label');
        if (!clickedInteractiveDescendant) {
          onSelect(template);
        }
      }}
      isFullHeight
      className="guardrails-template-card"
      data-testid={`guardrails-template-card-${displayName}`}
    >
      <CardHeader
        actions={{
          actions:
            template.source === 'platform' ? (
              <Label data-testid={`guardrails-template-origin-${displayName}`}>Red Hat</Label>
            ) : undefined,
        }}
      >
        <HalfShieldIcon />
      </CardHeader>
      <CardTitle>
        <Button
          variant="link"
          isInline
          onClick={() => onSelect(template)}
          data-testid={`guardrails-template-title-${displayName}`}
        >
          {displayName}
        </Button>
      </CardTitle>
      <CardBody className="pf-v6-u-flex-grow-1">
        <span
          className="pf-v6-u-color-200"
          data-testid={`guardrails-template-description-${displayName}`}
        >
          {template.description ?? '—'}
        </span>
      </CardBody>
      <CardFooter>
        <LabelGroup>
          {(template.actions ?? []).map((action) => (
            <Label
              key={action}
              variant="outline"
              color="blue"
              data-testid={`guardrails-template-actions-${displayName}`}
            >
              {action}
            </Label>
          ))}
          {(template.locations ?? []).map((location) => (
            <Label
              key={location}
              variant="outline"
              data-testid={`guardrails-template-locations-${displayName}`}
            >
              {location}
            </Label>
          ))}
        </LabelGroup>
      </CardFooter>
    </Card>
  );
};

type TemplatesTabProps = {
  templates: GuardrailTemplate[];
  templatesLoaded: boolean;
  templatesError?: Error;
  onSelect: (template: GuardrailTemplate | null) => void;
};

const TemplatesTab: React.FC<TemplatesTabProps> = ({
  templates,
  templatesLoaded,
  templatesError,
  onSelect,
}) => {
  const [query, setQuery] = React.useState('');

  const filteredTemplates = React.useMemo(() => {
    const trimmed = query.trim().toLowerCase();
    if (!trimmed) {
      return templates;
    }
    return templates.filter((template) =>
      `${template.name} ${getTemplateDisplayName(template.name)} ${template.description ?? ''}`
        .toLowerCase()
        .includes(trimmed),
    );
  }, [templates, query]);

  if (templatesError) {
    return (
      <Alert variant="danger" title="Failed to load guardrail templates" isInline>
        {templatesError.message}
      </Alert>
    );
  }

  if (!templatesLoaded) {
    return (
      <Bullseye data-testid="guardrails-templates-loading">
        <Spinner />
      </Bullseye>
    );
  }

  return (
    <>
      <Toolbar data-testid="guardrails-templates-toolbar">
        <ToolbarContent>
          <ToolbarItem>
            <SearchInput
              aria-label="Search guardrail templates"
              placeholder="Search templates"
              value={query}
              onChange={(_event, value) => setQuery(value)}
              onClear={() => setQuery('')}
              data-testid="guardrails-templates-search"
            />
          </ToolbarItem>
        </ToolbarContent>
      </Toolbar>
      {filteredTemplates.length === 0 ? (
        <Bullseye>
          <EmptyState variant={EmptyStateVariant.sm} data-testid="guardrails-templates-empty">
            <Title headingLevel="h3" size="lg">
              No templates found
            </Title>
            <EmptyStateBody>
              {templates.length === 0
                ? 'No guardrail templates are available on this platform.'
                : 'No templates match the search query.'}
            </EmptyStateBody>
          </EmptyState>
        </Bullseye>
      ) : (
        <Gallery
          hasGutter
          minWidths={{ default: '300px' }}
          className="guardrails-templates-gallery"
          data-testid="guardrails-templates-gallery"
        >
          {filteredTemplates.map((template: GuardrailTemplate) => (
            <GalleryItem key={`${template.namespace}/${template.name}`}>
              <TemplateCard template={template} onSelect={onSelect} />
            </GalleryItem>
          ))}
        </Gallery>
      )}
    </>
  );
};

export default TemplatesTab;
