import React from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';

if (import.meta.env.MODE === 'desktop') {
  await (await import('./platform/tauri-bridge')).installTauriBridge();
}

const { App } = await import('./App');

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
