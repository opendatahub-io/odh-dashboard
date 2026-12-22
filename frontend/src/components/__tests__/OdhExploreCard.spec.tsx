import React from 'react';
import '@testing-library/jest-dom';
import { fireEvent, render, screen } from '@testing-library/react';
import { OdhApplicationCategory } from '@odh-dashboard/k8s-core';
import { mockDashboardConfig } from '@odh-dashboard/k8s-core/__mocks__/mockDashboardConfig';
import { mockOdhApplication } from '@odh-dashboard/k8s-core/__mocks__/mockOdhApplication';
import { useAppContext } from '#~/app/AppContext';
import OdhExploreCard from '#~/components/OdhExploreCard';

jest.mock('#~/app/AppContext', () => ({
  useAppContext: jest.fn(),
}));

describe('OdhExploreCard', () => {
  it.each(Object.values(OdhApplicationCategory))(
    'should hide the %s badge and keep the card selectable when ISV badges are disabled',
    (category) => {
      const useAppContextMock = jest.mocked(useAppContext);
      useAppContextMock.mockReturnValue({
        dashboardConfig: mockDashboardConfig({ disableISVBadges: false }),
      } as ReturnType<typeof useAppContext>);
      const onSelect = jest.fn();
      const card = (
        <OdhExploreCard
          odhApp={mockOdhApplication({ category, beta: true })}
          isSelected={false}
          onSelect={onSelect}
          enableOpen={false}
          onEnableClose={jest.fn()}
        />
      );
      const { rerender } = render(card);
      expect(screen.getByText(category)).toBeVisible();

      useAppContextMock.mockReturnValue({
        dashboardConfig: mockDashboardConfig({ disableISVBadges: true }),
      } as ReturnType<typeof useAppContext>);
      rerender(React.cloneElement(card));
      expect(screen.queryByText(category)).not.toBeInTheDocument();
      expect(screen.getByText('Beta')).toBeVisible();

      fireEvent.click(screen.getByRole('radio'));
      expect(onSelect).toHaveBeenCalledTimes(1);
    },
  );
});
