import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { initLocale } from './i18n';
import './ui/styles/tokens.css';
import './ui/styles/global.css';

// Set <html lang dir> from the detected/persisted locale BEFORE first render
// so RTL typography is correct from the initial paint.
initLocale();

ReactDOM.createRoot(document.getElementById('app')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
