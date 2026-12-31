import * as React from 'react';
import BrandingPreview from './BrandingPreview';
import { toPreviewBlob } from './fileUtils';
import type { BrandingSlot } from './types';

type BrandingChosenFilePreviewProps = Omit<React.ComponentProps<typeof BrandingPreview>, 'src'> & {
  slot: BrandingSlot;
  file: File;
};

/** The preview of a chosen file. Its temporary address is released when the file changes or goes away. */
const BrandingChosenFilePreview: React.FC<BrandingChosenFilePreviewProps> = ({
  slot,
  file,
  ...props
}) => {
  const [shown, setShown] = React.useState<{ file: File; src: string }>();

  React.useEffect(() => {
    const src = URL.createObjectURL(toPreviewBlob(slot, file));
    setShown({ file, src });
    return () => URL.revokeObjectURL(src);
  }, [slot, file]);

  // Until the effect has run, `shown` is still the file before this one.
  return shown?.file === file ? <BrandingPreview {...props} src={shown.src} /> : null;
};

export default BrandingChosenFilePreview;
