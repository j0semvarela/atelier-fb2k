import React, { Suspense, lazy } from 'react';
import ReactDOM from 'react-dom/client';
import '@fontsource-variable/newsreader';
import '@fontsource-variable/newsreader/wght-italic.css';
import '@fontsource/plus-jakarta-sans/400.css';
import '@fontsource/plus-jakarta-sans/500.css';
import '@fontsource/source-sans-3/300.css';
import '@fontsource/source-sans-3/400.css';
import App from './App';
import './styles/app.css';

const MiniPlayerView = lazy(() =>
  import('@/components/MiniPlayerView').then((m) => ({ default: m.MiniPlayerView })),
);

const isMiniRoute =
  typeof window !== 'undefined' &&
  new URLSearchParams(window.location.search).get('route') === 'mini';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    {isMiniRoute ? (
      <Suspense fallback={null}>
        <MiniPlayerView />
      </Suspense>
    ) : (
      <App />
    )}
  </React.StrictMode>,
);
