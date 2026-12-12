import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import App from '../src/App';
import { saveReaderAutoRead } from '../src/reader/autoReadSettings';
import { installMock } from './mock';

const opened=vi.hoisted(()=>vi.fn());
vi.mock('../src/pages/ReaderPage',async()=>{
  const { useEffect }=await import('react');
  return {default:({resource,onReady}:any)=>{
    useEffect(()=>{opened(resource.readerInit);onReady();},[resource]);
    return null;
  }};
});

it.each([true,false])('flushes pending auto-read before opening with reader snapshot API %s',async lightweight=>{
  installMock({count:5});
  opened.mockClear();
  const api=window.omicomic, update=api.updateSettings, read=api.getAppData;
  const snapshot=vi.fn(async (key:string)=>{
    const result=await read();
    if(!result.ok)throw Error('mock data');
    return {ok:true as const,data:{settings:structuredClone(result.data.settings),progress:result.data.readingProgress[key]??null}};
  });
  if (lightweight) api.getReaderInit=snapshot; else delete api.getReaderInit;
  const view=render(<App/>);
  const button=await screen.findByRole('button',{name:'继续上次阅读'});
  await waitFor(()=>expect(button.hasAttribute('disabled')).toBe(false));
  let release!:()=>void;
  const gate=new Promise<void>(resolve=>{release=resolve;});
  api.updateSettings=async input=>{await gate;return update(input);};
  const full=vi.spyOn(api,'getAppData');
  const saving=saveReaderAutoRead({intervalSeconds:5,scrollPixelsPerSecond:160});
  fireEvent.click(button);
  await act(async()=>{await vi.dynamicImportSettled();});
  expect(snapshot).not.toHaveBeenCalled();
  expect(opened).not.toHaveBeenCalled();
  await act(async()=>{release();await saving;});
  await waitFor(()=>expect(opened).toHaveBeenCalled());
  expect(opened.mock.calls[0][0]).toMatchObject({settings:{readerAutoRead:{scrollPixelsPerSecond:160}},progress:null});
  expect(snapshot).toHaveBeenCalledTimes(lightweight?1:0);
  expect(full).toHaveBeenCalledTimes(lightweight?0:1);
  view.unmount();
});
