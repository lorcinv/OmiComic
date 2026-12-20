import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import AppErrorBoundary from '../src/components/AppErrorBoundary';
import { installMock } from './mock';

afterEach(() => {
  cleanup();
  delete document.documentElement.dataset.platform;
  vi.restoreAllMocks();
});

function CrashingChild(): React.ReactElement {
  throw new Error('模拟渲染崩溃');
}

it('AppErrorBoundary renders recovery card and window controls instead of blank screen', () => {
  installMock({ count: 0 });
  document.documentElement.dataset.platform = 'win32';
  const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

  try {
    render(
      <AppErrorBoundary>
        <CrashingChild />
      </AppErrorBoundary>,
    );

    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('界面遇到异常');
    expect(alert.textContent).toContain('模拟渲染崩溃');
    expect(screen.getByRole('button', { name: '重新加载' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '关闭窗口' })).toBeTruthy();
  } finally {
    errorSpy.mockRestore();
  }
});
