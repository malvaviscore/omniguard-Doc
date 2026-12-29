import { createRoot } from 'react-dom/client';
import { AuthProvider } from './auth.jsx';
import App, { normalizeLegacyUrl } from './App.jsx';
import '@fontsource/rajdhani/latin-500.css';
import '@fontsource/rajdhani/latin-700.css';
import '@shared/styles.css';
import '@shared/ops.css';
import { initTheme } from '@shared/theme.js';

initTheme();
normalizeLegacyUrl();

createRoot(document.getElementById('root')).render(
  <AuthProvider>
    <App />
  </AuthProvider>
);