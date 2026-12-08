import React from 'react';
import { LocalizationSync } from './localization/LocalizationSync';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { Notifications } from '@mantine/notifications';
import { QueryClientProvider } from '@tanstack/react-query';
import '@mantine/core/styles.css';
import '@mantine/notifications/styles.css';
import './styles.css';
import './admin.css';
import './mobile.css';
import App from './App';
import { BackendConnectionProvider } from './lib/BackendConnectionProvider';
import { AppearanceProvider } from './components/AppearanceProvider';
import { queryClient } from './lib/query';
import { installApi } from './lib/ipc';
import { desktopPreviewMockApi } from './lib/mockApi';
import { AuthProvider } from './auth/AuthContext';
import { ConfirmationProvider } from './components/ConfirmationProvider';
import { AppEnvironmentProvider } from './lib/environment';
import { AppStatusProvider } from './lib/appStatus';

if (!('__TAURI_INTERNALS__' in window)) installApi(desktopPreviewMockApi);

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode><AppearanceProvider><Notifications position="top-right" /><QueryClientProvider client={queryClient}><ConfirmationProvider><BrowserRouter><AuthProvider><LocalizationSync /><BackendConnectionProvider><AppStatusProvider><AppEnvironmentProvider><App /></AppEnvironmentProvider></AppStatusProvider></BackendConnectionProvider></AuthProvider></BrowserRouter></ConfirmationProvider></QueryClientProvider></AppearanceProvider></React.StrictMode>,
);
