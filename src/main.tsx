import { Component, StrictMode, type ErrorInfo, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';

class ErrorBoundary extends Component<{ children: ReactNode }, { hasError: boolean }> {
  state = { hasError: false };

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Page render failed:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <main className="entry-shell">
          <section className="entry-card" aria-labelledby="error-title">
            <p className="eyebrow">Something went wrong</p>
            <h1 id="error-title">We couldn't load this page.</h1>
            <p className="entry-body">Please refresh the page or try again in a moment.</p>
            <button className="primary-button entry-button" onClick={() => window.location.reload()}>
              Reload page
            </button>
          </section>
        </main>
      );
    }
    return this.props.children;
  }
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>
);
