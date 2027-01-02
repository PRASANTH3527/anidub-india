import { createRoot } from 'react-dom/client';
import './i18n/config';
import App from './App.tsx';
import { ToastProvider } from './components/Toast.tsx';
import { LanguageProvider } from './context/LanguageContext.tsx';
import { NotificationProvider } from './context/NotificationContext.tsx';
import { ThemeProvider } from './context/ThemeContext.tsx';
import { ClerkProvider } from './lib/clerk.tsx';
import './index.css';

const googleFontsSheet = document.getElementById('google-fonts-stylesheet') as HTMLLinkElement | null;
if (googleFontsSheet && googleFontsSheet.media === 'print') {
  googleFontsSheet.media = 'all';
}

createRoot(document.getElementById('root')!).render(
  <ThemeProvider>
    <LanguageProvider>
      <ClerkProvider
        publishableKey="pk_test_Z2VudGxlLXRvdWNhbi00Njg2LmNsZXJrLmFjY291bnRzLmRldiQ"
        afterSignOutUrl="/"
        telemetry={false}
      >
        <ToastProvider>
          <NotificationProvider>
            <App />
          </NotificationProvider>
        </ToastProvider>
      </ClerkProvider>
    </LanguageProvider>
  </ThemeProvider>
);

if (import.meta.env.PROD && typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  let hasRefreshedForSwUpdate = false;
  const hadController = Boolean(navigator.serviceWorker.controller);

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || hasRefreshedForSwUpdate) return;
    hasRefreshedForSwUpdate = true;
    window.location.reload();
  });

  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('/sw.js', { scope: '/', updateViaCache: 'none' })
      .then((registration) => {
        registration.update().catch(() => {});
      })
      .catch(() => {
        // Non-fatal in restricted/sandboxed preview frames
      });
  });
}

