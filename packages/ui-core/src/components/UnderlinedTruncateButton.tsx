import * as React from 'react';
import {
  Button,
  ButtonProps,
  Content,
  ContentProps,
  Truncate,
  TruncateProps,
} from '@patternfly/react-core';
import { t_global_spacer_xs as ExtraSmallSpacerSize } from '@patternfly/react-tokens';
import { QueueSubtitleText } from '../kueue/KueueSubtitleText';

type UnderlinedTruncateButtonProps = ButtonProps & {
  content: string;
  boldText?: string;
  color?: string;
  textDecoration?: string;
  contentProps?: ContentProps;
  truncateProps?: Partial<TruncateProps>;
};

const UnderlinedTruncateButton: React.FC<UnderlinedTruncateButtonProps> = ({
  content,
  boldText,
  color = 'grey',
  textDecoration = 'underline dashed',
  contentProps,
  truncateProps,
  ...props
}) => {
  const buttonRef = React.useRef<HTMLButtonElement>(null);
  const truncateStyle = {
    textDecoration,
    color,
    textUnderlineOffset: ExtraSmallSpacerSize.var,
  };

  return (
    <Button variant="link" isInline ref={buttonRef} {...props}>
      <Content {...contentProps}>
        {boldText ? (
          <QueueSubtitleText
            text={content}
            queue={boldText}
            color={color}
            textDecoration={textDecoration}
            tooltipTriggerRef={buttonRef}
          />
        ) : (
          <Truncate content={content} style={truncateStyle} {...truncateProps} />
        )}
      </Content>
    </Button>
  );
};

export default UnderlinedTruncateButton;
