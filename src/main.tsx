import React from 'react';
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import {callNativeFireAndForget} from './utils/nativeBridge';

interface ErrorBoundaryState {
  error: Error | null;
}

class AppErrorBoundary extends React.Component<{children: React.ReactNode}, ErrorBoundaryState> {
  state: ErrorBoundaryState = {error: null};

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {error};
  }

  componentDidCatch(error: Error) {
    console.error('[Stage On] Uncaught UI error:', error);
  }

  render() {
    if (this.state.error) {
      return (
        <div className="min-h-screen w-full bg-[#050a14] text-slate-100 p-8 font-sans flex flex-col items-start justify-center gap-4">
          <h1 className="text-xl font-bold text-rose-400">Erro ao iniciar o Stage On</h1>
          <p className="text-sm text-slate-300 font-mono whitespace-pre-wrap break-all">
            {this.state.error.message || String(this.state.error)}
          </p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-sm font-semibold cursor-pointer"
          >
            Recarregar
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

createRoot(document.getElementById('root')!).render(
  <AppErrorBoundary>
    <App />
  </AppErrorBoundary>
);

if (typeof window !== 'undefined') {
  window.requestAnimationFrame(() => {
    callNativeFireAndForget('stageon_uiReady');
  });
}
