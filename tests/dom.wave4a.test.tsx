import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useRef } from 'react';
import { expect, it, vi } from 'vitest';
import HomePage from '../src/pages/HomePage';
import LibraryPage from '../src/pages/LibraryPage';
import useReaderViewportRaster from '../src/hooks/useReaderViewportRaster';
import { installMock } from './mock';

function Viewport({hidden,zoom}:{hidden:boolean;zoom:number}) {
  const host=useRef<HTMLDivElement>(null);
  const {canvas} = useReaderViewportRaster(host,'source',true,undefined,0,0,String(zoom));
  return <div className="reader-stage" data-reader-zoom={zoom}>
    <figure data-reader-page-index="1" aria-hidden={hidden}>
      <div ref={host}><div className="reader-effects-original"><img alt="page"/></div><canvas ref={canvas}/></div>
    </figure>
  </div>;
}

it('never draws hidden or off-stage pages, then draws exactly the latest visible zoom',async()=>{
  const drawImage=vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockReturnValue({drawImage,clearRect:vi.fn()} as any);
  vi.spyOn(HTMLImageElement.prototype,'naturalWidth','get').mockReturnValue(2000);
  vi.spyOn(HTMLImageElement.prototype,'naturalHeight','get').mockReturnValue(3000);
  vi.spyOn(HTMLImageElement.prototype,'complete','get').mockReturnValue(true);
  let offstage=false;
  vi.spyOn(HTMLElement.prototype,'getBoundingClientRect').mockImplementation(function(this:HTMLElement){
    const scale=this.tagName==='IMG' ? Number(this.closest<HTMLElement>('.reader-stage')?.dataset.readerZoom) : 1;
    return new DOMRect(offstage && this.tagName==='IMG' ? 800 : 0,0,600*scale,900*scale);
  });
  const frame=()=>act(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
  const view=render(<Viewport hidden zoom={2}/>);
  await frame();
  expect(drawImage).not.toHaveBeenCalled();
  view.rerender(<Viewport hidden={false} zoom={2}/>);
  await waitFor(()=>expect(drawImage).toHaveBeenCalledTimes(1));
  offstage=true;
  view.rerender(<Viewport hidden={false} zoom={3}/>);
  await frame();
  expect(drawImage).toHaveBeenCalledTimes(1);
  offstage=false;
  view.rerender(<Viewport hidden={false} zoom={4}/>);
  view.rerender(<Viewport hidden zoom={5}/>);
  await frame();
  expect(drawImage).toHaveBeenCalledTimes(1);
  view.rerender(<Viewport hidden={false} zoom={6}/>);
  await waitFor(()=>expect(document.querySelector('canvas')?.dataset.zoom).toBe('6'));
});

it('home, library and detail mark only finished books, even if another percentage rounds to 100',async()=>{
  installMock({count:300});
  const data=await window.omicomic.getAppData();
  if(!data.ok) throw Error('missing data');
  data.data.recentOpened[0].currentPageIndex=299;
  data.data.recentOpened[1].currentPageIndex=298;
  data.data.readingProgress['folder:/comics/Book']={...data.data.recentOpened[0],resourceKey:'folder:/comics/Book',hasStartedReading:true} as any;
  const home=render(<HomePage onBrowse={vi.fn()} onSettings={vi.fn()} onOpenReader={vi.fn()} refreshToken={0}/>);
  await waitFor(()=>expect(home.container.querySelectorAll('.omi-home__progress-track.is-completed')).toHaveLength(1));
  home.unmount();
  const library=render(<LibraryPage isActive onHome={vi.fn()} onOpenReader={vi.fn()} refreshToken={0}/>);
  const title=await screen.findByText('Book',{selector:'strong'});
  const card=title.closest('.resource-card')!;
  expect(card.matches('.progress-completed')).toBe(true);
  expect(card.querySelector<HTMLElement>('.resource-progress-fill')?.style.width).toBe('100%');
  fireEvent.click(card.querySelector('[aria-label="打开资源信息"]')!);
  await waitFor(()=>expect(library.container.querySelector('.resource-detail-progress-fill.is-completed')).toBeTruthy());
});
