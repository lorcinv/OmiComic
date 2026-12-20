import { render, screen, within } from '@testing-library/react';
import { expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import MobileActionBar from '../src/components/MobileActionBar';

it('Android MobileActionBar places 设为封面 and 重置封面 in the bottom-right floating bar using bookshelf icons', () => {
  render(
    <MobileActionBar
      actions={[
        { label: '重命名', icon: 'rename', onClick: () => {} },
        { label: '信息页', icon: 'info', onClick: () => {} },
      ]}
      floating={[
        { label: '设为封面', icon: '▧', onClick: () => {} },
        { label: '重置封面', icon: 'reset', onClick: () => {} },
      ]}
    />,
  );
  const floating = screen.getByLabelText('整理资源');
  expect(floating.className).toContain('mobile-floating-actions');
  const setCoverBtn = within(floating).getByRole('button', { name: '设为封面' });
  const resetCoverBtn = within(floating).getByRole('button', { name: '重置封面' });
  expect(setCoverBtn.querySelector('svg')).not.toBeNull();
  expect(resetCoverBtn.querySelector('svg')).not.toBeNull();
  // Bottom bar must NOT contain them in this configuration
  const nav = screen.getByLabelText('资源操作');
  expect(within(nav).queryByRole('button', { name: '设为封面' })).toBeNull();
  expect(within(nav).queryByRole('button', { name: '重置封面' })).toBeNull();
});

it('mobile.css enlarges only Android reader-panorama-icon to 20px', () => {
  const css = readFileSync(resolve(process.cwd(), 'src/styles/mobile.css'), 'utf8');
  expect(css).toMatch(/html\[data-platform="android"\]\s+\.mobile-sheet\s+\.reader-zoom-actions\s+\.reader-panorama-icon\s*\{\s*width:20px;\s*height:20px;\s*\}/);
});

it('LibraryPage wires desktop 资源菜单 folder cover outside !collection guard and Android floating actions', () => {
  const src = readFileSync(resolve(process.cwd(), 'src/pages/LibraryPage.tsx'), 'utf8');
  // Desktop 资源菜单 has cover actions after the {!资源菜单.collection && <>...</>} block closes
  const menuStart = src.indexOf('{资源菜单 && (');
  const menuEnd = src.indexOf('{最近菜单 && (', menuStart);
  const menuBlock = src.slice(menuStart, menuEnd);
  const collectionGuardEnd = menuBlock.indexOf('</>}');
  const setCoverPos = menuBlock.indexOf('{t("设为封面")}');
  const clearCoverPos = menuBlock.indexOf('{t("清除设定封面")}');
  expect(collectionGuardEnd).toBeGreaterThan(-1);
  expect(setCoverPos).toBeGreaterThan(collectionGuardEnd);
  expect(clearCoverPos).toBeGreaterThan(collectionGuardEnd);

  // Android directory action bar pushes 设为封面 and 重置封面 into floating array
  const androidStart = src.indexOf('function 渲染手机操作栏()');
  const androidEnd = src.indexOf('function 渲染手机书架操作栏()', androidStart);
  const androidBlock = src.slice(androidStart, androidEnd);
  expect(androidBlock).toContain('if (target.view === "directory")');
  expect(androidBlock).toContain('label: "设为封面"');
  expect(androidBlock).toContain('label: "重置封面"');
  expect(androidBlock).toContain('floating.push(');
});
