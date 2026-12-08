import React from 'react';
import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';
import { QuickStartContext } from '@patternfly/quickstarts';
import { OdhDocument, OdhDocumentType } from '#~/types';
import OdhDocCard from '#~/components/OdhDocCard';

const createDoc = (): OdhDocument =>
  ({
    metadata: { name: 'test-doc' },
    spec: {
      type: OdhDocumentType.Documentation,
      displayName: 'Test Doc',
      description: 'desc',
      durationMinutes: 15,
      url: 'https://example.com',
    },
  } as unknown as OdhDocument);

const renderCard = (props: Partial<React.ComponentProps<typeof OdhDocCard>> = {}) => {
  const contextValue = {
    allQuickStarts: [],
    activeQuickStartID: '',
    allQuickStartStates: {},
    setActiveQuickStart: jest.fn(),
    restartQuickStart: jest.fn(),
    setQuickStartTaskNumber: jest.fn(),
    setQuickStartTaskStatus: jest.fn(),
    setAllQuickStartStates: jest.fn(),
    getQuickStartForId: jest.fn(),
  };

  return render(
    <QuickStartContext.Provider value={contextValue as never}>
      <OdhDocCard odhDoc={createDoc()} showFavorite={false} {...props} />
    </QuickStartContext.Provider>,
  );
};

describe('OdhDocCard', () => {
  it('should opt into the PatternFly glass surface when isGlass is passed', () => {
    renderCard({ isGlass: true });

    expect(screen.getByTestId('card test-doc')).toHaveClass('pf-m-glass');
  });

  it('should not opt into the glass surface by default', () => {
    renderCard();

    expect(screen.getByTestId('card test-doc')).not.toHaveClass('pf-m-glass');
  });
});
