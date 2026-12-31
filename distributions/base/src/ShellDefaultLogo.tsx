import React from 'react';
import { Brand } from '@patternfly/react-core';
import { useThemeContext } from './ThemeContext';
import logoLight from './images/red-hat-ai-light.svg';
import logoDark from './images/red-hat-ai-dark.svg';

type ShellDefaultLogoProps = {
  alt?: string;
};

/** The shell's own masthead logo. A brand extension that has no logo to show can render it. */
const ShellDefaultLogo: React.FC<ShellDefaultLogoProps> = ({
  alt = 'Red Hat AI (placeholder)',
}) => {
  const { theme } = useThemeContext();
  const logo = theme === 'dark' ? logoDark : logoLight;

  return <Brand src={`data:image/svg+xml,${encodeURIComponent(logo)}`} alt={alt} />;
};

export default ShellDefaultLogo;
