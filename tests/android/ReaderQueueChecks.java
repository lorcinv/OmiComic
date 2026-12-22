package io.github.lorcinv.omicomic;

import java.io.IOException;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.*;

/** Pure Java checks also run on the build JDK, without an emulator or user data. */
public final class ReaderQueueChecks {
  static void require(boolean value,String message){if(!value)throw new AssertionError(message);}
  static void await(CountDownLatch latch)throws Exception{require(latch.await(3,TimeUnit.SECONDS),"Task did not complete");}
  public static void main(String[] args)throws Exception{
    require(ReaderCancelledException.causedBy(new IOException("wrapped",new ReaderCancelledException())),"Navigation cancellation lost its type");
    require(!ReaderCancelledException.causedBy(new IOException("corrupt PNG")),"Real image failure was treated as cancellation");
    ReaderWorkQueue queue=new ReaderWorkQueue();CountDownLatch entered=new CountDownLatch(1),release=new CountDownLatch(1),done=new CountDownLatch(2);
    List<String> seen=Collections.synchronizedList(new ArrayList<>());AtomicInteger cancellations=new AtomicInteger();
    queue.execute(0,()->{entered.countDown();try{release.await();}catch(InterruptedException e){Thread.currentThread().interrupt();}});await(entered);
    class Work implements ReaderWorkQueue.RankedWork {
      final String name;int rank;
      Work(String name,int rank){this.name=name;this.rank=rank;}
      public int priority(){return rank;}public void cancelled(){cancellations.incrementAndGet();}
      public void run(){seen.add(name);done.countDown();}
    }
    Work old=new Work("old-neighbor",2),focus=new Work("latest-page",8),stale=new Work("stale",0);
    queue.execute(old.priority(),old);queue.execute(focus.priority(),focus);queue.execute(stale.priority(),stale);
    focus.rank=0;old.rank=8;stale.rank=Integer.MAX_VALUE;queue.reprioritize();release.countDown();await(done);
    require(seen.equals(Arrays.asList("latest-page","old-neighbor")),"Window did not reprioritize: "+seen);
    require(cancellations.get()==1,"Obsolete job lost its cancellation reply");queue.shutdownNow();

    ReaderDecodeGate gate=new ReaderDecodeGate();ReaderDecodeGate.Permit background=gate.enter(()->true,()->{});
    ReaderDecodeGate.Permit second=gate.enter(()->true,()->{});
    AtomicBoolean speculative=new AtomicBoolean(true);
    CountDownLatch blocked=new CountDownLatch(1),promoted=new CountDownLatch(1);
    Thread waiting=new Thread(()->{
      try(ReaderDecodeGate.Permit p=gate.enter(speculative::get,blocked::countDown)){promoted.countDown();}
      catch(IOException e){throw new RuntimeException(e);}
    });
    waiting.start();await(blocked);
    require(!promoted.await(40,TimeUnit.MILLISECONDS),"Exceeded two decode lanes");
    speculative.set(false);second.close();await(promoted);waiting.join();
    ReaderDecodeGate.Permit occupied=gate.enter(()->true,()->{});
    AtomicBoolean cancelled=new AtomicBoolean();CountDownLatch stopped=new CountDownLatch(1);
    Thread abandoned=new Thread(()->{try(ReaderDecodeGate.Permit p=gate.enter(()->true,()->{if(cancelled.get())throw new IOException("cancelled");})){throw new AssertionError("Cancelled decode entered");}catch(IOException expected){stopped.countDown();}});abandoned.start();
    cancelled.set(true);await(stopped);occupied.close();background.close();abandoned.join();
    try(ReaderDecodeGate.Permit p=gate.enter(()->false,()->{})){}
    ReaderDecodeGate expanded=new ReaderDecodeGate();expanded.setConcurrency(4);
    ReaderDecodeGate.Permit firstBackground=expanded.enter(()->true,()->{});
    ReaderDecodeGate.Permit secondBackground=expanded.enter(()->true,()->{});
    ReaderDecodeGate.Permit thirdBackground=expanded.enter(()->true,()->{});
    CountDownLatch fourthBackground=new CountDownLatch(1);
    Thread fourth=new Thread(()->{try(ReaderDecodeGate.Permit p=expanded.enter(()->true,()->{})){fourthBackground.countDown();}catch(IOException error){throw new RuntimeException(error);}});
    fourth.start();
    try {
      await(fourthBackground);fourth.join();
      try(ReaderDecodeGate.Permit visible=expanded.enter(()->false,()->{})){
        require(expanded.concurrency()==4,"Unexpected decode capacity");
      }
    } finally {firstBackground.close();secondBackground.close();thirdBackground.close();fourth.interrupt();fourth.join();}
    expanded.setConcurrency(2);require(expanded.concurrency()==2,"Decode capacity did not shrink");

    // Foreground preempts two busy speculative lanes immediately and holds grace window until cleared.
    ReaderDecodeGate preempt=new ReaderDecodeGate();
    ReaderDecodeGate.Permit s1=preempt.enter(()->true,()->{});
    ReaderDecodeGate.Permit s2=preempt.enter(()->true,()->{});
    try(ReaderDecodeGate.Permit fg=preempt.enter(()->false,()->{})){
      require(fg!=null,"Foreground did not preempt two speculative lanes");
    }finally{s1.close();s2.close();}
    preempt.setForegroundGraceMs(250);
    AtomicBoolean enteredDuringGrace=new AtomicBoolean();
    CountDownLatch graceDone=new CountDownLatch(1);
    Thread graceWaiter=new Thread(()->{
      try(ReaderDecodeGate.Permit p=preempt.enter(()->true,()->{})){enteredDuringGrace.set(true);graceDone.countDown();}
      catch(IOException error){throw new RuntimeException(error);}
    });
    graceWaiter.start();
    require(!graceDone.await(40,TimeUnit.MILLISECONDS),"Speculative decode ignored foreground grace window");
    preempt.clearForegroundGrace();
    await(graceDone);graceWaiter.join();
    require(enteredDuringGrace.get(),"Speculative decode did not resume after clearing grace window");

    // AB-BA lock-order stress test: workers call external-lock callbacks while UI thread
    // acquires the external lock and calls wake/grace methods on ReaderDecodeGate.
    Object cacheLock=new Object();
    ReaderDecodeGate lockTest=new ReaderDecodeGate();
    AtomicBoolean stop=new AtomicBoolean();
    ReaderDecodeGate.Permit h1=lockTest.enter(()->true,()->{});
    ReaderDecodeGate.Permit h2=lockTest.enter(()->true,()->{});
    Thread[] workers=new Thread[4];
    try {
      for(int i=0;i<workers.length;i++){
        workers[i]=new Thread(()->{
          try(ReaderDecodeGate.Permit p=lockTest.enter(
              ()->{synchronized(cacheLock){return true;}},
              ()->{synchronized(cacheLock){if(stop.get())throw new ReaderCancelledException();}})){
            // Released immediately once permits free and stop flips.
          }catch(IOException ignored){}
        });
        workers[i].start();
      }
      for(int i=0;i<2000;i++){
        synchronized(cacheLock){
          lockTest.wake();
          lockTest.setForegroundGraceMs(5);
          lockTest.clearForegroundGrace();
        }
      }
    } finally {
      synchronized(cacheLock){stop.set(true);}
      lockTest.wake();
      h1.close();h2.close();
      for(Thread w:workers){
        w.join(5000);
        require(!w.isAlive(),"ReaderDecodeGate deadlocked with external lock");
      }
    }

    System.out.println("reader-queue-priority, cancellation, promotion and idle decode lanes passed");
  }
}
