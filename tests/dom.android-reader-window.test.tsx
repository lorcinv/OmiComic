import {expect,it} from 'vitest';
import {nativePanoramaWindow,nativeReaderBodyCapacity} from '../src/android/readerWindow';
it('a three-body cache retains two upcoming pages before a hidden previous page, in either direction',()=>{
  const indices=Array.from({length:20},(_,index)=>index);
  expect(nativePanoramaWindow(indices,8,1).keep.slice(0,3)).toEqual([8,9,10]);
  expect(nativePanoramaWindow(indices,8,-1).keep.slice(0,3)).toEqual([8,7,6]);
  expect(nativePanoramaWindow(indices,8,-1).focus).toEqual([8,7,6]);
});
it('matches the native 48-key bound and does not request nonexistent neighbours at either book end',()=>{
  expect(nativePanoramaWindow(Array.from({length:100},(_,i)=>i),3,1).keep).toHaveLength(48);
  expect(nativePanoramaWindow([0,1,2,2],0,-1).focus).toEqual([0]);
  expect(nativePanoramaWindow([0,1,2,2],2,1).focus).toEqual([2]);
});
it('refreshes the native window when read-ahead grows without changing the current page',()=>{
  expect(nativePanoramaWindow([4,5,6],4,1).key).not.toEqual(nativePanoramaWindow([4,5,6,7,8],4,1).key);
});
it('does not retain a whole color book when only three full bodies fit in memory',()=>{
  expect(nativePanoramaWindow(Array.from({length:24},(_,i)=>i),19,1,3).keep).toEqual([19,20,21]);
});
it('applies the native device ceiling to larger user caches and includes the reverse trail in that budget',()=>{
  const MiB=1024*1024;
  expect(nativeReaderBodyCapacity(1024*MiB,[{native:true,decodedBytes:30*MiB,nativeCacheLimitBytes:128*MiB}])).toBe(4);
  expect(nativeReaderBodyCapacity(512*MiB,[{native:true,decodedBytes:8*MiB,nativeCacheLimitBytes:384*MiB}])).toBe(48);
  expect(nativePanoramaWindow(Array.from({length:24},(_,i)=>i),8,1,4).keep).toEqual([8,9,10,7]);
  expect(nativePanoramaWindow(Array.from({length:24},(_,i)=>i),8,-1,4).keep).toEqual([8,7,6,9]);
});
it('uses real bitmap allocation to give ordinary pages more lead than large color bodies',()=>{
  expect(nativeReaderBodyCapacity(100*1024*1024,[{native:true,decodedBytes:8640000}])).toBe(12);
  expect(nativeReaderBodyCapacity(100*1024*1024,[{native:true,decodedBytes:30720000}])).toBe(3);
});

it('moves a portrait window one body at a time without requesting evicted pages again',()=>{
  const capacity=nativeReaderBodyCapacity(100*1024**2,[{native:true,decodedBytes:6674400,nativeCacheLimitBytes:96*1024**2}]);
  expect(capacity).toBe(15);
  const indices=Array.from({length:50},(_,i)=>i);
  const loaded=new Set<number>();
  let previous:number[]=[];
  for(let center=4;center<20;center++){
    const {keep}=nativePanoramaWindow(indices,center,1,capacity);
    expect(keep).toHaveLength(15);
    expect(keep.slice(0,13)).toEqual(indices.slice(center,center+13));
    for(const i of keep.filter(i=>!previous.includes(i))){
      expect(loaded.has(i)).toBe(false);
      loaded.add(i);
    }
    previous=keep;
  }
});

it('does not let one large page collapse capacity for normal pages in a mixed book',()=>{
  const MiB=1024*1024;
  const states=[
    {native:true,decodedBytes:36*MiB},
    {native:true,decodedBytes:6*MiB},
    {native:true,decodedBytes:6*MiB},
    {native:true,decodedBytes:6*MiB},
    {native:true,decodedBytes:6*MiB},
    {native:true,decodedBytes:6*MiB},
  ];
  expect(nativeReaderBodyCapacity(100*MiB,states)).toBe(9);
});
