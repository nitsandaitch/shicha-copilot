import React from 'react';
import { createRoot } from 'react-dom/client';
import { OverlayApp } from './components/OverlayApp.js';
import './styles/overlay.css';

const container = document.getElementById('root');
if (container) {
  createRoot(container).render(
    <React.StrictMode>
      <OverlayApp />
    </React.StrictMode>
  );
}
