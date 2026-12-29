import { createRoot } from 'react-dom/client';
import '@fontsource/rajdhani/latin-500.css';
import '@fontsource/rajdhani/latin-700.css';
import '@shared/styles.css';
import '@shared/ops.css';
import './desktop.css';
import { initTheme } from '@shared/theme.js';
import { AuthProvider } from './auth.jsx';
import App from './App.jsx';

initTheme();

createRoot(document.getElementById('root')).render(
  <AuthProvider>
    <App />
  </AuthProvider>
);
