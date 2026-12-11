import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { registerSW } from 'virtual:pwa-register';
import { AppErrorBoundary } from './components/AppErrorBoundary';
import { ThemeProvider } from './contexts/ThemeContext';
import { FirebaseAuthProvider } from './contexts/FirebaseAuthContext';
import { NotificationProvider } from './contexts/NotificationContext';
import { NotificationToastViewport } from './components/NotificationCenter';
import { installGlobalErrorCapture } from './utils/connectionHistory';

installGlobalErrorCapture();

// Register service worker only in production; in dev, clean up any lingering dev SW registrations
if (import.meta.env.PROD) {
  registerSW({
    immediate: false,
  });
} else if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
  void navigator.serviceWorker
    .getRegistrations()
    .then((regs) => Promise.all(regs.map((r) => r.unregister())))
    .catch(() => {});
}

createRoot(document.getElementById('root')!).render(
  <AppErrorBoundary title="PowerStage Pro Recovered From an Unexpected Error">
    <ThemeProvider>
      <FirebaseAuthProvider>
        <NotificationProvider>
          <NotificationToastViewport />
          <App />
        </NotificationProvider>
      </FirebaseAuthProvider>
    </ThemeProvider>
  </AppErrorBoundary>
);
