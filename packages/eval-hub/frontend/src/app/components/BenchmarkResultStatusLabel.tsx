import * as React from 'react';
import { Label } from '@patternfly/react-core';
import { CheckCircleIcon, TimesCircleIcon } from '@patternfly/react-icons';

type BenchmarkResultStatusLabelProps = {
  passed: boolean;
  testId: string;
  isOutlined?: boolean;
};

const BenchmarkResultStatusLabel: React.FC<BenchmarkResultStatusLabelProps> = ({
  passed,
  testId,
  isOutlined = false,
}) => {
  const iconColor = passed
    ? 'var(--pf-t--global--color--status--success--default)'
    : 'var(--pf-t--global--color--status--danger--default)';
  const Icon = passed ? CheckCircleIcon : TimesCircleIcon;

  return (
    <Label
      variant={isOutlined ? 'outline' : undefined}
      color={passed ? 'green' : 'red'}
      icon={<Icon color={isOutlined ? iconColor : undefined} />}
      data-testid={testId}
    >
      {passed ? 'Pass' : 'Fail'}
    </Label>
  );
};

export default BenchmarkResultStatusLabel;
