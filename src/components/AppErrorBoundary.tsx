import React from "react";
import WindowControls from "../WindowControls";

interface AppErrorBoundaryState {
  error: Error | null;
}

class AppErrorBoundary extends React.Component<{ children: React.ReactNode }, AppErrorBoundaryState> {
  state: AppErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): AppErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error("OmiComic render error:", error, info.componentStack);
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div className="app-error-boundary" role="alert">
        <div className="app-error-boundary-titlebar" />
        <div className="app-error-boundary-card">
          <h2>界面遇到异常</h2>
          <p>当前页面未能正常渲染，你的漫画库和阅读记录不受影响。</p>
          <p className="app-error-boundary-detail">{error.message || "未知渲染错误"}</p>
          <div className="app-error-boundary-actions">
            <button
              type="button"
              className="primary-action"
              onClick={() => window.location.reload()}
            >
              重新加载
            </button>
            <button
              type="button"
              className="secondary-action"
              onClick={() => this.setState({ error: null })}
            >
              尝试恢复
            </button>
          </div>
        </div>
        <WindowControls />
      </div>
    );
  }
}

export default AppErrorBoundary;
