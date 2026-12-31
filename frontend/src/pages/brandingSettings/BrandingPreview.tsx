import * as React from 'react';
import { Brand, Content } from '@patternfly/react-core';

import './BrandingPreview.scss';

// The size of an icon in a browser tab, and the height of a logo in the masthead. The height is fixed,
// because an SVG file often has no size of its own, and the text below the bar would then move over it.
const ICON_SIZE = { default: '16px' };
const LOGO_HEIGHT = { default: '36px' };

type BrandingPreviewProps = {
  src: string;
  alt: string;
  isDark: boolean;
  isIcon: boolean;
  'data-testid': string;
};

/** An image only: in an <img> an SVG file runs no script and loads nothing from other hosts. */
const BrandingPreview: React.FC<BrandingPreviewProps> = ({
  src,
  alt,
  isDark,
  isIcon,
  'data-testid': testId,
}) => {
  const [failedSrc, setFailedSrc] = React.useState<string>();

  return failedSrc === src ? (
    <Content component="small" data-testid={`${testId}-unavailable`}>
      The preview could not be loaded.
    </Content>
  ) : (
    <div
      className={`odh-branding-preview pf-v6-u-p-md${isDark ? ' m-dark' : ''}`}
      data-testid={`${testId}-bar`}
    >
      <Brand
        className={`pf-v6-u-display-block ${
          isIcon ? 'odh-branding-preview__icon' : 'odh-branding-preview__logo'
        }`}
        widths={isIcon ? ICON_SIZE : undefined}
        heights={isIcon ? ICON_SIZE : LOGO_HEIGHT}
        src={src}
        alt={alt}
        onError={() => setFailedSrc(src)}
        data-testid={testId}
      />
    </div>
  );
};

export default BrandingPreview;
