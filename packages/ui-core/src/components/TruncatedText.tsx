import React from 'react';
import { Tooltip } from '@patternfly/react-core';

type TruncatedTextProps = {
  maxLines: number;
  content: React.ReactNode;
  tooltipMaxLines?: number;
  tooltipTriggerRef?: React.RefObject<HTMLElement>;
} & Omit<React.HTMLProps<HTMLSpanElement>, 'content'>;

const TruncatedText: React.FC<TruncatedTextProps> = ({
  maxLines,
  content,
  tooltipMaxLines,
  tooltipTriggerRef,
  ...props
}) => {
  const outerElementRef = React.useRef<HTMLElement>(null);
  const textElementRef = React.useRef<HTMLElement>(null);
  const [isTruncated, setIsTruncated] = React.useState<boolean>(false);

  const updateTruncation = React.useCallback(() => {
    if (textElementRef.current && outerElementRef.current) {
      setIsTruncated(textElementRef.current.offsetHeight > outerElementRef.current.offsetHeight);
    }
  }, []);

  React.useEffect(() => {
    const trigger = tooltipTriggerRef?.current;
    if (!trigger) {
      return undefined;
    }

    trigger.addEventListener('focus', updateTruncation);
    trigger.addEventListener('mouseenter', updateTruncation);
    return () => {
      trigger.removeEventListener('focus', updateTruncation);
      trigger.removeEventListener('mouseenter', updateTruncation);
    };
  }, [tooltipTriggerRef, updateTruncation]);

  const truncateBody = (
    <span
      {...props}
      style={{
        display: '-webkit-box',
        WebkitBoxOrient: 'vertical',
        overflowWrap: 'anywhere',
        overflow: 'hidden',
        WebkitLineClamp: maxLines,
        ...(props.style || {}),
      }}
      ref={outerElementRef}
      onMouseEnter={(e) => {
        props.onMouseEnter?.(e);
        updateTruncation();
      }}
      onFocus={(e) => {
        props.onFocus?.(e);
        updateTruncation();
      }}
    >
      <span ref={textElementRef}>{content}</span>
    </span>
  );

  const truncateTooltipBody = (
    <span
      style={{
        display: '-webkit-box',
        WebkitBoxOrient: 'vertical',
        overflowWrap: 'anywhere',
        overflow: 'hidden',
        WebkitLineClamp: tooltipMaxLines,
      }}
    >
      {content}
    </span>
  );

  if (tooltipTriggerRef) {
    return (
      <>
        {truncateBody}
        <Tooltip
          hidden={!isTruncated ? true : undefined}
          content={truncateTooltipBody}
          triggerRef={tooltipTriggerRef}
        />
      </>
    );
  }

  return (
    <Tooltip hidden={!isTruncated ? true : undefined} content={truncateTooltipBody}>
      {truncateBody}
    </Tooltip>
  );
};

export default TruncatedText;
