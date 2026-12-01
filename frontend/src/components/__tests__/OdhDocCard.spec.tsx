import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { QuickStartContext } from '@patternfly/quickstarts';
import { mockDocs } from '#~/__mocks__/mockDocs';
import { OdhDocumentType } from '#~/types';
import { fireMiscTrackingEvent } from '#~/concepts/analyticsTracking/segmentIOUtils';
import OdhDocCard from '#~/components/OdhDocCard';

jest.mock('#~/concepts/analyticsTracking/segmentIOUtils', () => ({
  fireMiscTrackingEvent: jest.fn(),
}));

const mockFireMiscTrackingEvent = jest.mocked(fireMiscTrackingEvent);

describe('OdhDocCard', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it.each([
    [OdhDocumentType.Documentation, 'View documentation'],
    [OdhDocumentType.Tutorial, 'Access tutorial'],
    [OdhDocumentType.HowTo, 'Read how-to article'],
  ])('should give %s links resource-specific accessible names', (type, label) => {
    const docs = mockDocs();
    const resources = [docs[0], docs[2]].map((doc) => ({
      ...doc,
      spec: { ...doc.spec, type },
    }));

    render(
      <>
        {resources.map((odhDoc) => (
          <OdhDocCard key={odhDoc.metadata.name} odhDoc={odhDoc} showFavorite={false} />
        ))}
      </>,
    );

    resources.forEach((odhDoc) => {
      const link = screen.getByRole('link', {
        name: `${label} for ${odhDoc.spec.displayName}`,
      });
      expect(link).toHaveTextContent(new RegExp(`^${label}$`));
      expect(link).toHaveAttribute('href', odhDoc.spec.url);
      expect(link).toHaveAttribute('target', '_blank');
      expect(link).toHaveAttribute('rel', 'noopener noreferrer');

      fireEvent.click(link);
      expect(mockFireMiscTrackingEvent).toHaveBeenCalledWith('Resource Accessed', {
        name: odhDoc.metadata.name,
        type,
      });
    });
    expect(mockFireMiscTrackingEvent).toHaveBeenCalledTimes(2);
  });

  it('should preserve the Quick Start button label and launch behavior', () => {
    const doc = mockDocs()[0];
    const odhDoc = { ...doc, spec: { ...doc.spec, type: OdhDocumentType.QuickStart } };
    const setActiveQuickStart = jest.fn();

    render(
      <QuickStartContext.Provider
        value={{ allQuickStartStates: {}, setActiveQuickStart, restartQuickStart: jest.fn() }}
      >
        <OdhDocCard odhDoc={odhDoc} showFavorite={false} />
      </QuickStartContext.Provider>,
    );

    const button = screen.getByTestId('quick-start-button');
    expect(button).toHaveAccessibleName('Open');
    expect(button).toHaveTextContent('Open');
    expect(button).not.toHaveAttribute('href');

    fireEvent.click(button);
    expect(setActiveQuickStart).toHaveBeenCalledWith(odhDoc.metadata.name);
    expect(mockFireMiscTrackingEvent).toHaveBeenCalledWith('Resource Open', {
      name: odhDoc.metadata.name,
      type: OdhDocumentType.QuickStart,
    });
  });
});
