import * as React from 'react';
import { Brand, Content } from '@patternfly/react-core';

import './BrandingPreview.scss';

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
    <div className={`odh-branding-preview${isDark ? ' m-dark' : ''}`} data-testid={`${testId}-bar`}>
      <Brand
        className={isIcon ? 'odh-branding-preview__icon' : 'odh-branding-preview__logo'}
        src={src}
        alt={alt}
        onError={() => setFailedSrc(src)}
        data-testid={testId}
      />
    </div>
  );
};

export default BrandingPreview;
