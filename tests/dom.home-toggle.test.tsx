import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { StrictMode } from 'react';
import App from '../src/App';
import MobileSettings from '../src/components/MobileSettings';
import { androidCall } from '../src/android/bridge';
import { setUiLanguage } from '../src/i18n';
import { clearResourceThumbnailCache } from '../src/reader/thumbnailClient';
import { installMock } from './mock';

vi.mock('../src/android/bridge', () => ({ androidCall: vi.fn(async () => true), androidNotify: vi.fn(), hasAndroidRenderer: () => false }));
vi.mock('../src/pages/ReaderPage', async () => {
  const React = await import('react');
  return { default: (props: any) => { React.useEffect(() => { props.onReady?.(); }, []); return <section data-testid="startup-reader">{props.resource?.title}</section>; } };
});

async function seed(home?: boolean) {
  installMock({ count: 3 }); clearResourceThumbnailCache(); setUiLanguage('zh-CN');
  const result = await window.omicomic.getAppData(); if (!result.ok) throw new Error('Fixture failed');
  if (home !== undefined) result.data.settings.showHomePage = home;
  const data = vi.spyOn(window.omicomic, 'getAppData');
  const covers = vi.spyOn(window.omicomic, 'getThumbnail');
  const directory = vi.spyOn(window.omicomic, 'listDirectory');
  window.omicomic.minimizeWindow = vi.fn(async () => ({ ok: true, data: null }));
  return { initial: result, data, covers, directory };
}

afterEach(() => { delete document.documentElement.dataset.platform; setUiLanguage('zh-CN'); });

describe('optional home screen startup', () => {
  it.each(['directory','bookshelf','favorites','bookmarks','recent','temporary'] as const)('starts directly in %s while keeping home available', async startupPage => {
    const fixture = await seed(true);
    fixture.initial.data.settings.startupPage = startupPage;
    render(<StrictMode><App /></StrictMode>);
    const label = { directory:'资源库',bookshelf:'书架',favorites:'收藏',bookmarks:'书签',recent:'最近阅读',temporary:'临时存放' }[startupPage];
    await waitFor(() => expect(document.querySelector('.sidebar-primary-nav .is-active span')?.textContent).toBe(label), { timeout: 3000 });
    expect(document.querySelector('.omi-home')).toBeNull();
    expect(fixture.data).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button',{name:'OmiComic',exact:true}));
    await waitFor(() => expect(document.querySelector('.omi-home')).not.toBeNull());
  });

  it('keeps old settings on home and shares one startup settings read through StrictMode', async () => {
    const fixture = await seed(); render(<StrictMode><App /></StrictMode>);
    await waitFor(() => expect(document.querySelectorAll('.omi-home__book')).toHaveLength(3));
    expect(fixture.data).toHaveBeenCalledTimes(1); expect(fixture.directory).not.toHaveBeenCalled();
    expect(fixture.covers.mock.calls.map(([input]) => input.path).sort()).toEqual(['/comics/First','/comics/Second','/comics/Third']);
  });

  it('starts in the library without home cover work or a second settings read', async () => {
    const fixture = await seed(false); render(<StrictMode><App /></StrictMode>);
    await waitFor(() => expect(document.querySelector('.page-panel.is-visible .resource-card')).not.toBeNull());
    expect(document.querySelector('.omi-home')).toBeNull();
    expect(fixture.data).toHaveBeenCalledTimes(1); expect(fixture.directory).toHaveBeenCalledTimes(1);
    expect(fixture.covers.mock.calls.some(([input]) => /\/(First|Second|Third|Fourth)$/.test(input.path))).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'OmiComic', exact: true }));
    expect(document.querySelector('.omi-home')).toBeNull();
  });

  it('does not restart home covers while the mobile library is being prepared', async () => {
    document.documentElement.dataset.platform = 'android';
    const fixture = await seed(), listing = await fixture.directory('/comics');
    fixture.directory.mockClear(); let release!: (value: typeof listing) => void;
    fixture.directory.mockImplementation(() => new Promise(resolve => { release = resolve; }));
    render(<App />);
    await waitFor(() => expect(document.querySelectorAll('.omi-home__book')).toHaveLength(4));
    expect(fixture.data).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getAllByRole('button', { name: '打开资源库', exact: true })[0]);
    await waitFor(() => expect(fixture.directory).toHaveBeenCalledTimes(1));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 40)); });
    expect(document.querySelector('.omi-home')).not.toBeNull();
    expect(fixture.data).toHaveBeenCalledTimes(2);
    expect(fixture.covers.mock.calls.filter(([input]) => /\/(First|Second|Third|Fourth)$/.test(input.path))).toHaveLength(4);
    await act(async () => { release(listing); });
    await waitFor(() => expect(document.querySelector('.page-panel.is-visible .resource-card')).not.toBeNull());
  });

  it('waits for the initial directory before releasing the Android launch cover', async () => {
    document.documentElement.dataset.platform = 'android';
    const fixture = await seed(false), listing = await fixture.directory('/comics');
    fixture.directory.mockClear(); let release!: (value: typeof listing) => void;
    fixture.directory.mockImplementation(() => new Promise(resolve => { release = resolve; }));
    vi.mocked(androidCall).mockClear(); render(<App />);
    await waitFor(() => expect(fixture.directory).toHaveBeenCalledTimes(1));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 65)); });
    expect(vi.mocked(androidCall).mock.calls.some(([method]) => method === 'finishLaunch')).toBe(false);
    await act(async () => { release(listing); });
    await waitFor(() => expect(vi.mocked(androidCall).mock.calls.filter(([method]) => method === 'finishLaunch')).toHaveLength(1));
    expect(vi.mocked(androidCall).mock.calls.some(([method]) => method === 'beginScene')).toBe(false);
    expect(fixture.data).toHaveBeenCalledTimes(1); expect(document.querySelector('.omi-home')).toBeNull();
  });

  it('handles an empty library and sends root Android Back to the background', async () => {
    document.documentElement.dataset.platform = 'android';
    const fixture = await seed(false); fixture.initial.data.library.roots = [];
    render(<App />);
    await waitFor(() => expect(screen.getByRole('button', { name: 'OmiComic', exact: true }).hasAttribute('disabled')).toBe(false));
    act(() => { window.dispatchEvent(new Event('omi-back')); });
    expect(window.omicomic.minimizeWindow).toHaveBeenCalledTimes(1);
    expect(document.querySelector('.omi-home')).toBeNull(); expect(fixture.directory).not.toHaveBeenCalled();
    expect(fixture.data).toHaveBeenCalledTimes(1);
  });

  it('does not let a delayed startup preference replace an external reader', async () => {
    const fixture = await seed(false); let release!: (value: typeof fixture.initial) => void;
    fixture.data.mockImplementation(() => new Promise(resolve => { release = resolve; }));
    const resource = { key:'archive:/outside/External.cbz', resourceKey:'archive:/outside/External.cbz', sourcePath:'/outside/External.cbz', sourceType:'archive' as const, title:'External', pages:[], total:1 };
    vi.spyOn(window.omicomic,'takeExternalOpen').mockResolvedValueOnce({ ok:true,data:{resource,initialPageIndex:0} }).mockResolvedValue({ok:true,data:null});
    render(<App />);
    await screen.findByTestId('startup-reader');
    await act(async () => { release(fixture.initial); });
    await waitFor(() => expect(document.querySelector('.app-content')?.getAttribute('aria-busy')).toBeNull());
    expect(screen.getByTestId('startup-reader').textContent).toBe('External');
    expect(document.querySelector('.omi-home')).toBeNull(); expect(fixture.directory).not.toHaveBeenCalled();
    expect(fixture.data).toHaveBeenCalledTimes(1);
  });

  it('opens a slow desktop archive directly without mounting the home or library', async () => {
    document.documentElement.dataset.platform = 'win32';
    const fixture = await seed(true);
    const resource = { key:'archive:/outside/Nested.zip', resourceKey:'archive:/outside/Nested.zip', sourcePath:'/outside/Nested.zip', sourceType:'archive' as const, title:'Nested', pages:[], total:1 };
    let resolveOpen!: () => void;
    vi.spyOn(window.omicomic,'takeExternalOpen').mockImplementationOnce(() => new Promise(resolve => {
      resolveOpen = () => resolve({ok:true,data:{resource,initialPageIndex:0}});
    })).mockResolvedValue({ok:true,data:null});
    render(<StrictMode><App externalOpenRequestId={1} /></StrictMode>);
    await act(async () => { await Promise.resolve(); });
    expect(screen.getByRole('status').textContent).toContain('正在打开');
    expect(document.querySelector('.omi-home')).toBeNull();
    expect(fixture.covers).not.toHaveBeenCalled();
    expect(fixture.directory).not.toHaveBeenCalled();
    await act(async () => resolveOpen());
    await waitFor(() => expect(document.querySelector('.is-visible [data-testid="startup-reader"]')?.textContent).toBe('Nested'));
    expect(document.querySelector('.omi-home')).toBeNull();
    expect(fixture.directory).not.toHaveBeenCalled();
  });

  it('replaces the existing desktop home before revealing an external open', async () => {
    document.documentElement.dataset.platform = 'win32';
    await seed(true);
    let openFromExplorer!: (id: number) => void;
    vi.spyOn(window.omicomic, 'onExternalOpen').mockImplementation(callback => {
      openFromExplorer = callback;
      return () => {};
    });
    const visibleAtHandoff: Array<{ id: number; home: boolean }> = [];
    window.omicomic.showExternalOpen = id => visibleAtHandoff.push({ id, home: !!document.querySelector('.omi-home') });
    const resource = { key:'archive:/outside/Nested.zip', resourceKey:'archive:/outside/Nested.zip', sourcePath:'/outside/Nested.zip', sourceType:'archive' as const, title:'Nested', pages:[], total:1 };
    let finish!: () => void;
    const take = vi.spyOn(window.omicomic, 'takeExternalOpen').mockResolvedValue({ok:true,data:null});
    render(<App />);
    await waitFor(() => expect(document.querySelector('.omi-home')).not.toBeNull());
    take.mockImplementationOnce(() => new Promise(resolve => {
      finish = () => resolve({ok:true,data:{resource,initialPageIndex:0}});
    }));
    await act(async () => openFromExplorer(7));
    expect(screen.getByRole('status').textContent).toContain('正在打开');
    await waitFor(() => expect(visibleAtHandoff).toEqual([{ id: 7, home: false }]));
    await act(async () => finish());
    await waitFor(() => expect(document.querySelector('.is-visible [data-testid="startup-reader"]')?.textContent).toBe('Nested'));
  });

  it('holds Android startup until it can go straight into the queued external book', async () => {
    document.documentElement.dataset.platform = 'android';
    const fixture = await seed(false);
    const resource = { key:'archive:/outside/Cold.cbz', resourceKey:'archive:/outside/Cold.cbz', sourcePath:'/outside/Cold.cbz', sourceType:'archive' as const, title:'Cold external', pages:[], total:1 };
    let release!: () => void, receive!: () => void;
    vi.spyOn(window.omicomic,'onExternalOpen').mockImplementation(callback => { receive = callback; return () => {}; });
    vi.spyOn(window.omicomic,'takeExternalOpen').mockImplementationOnce(() => new Promise(resolve => {
      release = () => resolve({ok:true,data:null});
    })).mockResolvedValueOnce({ok:true,data:{resource,initialPageIndex:0}}).mockResolvedValue({ok:true,data:null});
    render(<StrictMode><App /></StrictMode>);
    await act(async () => { await Promise.resolve(); });
    expect(document.querySelector('.omi-home')).toBeNull();
    expect(fixture.directory).not.toHaveBeenCalled();
    await act(async () => { receive(); release(); });
    await waitFor(() => expect(document.querySelector('.is-visible [data-testid="startup-reader"]')?.textContent).toBe('Cold external'));
    expect(fixture.directory).not.toHaveBeenCalled();
  });

  it.each([true, false])('closes the Android settings subpage on external open, with home enabled=%s', async (home) => {
    document.documentElement.dataset.platform = 'android';
    await seed(home);
    let receive!: () => void;
    vi.spyOn(window.omicomic,'onExternalOpen').mockImplementation(callback => { receive = callback; return () => {}; });
    const take = vi.spyOn(window.omicomic,'takeExternalOpen').mockResolvedValue({ok:true,data:null});
    render(<App />);
    fireEvent.click(await screen.findByRole('button',{name:'设置',exact:true}));
    fireEvent.click(await screen.findByRole('button',{name:/默认阅读/}));
    await screen.findByRole('checkbox',{name:'封面单独显示'});
    const resource = { key:'archive:/outside/Warm.cbz', resourceKey:'archive:/outside/Warm.cbz', sourcePath:'/outside/Warm.cbz', sourceType:'archive' as const, title:'Warm external', pages:[], total:1 };
    take.mockResolvedValueOnce({ok:true,data:{resource,initialPageIndex:0}});
    act(() => { receive(); });
    await waitFor(() => expect(document.querySelector('.is-visible [data-testid="startup-reader"]')?.textContent).toBe('Warm external'));
    expect(document.querySelector('.mobile-settings-surface')).toBeNull();
  });

  it('keeps an external reader visible when the startup directory completes later', async () => {
    const fixture = await seed(false), listing = await fixture.directory('/comics');
    fixture.directory.mockClear(); let release!: (value: typeof listing) => void, receive!: () => void;
    fixture.directory.mockImplementation(() => new Promise(resolve => { release = resolve; }));
    vi.spyOn(window.omicomic,'onExternalOpen').mockImplementation(callback => { receive = callback; return () => {}; });
    const take = vi.spyOn(window.omicomic,'takeExternalOpen').mockResolvedValue({ok:true,data:null});
    render(<App />); await waitFor(() => expect(fixture.directory).toHaveBeenCalledTimes(1));
    const resource = { key:'archive:/outside/Later.cbz',resourceKey:'archive:/outside/Later.cbz',sourcePath:'/outside/Later.cbz',sourceType:'archive' as const,title:'Later external',pages:[],total:1 };
    take.mockResolvedValueOnce({ok:true,data:{resource,initialPageIndex:0}});
    act(() => { receive(); }); await screen.findByTestId('startup-reader');
    await act(async () => { release(listing); });
    await waitFor(() => expect(document.querySelector('.library-layout [data-library-index]')).not.toBeNull());
    expect(document.querySelector('.page-panel.is-visible [data-testid="startup-reader"]')?.textContent).toBe('Later external');
    // One startup read plus the existing refresh triggered by the new external-open token.
    expect(document.querySelector('.omi-home')).toBeNull(); expect(fixture.data).toHaveBeenCalledTimes(2);
  });

  it('falls back to an actionable home screen after settings read failure', async () => {
    const fixture = await seed(); fixture.data.mockResolvedValueOnce({ ok:false,error:{code:'READ_FAILED',message:'无法读取设置'} });
    render(<App />);
    await waitFor(() => expect(document.querySelector('.omi-home')).not.toBeNull());
    expect(screen.getByRole('alert').textContent).toContain('无法读取设置');
    fireEvent.click(screen.getAllByRole('button',{name:'打开资源库',exact:true})[0]);
    await waitFor(() => expect(document.querySelector('.page-panel.is-visible .resource-card')).not.toBeNull());
  });

  it('offers the same opt-out in PC and mobile settings and persists changes before notifying', async () => {
    const fixture = await seed(false), saved = vi.spyOn(window.omicomic,'updateSettings'), changed = vi.fn();
    window.addEventListener('omi-home-visibility-changed',changed);
    const view = render(<App />);
    await waitFor(() => expect(document.querySelector('.page-panel.is-visible .resource-card')).not.toBeNull());
    fireEvent.click(screen.getByRole('button',{name:'设置',exact:true}));
    fireEvent.click(document.getElementById('settings-category-appearance')!);
    const checkbox = screen.getByRole('checkbox',{name:'显示主界面',exact:true});
    expect((checkbox as HTMLInputElement).checked).toBe(false); fireEvent.click(checkbox);
    await waitFor(() => expect(changed).toHaveBeenCalledTimes(1)); expect(saved).toHaveBeenCalledWith({showHomePage:true});
    view.unmount(); changed.mockClear();
    render(<MobileSettings settings={fixture.initial.data.settings} onSaved={()=>{}} onClose={()=>{}} bookSettings={null}/>);
    fireEvent.click(screen.getByRole('button',{name:/外观与主题/}));
    await waitFor(()=>expect(screen.getByRole('checkbox',{name:'显示主界面',exact:true})).not.toBeNull());
    const mobile = screen.getByRole('checkbox',{name:'显示主界面',exact:true}); expect((mobile as HTMLInputElement).checked).toBe(true); fireEvent.click(mobile);
    await waitFor(()=>expect(changed).toHaveBeenCalledTimes(1)); expect(saved).toHaveBeenLastCalledWith({showHomePage:false});
    window.removeEventListener('omi-home-visibility-changed',changed);
  });

  it('synchronizes the retained library settings after a home-settings save without rereading data', async () => {
    const fixture = await seed(false); render(<App />);
    await waitFor(() => expect(document.querySelector('.page-panel.is-visible .resource-card')).not.toBeNull());
    await window.omicomic.updateSettings({showHomePage:true});
    act(() => { window.dispatchEvent(new CustomEvent('omi-home-visibility-changed',{detail:true})); });
    fireEvent.click(screen.getByRole('button',{name:'设置',exact:true}));
    fireEvent.click(document.getElementById('settings-category-appearance')!);
    expect((screen.getByRole('checkbox',{name:'显示主界面',exact:true}) as HTMLInputElement).checked).toBe(true);
    expect(fixture.data).toHaveBeenCalledTimes(1);
  });
});
