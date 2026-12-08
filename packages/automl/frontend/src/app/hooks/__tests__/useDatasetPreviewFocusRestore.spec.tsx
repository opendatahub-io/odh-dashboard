import { renderHook } from '@testing-library/react';
import useDatasetPreviewFocusRestore from '~/app/hooks/useDatasetPreviewFocusRestore';

describe('useDatasetPreviewFocusRestore', () => {
  it.each(['closed', 'scope changed', 'trigger removed'])(
    'should restore focus only to the current connected trigger when %s',
    (change) => {
      const trigger = document.createElement('button');
      document.body.appendChild(trigger);
      const focus = jest.spyOn(trigger, 'focus');
      const preview = { trigger, scope: 'connection-a' };
      const initialProps: { active: typeof preview | undefined; scope: string } = {
        active: preview,
        scope: 'connection-a',
      };
      const { rerender, unmount } = renderHook(
        ({ active, scope }) => useDatasetPreviewFocusRestore(active, scope),
        { initialProps },
      );
      expect(focus).not.toHaveBeenCalled();
      if (change === 'trigger removed') {
        trigger.remove();
      }
      rerender({
        active: undefined,
        scope: change === 'scope changed' ? 'connection-b' : 'connection-a',
      });
      expect(focus).toHaveBeenCalledTimes(change === 'closed' ? 1 : 0);
      rerender({ active: undefined, scope: 'connection-a' });
      expect(focus).toHaveBeenCalledTimes(change === 'closed' ? 1 : 0);
      unmount();
      trigger.remove();
    },
  );
});
