import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import MobileResourceCard from '../src/components/MobileResourceCard';

it('keeps MobileResourceCard clickable when thumbnail arrives between pointerdown and click', () => {
  const onOpen = vi.fn();
  const baseProps = {
    id: '/local/root/folder-a',
    title: 'Folder A',
    type: 'folder' as const,
    layout: 'grid' as const,
    onOpen,
    onHold: () => {},
    selecting: false,
    selected: false,
    onSelect: () => {},
  };
  const { rerender } = render(<MobileResourceCard {...baseProps} thumbnail={null} />);
  const card = screen.getByRole('button', { name: 'Folder A' });
  card.hasPointerCapture = () => false;
  fireEvent.pointerDown(card, { button: 0, pointerId: 1, clientX: 40, clientY: 40 });
  rerender(<MobileResourceCard {...baseProps} thumbnail="https://omi.local/media/cover-1" />);
  fireEvent.pointerUp(card, { button: 0, pointerId: 1, clientX: 40, clientY: 40 });
  fireEvent.click(card);
  expect(onOpen).toHaveBeenCalledTimes(1);
});

it('prevents mid-tap detachment and transition background flash in CSS', () => {
  const mobileCss = readFileSync(resolve(process.cwd(), 'src/styles/mobile.css'), 'utf8');
  expect(mobileCss).toMatch(/\.is-mobile-library\s+\.mobile-resource-card\s+\.resource-preview\s+img\s*\{[^}]*pointer-events\s*:\s*none/);
  expect(mobileCss).toMatch(/\.is-mobile-library\s+\.mobile-resource-card\s+\.resource-preview\s+\.resource-placeholder-icon\s*\{[^}]*pointer-events\s*:\s*none/);

  const transitionCss = readFileSync(resolve(process.cwd(), 'src/styles/pageTransitions.css'), 'utf8');
  expect(transitionCss).toMatch(/html\[data-mobile-navigation="folder"\]::view-transition-old\(root\)\s*\{\s*animation:\s*none;\s*opacity:\s*1;\s*\}/);
  expect(transitionCss).toMatch(/html\[data-mobile-navigation="detail"\]::view-transition-old\(root\)\s*\{\s*animation:\s*none;\s*opacity:\s*1;\s*\}/);
});

it('keeps desktop directory mounted during folder switches and avoids Android cover-queue thrash', () => {
  const src = readFileSync(resolve(process.cwd(), 'src/pages/LibraryPage.tsx'), 'utf8');
  expect(src).toContain(') : 正在读取 && !当前目录 ? (');
  expect(src).not.toContain(') : 正在读取 && (!手机布局 || !当前目录) ? (');
  expect(src).toContain('(!正在读取 || Boolean(当前目录))');

  const mixedStart = src.indexOf('async function 打开混合目录(');
  const mixedEnd = src.indexOf('async function 打开资源(', mixedStart);
  const mixedBlock = src.slice(mixedStart, mixedEnd);
  expect(mixedBlock).toContain('window.omicomic.listDirectory(path)');
  expect(mixedBlock).toContain('hasSubfolder || hasBook || !hasImage');
  expect(mixedBlock).toContain('提交目录结果(');

  const manifestStart = src.indexOf('function 读取漫画清单(');
  const manifestEnd = src.indexOf('async function 打开混合目录(', manifestStart);
  const manifestBlock = src.slice(manifestStart, manifestEnd);
  expect(manifestBlock).toContain("if (isAndroid() && input.type !== 'folder') { beginReaderOpening(input.path); 设置正在打开资源路径(input.path); }");
  expect(manifestBlock).toContain("if (isAndroid() && result.ok && input.type === 'folder' && 打开清单任务.current?.promise === promise) { beginReaderOpening(input.path); 设置正在打开资源路径(input.path); }");

  const openStart = src.indexOf('async function 打开目录(');
  const openEnd = src.indexOf('async function 添加目录(', openStart);
  const openBlock = src.slice(openStart, openEnd);
  expect(openBlock).toContain('if (!当前目录) 设置显示读取指示(true);');
  expect(openBlock).toContain('180');
  const css = readFileSync(resolve(process.cwd(), 'src/styles/global.css'), 'utf8');
  expect(css).toContain('animation: thumbnail-shimmer 1.3s ease-in-out 180ms infinite;');
});
