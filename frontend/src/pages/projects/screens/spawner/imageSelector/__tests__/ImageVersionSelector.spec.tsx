import React from 'react';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { mockImageStreamK8sResource } from '#~/__mocks__/mockImageStreamK8sResource';
import { BuildPhase } from '#~/k8sTypes';
import { ImageStreamSpecTagAnnotation } from '#~/types';
import ImageVersionSelector from '#~/pages/projects/screens/spawner/imageSelector/ImageVersionSelector';

const createImage = () => {
  const imageStream = mockImageStreamK8sResource({
    opts: {
      spec: {
        tags: [
          {
            annotations: {
              [ImageStreamSpecTagAnnotation.RECOMMENDED]: 'true',
              'opendatahub.io/notebook-build-commit': 'abc123',
            },
          },
        ],
      },
    },
  });
  const [version] = imageStream.spec.tags || [];
  const versions = [version, { ...version, name: '1.1' }, { ...version, name: '1.0' }];
  imageStream.spec.tags = versions;
  imageStream.status = {
    ...imageStream.status,
    tags: versions.map(({ name }) => ({
      tag: name,
      items: imageStream.status?.tags?.[0].items ?? null,
    })),
  };
  return { imageStream, versions };
};

describe('ImageVersionSelector', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.clearAllTimers();
    jest.useRealTimers();
  });

  it.each(['row', 'description'])(
    'should show included packages when hovering the option %s',
    async (target) => {
      const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
      const { imageStream, versions } = createImage();
      render(
        <ImageVersionSelector
          data={{ imageStream, imageVersions: versions, buildStatuses: [] }}
          setSelectedImageVersion={jest.fn()}
        />,
      );
      await user.click(screen.getByTestId('workbench-image-version-selection'));
      const option = screen.getByTestId('test-imagestream-1.2');
      expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();

      await user.hover(
        target === 'row'
          ? within(option).getByRole('option')
          : within(option).getByTestId('workbench-image-version-software'),
      );
      act(() => jest.advanceTimersByTime(500));

      const tooltip = within(screen.getByRole('tooltip'));
      expect(tooltip.getByText('Packages included')).toBeInTheDocument();
      expect(tooltip.getByText('JupyterLab v3.2')).toBeInTheDocument();
      expect(tooltip.getByText('Notebook v6.4')).toBeInTheDocument();
    },
  );

  it('should retain version details without a tooltip for missing or empty dependencies', async () => {
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    for (const dependencies of [undefined, '[]']) {
      const { imageStream, versions } = createImage();
      versions[0].annotations = {
        ...versions[0].annotations,
        [ImageStreamSpecTagAnnotation.DEPENDENCIES]: dependencies,
      };
      const { unmount } = render(
        <ImageVersionSelector
          data={{ imageStream, imageVersions: versions, buildStatuses: [] }}
          setSelectedImageVersion={jest.fn()}
        />,
      );
      await user.click(screen.getByTestId('workbench-image-version-selection'));
      const option = screen.getByTestId('test-imagestream-1.2');
      expect(option).toHaveTextContent('1.2 (abc123)');
      expect(within(option).getByTestId('notebook-image-availability')).toHaveTextContent('Latest');
      expect(within(option).getByTestId('workbench-image-version-software')).toHaveTextContent(
        'Software: Python v3.8',
      );
      expect(within(option).getByTestId('workbench-image-version-build-date')).toHaveTextContent(
        'Build date:',
      );

      await user.hover(within(option).getByTestId('workbench-image-version-software'));
      act(() => jest.advanceTimersByTime(500));
      expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
      unmount();
    }
  });

  it('should preserve selection and prevent selecting a version with a pending build', async () => {
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    const { imageStream, versions } = createImage();
    const onSelect = jest.fn();
    render(
      <ImageVersionSelector
        data={{
          imageStream,
          imageVersions: versions,
          buildStatuses: [
            {
              name: 'pending-build',
              imageStreamVersion: 'test-imagestream:1.0',
              status: BuildPhase.PENDING,
            },
          ],
        }}
        selectedImageVersion={versions[0]}
        setSelectedImageVersion={onSelect}
      />,
    );
    const toggle = screen.getByTestId('workbench-image-version-selection');
    expect(toggle).toHaveTextContent('1.2');
    await user.click(toggle);
    const disabled = within(screen.getByTestId('test-imagestream-1.0')).getByRole('option');
    expect(disabled).toBeDisabled();
    await user.click(disabled);
    expect(onSelect).not.toHaveBeenCalled();

    await user.click(within(screen.getByTestId('test-imagestream-1.1')).getByRole('option'));
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith(versions[1]);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
  });
});
