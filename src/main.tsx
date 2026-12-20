import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App.tsx";
import { StringsProvider } from "./lib/stringsContext.tsx";
import "./index.css";
import { installBugReportContextCapture } from "./lib/bugReportContext.ts";

installBugReportContextCapture();

class MobileErrorBoundary extends React.Component<{ children: React.ReactNode }, { error: Error | null }> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { error: null };
  }
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  override render() {
    if (this.state.error) {
      return (
        <div dir="rtl" className="min-h-screen flex items-center justify-center bg-slate-50 text-slate-900 p-5">
          <div className="max-w-md w-full rounded-2xl border border-red-200 bg-white p-5 shadow space-y-3">
            <h1 className="text-base font-bold text-red-700">אירעה שגיאה בהצגת המסך</h1>
            <pre dir="ltr" className="text-xs bg-slate-100 rounded-lg p-2.5 overflow-auto max-h-36 text-red-800 whitespace-pre-wrap">
              {this.state.error.message || String(this.state.error)}
            </pre>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="w-full py-2 rounded-lg text-sm font-semibold bg-orange-600 text-white"
            >
              טען מחדש
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <MobileErrorBoundary>
      <StringsProvider>
        <App />
      </StringsProvider>
    </MobileErrorBoundary>
  </React.StrictMode>
);
