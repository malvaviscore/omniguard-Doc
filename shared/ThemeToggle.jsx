import { useEffect, useState } from 'react';
import { getTheme, setTheme, subscribeTheme } from './theme.js';
import { IconSun, IconMoon } from './icons.jsx';

export default function ThemeToggle({ className = '' }) {
  const [theme, setT] = useState(getTheme);
  useEffect(() => subscribeTheme(setT), []);
  const light = theme === 'light';
  const label = light ? 'Tema oscuro' : 'Tema claro';
  return (
    <button
      type="button"
      className={`btn flat theme-toggle ${className}`.trim()}
      aria-label={label}
      title={label}
      onClick={() => setTheme(light ? 'dark' : 'light')}
    >
      {light ? <IconMoon /> : <IconSun />}
    </button>
  );
}
