package io.github.lorcinv.omicomic;

import android.graphics.Bitmap;
import org.json.JSONObject;

/** The Omi adjustments applied off the UI thread, to screen-sized bitmaps/tiles. */
final class NativeImageAdjustments {
  static boolean changed(JSONObject s){return s.optBoolean("enabled")&&(s.optDouble("brightness",100)!=100||s.optDouble("contrast",100)!=100||s.optDouble("gamma",1)!=1||s.optDouble("warmth")!=0||s.optBoolean("grayscale")||s.optBoolean("invert")||s.optDouble("sharpen")!=0||s.optDouble("denoise")!=0);}
  private static int clamp(double n){return Math.max(0,Math.min(255,(int)Math.round(n)));}
  private static int clampInt(int n){return n<0?0:(n>255?255:n);}
  private static int maxDiff(int r,int g,int b,int qr,int qg,int qb){
    int dr=qr-r;if(dr<0)dr=-dr;
    int dg=qg-g;if(dg<0)dg=-dg;
    int db=qb-b;if(db<0)db=-db;
    int m=dr>dg?dr:dg;
    return m>db?m:db;
  }
  static Bitmap apply(Bitmap bitmap,JSONObject s){
    int w=bitmap.getWidth(),h=bitmap.getHeight();int[] pixels=new int[w*h];bitmap.getPixels(pixels,0,w,0,0,w,h);
    double noise=s.optDouble("denoise")/100.0,sharp=s.optDouble("sharpen")*.007;
    if(noise>0||sharp>0){
      int[] out=new int[pixels.length];int[] range=new int[256];double sigma=5+noise*14;
      double invTwoSigmaSq=1.0/(2.0*sigma*sigma);
      for(int i=0;i<256;i++)range[i]=(int)Math.round(Math.exp(-i*i*invTwoSigmaSq)*1024.0);
      float noiseF=(float)noise;
      if(sharp==0){
        if(w>=3&&h>=3){
          for(int y=1;y<h-1;y++){
            int row=y*w,prevRow=row-w,nextRow=row+w;
            for(int x=1;x<w-1;x++){
              int idx=row+x;
              int p=pixels[idx],r=(p>>16)&255,g=(p>>8)&255,b=p&255;
              int weight=4096,rr=r<<12,gg=g<<12,bb=b<<12;
              int q,qr,qg,qb,wq;
              q=pixels[prevRow+x-1];qr=(q>>16)&255;qg=(q>>8)&255;qb=q&255;wq=range[maxDiff(r,g,b,qr,qg,qb)];weight+=wq;rr+=qr*wq;gg+=qg*wq;bb+=qb*wq;
              q=pixels[prevRow+x];qr=(q>>16)&255;qg=(q>>8)&255;qb=q&255;wq=range[maxDiff(r,g,b,qr,qg,qb)]<<1;weight+=wq;rr+=qr*wq;gg+=qg*wq;bb+=qb*wq;
              q=pixels[prevRow+x+1];qr=(q>>16)&255;qg=(q>>8)&255;qb=q&255;wq=range[maxDiff(r,g,b,qr,qg,qb)];weight+=wq;rr+=qr*wq;gg+=qg*wq;bb+=qb*wq;
              q=pixels[idx-1];qr=(q>>16)&255;qg=(q>>8)&255;qb=q&255;wq=range[maxDiff(r,g,b,qr,qg,qb)]<<1;weight+=wq;rr+=qr*wq;gg+=qg*wq;bb+=qb*wq;
              q=pixels[idx+1];qr=(q>>16)&255;qg=(q>>8)&255;qb=q&255;wq=range[maxDiff(r,g,b,qr,qg,qb)]<<1;weight+=wq;rr+=qr*wq;gg+=qg*wq;bb+=qb*wq;
              q=pixels[nextRow+x-1];qr=(q>>16)&255;qg=(q>>8)&255;qb=q&255;wq=range[maxDiff(r,g,b,qr,qg,qb)];weight+=wq;rr+=qr*wq;gg+=qg*wq;bb+=qb*wq;
              q=pixels[nextRow+x];qr=(q>>16)&255;qg=(q>>8)&255;qb=q&255;wq=range[maxDiff(r,g,b,qr,qg,qb)]<<1;weight+=wq;rr+=qr*wq;gg+=qg*wq;bb+=qb*wq;
              q=pixels[nextRow+x+1];qr=(q>>16)&255;qg=(q>>8)&255;qb=q&255;wq=range[maxDiff(r,g,b,qr,qg,qb)];weight+=wq;rr+=qr*wq;gg+=qg*wq;bb+=qb*wq;
              float invW=noiseF/weight;
              int nr=clampInt(r+Math.round((rr-r*weight)*invW));
              int ng=clampInt(g+Math.round((gg-g*weight)*invW));
              int nb=clampInt(b+Math.round((bb-b*weight)*invW));
              out[idx]=(p&0xff000000)|(nr<<16)|(ng<<8)|nb;
            }
          }
          for(int x=0;x<w;x++){applyDenoiseBorderPixel(pixels,out,range,w,h,x,0,noiseF);applyDenoiseBorderPixel(pixels,out,range,w,h,x,h-1,noiseF);}
          for(int y=1;y<h-1;y++){applyDenoiseBorderPixel(pixels,out,range,w,h,0,y,noiseF);applyDenoiseBorderPixel(pixels,out,range,w,h,w-1,y,noiseF);}
        }else{
          for(int y=0;y<h;y++)for(int x=0;x<w;x++)applyDenoiseBorderPixel(pixels,out,range,w,h,x,y,noiseF);
        }
      }else{
        if(w>=3&&h>=3){
          for(int y=1;y<h-1;y++){
            int row=y*w,prevRow=row-w,nextRow=row+w;
            for(int x=1;x<w-1;x++){
              int idx=row+x;
              int p=pixels[idx],r=(p>>16)&255,g=(p>>8)&255,b=p&255;
              int weight=4096,rr=r<<12,gg=g<<12,bb=b<<12,br=r<<2,bg=g<<2,bb2=b<<2;
              int q,qr,qg,qb,wq;
              q=pixels[prevRow+x-1];qr=(q>>16)&255;qg=(q>>8)&255;qb=q&255;wq=range[maxDiff(r,g,b,qr,qg,qb)];weight+=wq;rr+=qr*wq;gg+=qg*wq;bb+=qb*wq;br+=qr;bg+=qg;bb2+=qb;
              q=pixels[prevRow+x];qr=(q>>16)&255;qg=(q>>8)&255;qb=q&255;wq=range[maxDiff(r,g,b,qr,qg,qb)]<<1;weight+=wq;rr+=qr*wq;gg+=qg*wq;bb+=qb*wq;br+=qr<<1;bg+=qg<<1;bb2+=qb<<1;
              q=pixels[prevRow+x+1];qr=(q>>16)&255;qg=(q>>8)&255;qb=q&255;wq=range[maxDiff(r,g,b,qr,qg,qb)];weight+=wq;rr+=qr*wq;gg+=qg*wq;bb+=qb*wq;br+=qr;bg+=qg;bb2+=qb;
              q=pixels[idx-1];qr=(q>>16)&255;qg=(q>>8)&255;qb=q&255;wq=range[maxDiff(r,g,b,qr,qg,qb)]<<1;weight+=wq;rr+=qr*wq;gg+=qg*wq;bb+=qb*wq;br+=qr<<1;bg+=qg<<1;bb2+=qb<<1;
              q=pixels[idx+1];qr=(q>>16)&255;qg=(q>>8)&255;qb=q&255;wq=range[maxDiff(r,g,b,qr,qg,qb)]<<1;weight+=wq;rr+=qr*wq;gg+=qg*wq;bb+=qb*wq;br+=qr<<1;bg+=qg<<1;bb2+=qb<<1;
              q=pixels[nextRow+x-1];qr=(q>>16)&255;qg=(q>>8)&255;qb=q&255;wq=range[maxDiff(r,g,b,qr,qg,qb)];weight+=wq;rr+=qr*wq;gg+=qg*wq;bb+=qb*wq;br+=qr;bg+=qg;bb2+=qb;
              q=pixels[nextRow+x];qr=(q>>16)&255;qg=(q>>8)&255;qb=q&255;wq=range[maxDiff(r,g,b,qr,qg,qb)]<<1;weight+=wq;rr+=qr*wq;gg+=qg*wq;bb+=qb*wq;br+=qr<<1;bg+=qg<<1;bb2+=qb<<1;
              q=pixels[nextRow+x+1];qr=(q>>16)&255;qg=(q>>8)&255;qb=q&255;wq=range[maxDiff(r,g,b,qr,qg,qb)];weight+=wq;rr+=qr*wq;gg+=qg*wq;bb+=qb*wq;br+=qr;bg+=qg;bb2+=qb;
              double nr=r+(rr/(double)weight-r)*noise,ng=g+(gg/(double)weight-g)*noise,nb=b+(bb/(double)weight-b)*noise;
              out[idx]=(p&0xff000000)|(clamp(nr+detail(nr-br/16.0)*sharp)<<16)|(clamp(ng+detail(ng-bg/16.0)*sharp)<<8)|clamp(nb+detail(nb-bb2/16.0)*sharp);
            }
          }
          for(int x=0;x<w;x++){applyDenoiseSharpenBorderPixel(pixels,out,range,w,h,x,0,noise,sharp);applyDenoiseSharpenBorderPixel(pixels,out,range,w,h,x,h-1,noise,sharp);}
          for(int y=1;y<h-1;y++){applyDenoiseSharpenBorderPixel(pixels,out,range,w,h,0,y,noise,sharp);applyDenoiseSharpenBorderPixel(pixels,out,range,w,h,w-1,y,noise,sharp);}
        }else{
          for(int y=0;y<h;y++)for(int x=0;x<w;x++)applyDenoiseSharpenBorderPixel(pixels,out,range,w,h,x,y,noise,sharp);
        }
      }
      pixels=out;
    }
    double brightnessVal=s.optDouble("brightness",100),contrastVal=s.optDouble("contrast",100),gammaVal=s.optDouble("gamma",1),warmthVal=s.optDouble("warmth",0);
    boolean grayscale=s.optBoolean("grayscale"),invert=s.optBoolean("invert");
    boolean colorChanged=brightnessVal!=100||contrastVal!=100||gammaVal!=1||warmthVal!=0||grayscale||invert;
    if(colorChanged){
      double gamma=1/Math.max(.5,Math.min(2,gammaVal)),brightness=brightnessVal/100,contrast=contrastVal/100,sepia=warmthVal*.0035;
      int[] lut=new int[256];for(int i=0;i<256;i++)lut[i]=clamp((255*Math.pow(i/255.0,gamma)*brightness-127.5)*contrast+127.5);
      if(warmthVal==0&&!grayscale&&!invert){
        for(int i=0;i<pixels.length;i++){
          int p=pixels[i];
          pixels[i]=(p&0xff000000)|(lut[(p>>16)&255]<<16)|(lut[(p>>8)&255]<<8)|lut[p&255];
        }
      }else{
        for(int i=0;i<pixels.length;i++){
          int p=pixels[i];double r=lut[(p>>16)&255],g=lut[(p>>8)&255],b=lut[p&255];
          double nr=r*(1-sepia)+(.393*r+.769*g+.189*b)*sepia,ng=g*(1-sepia)+(.349*r+.686*g+.168*b)*sepia,nb=b*(1-sepia)+(.272*r+.534*g+.131*b)*sepia;
          if(grayscale)nr=ng=nb=.2126*nr+.7152*ng+.0722*nb;
          if(invert){nr=255-nr;ng=255-ng;nb=255-nb;}
          pixels[i]=(p&0xff000000)|(clamp(nr)<<16)|(clamp(ng)<<8)|clamp(nb);
        }
      }
    }
    Bitmap result=Bitmap.createBitmap(pixels,w,h,Bitmap.Config.ARGB_8888);result.setHasMipMap(bitmap.hasMipMap());result.prepareToDraw();return result;
  }
  private static void applyDenoiseBorderPixel(int[] pixels,int[] out,int[] range,int w,int h,int x,int y,float noiseF){
    int idx=y*w+x;
    int p=pixels[idx],r=(p>>16)&255,g=(p>>8)&255,b=p&255;
    int weight=0,rr=0,gg=0,bb=0;
    for(int dy=-1;dy<=1;dy++){
      int sy=y+dy;if(sy<0)sy=0;else if(sy>=h)sy=h-1;
      int row=sy*w;
      for(int dx=-1;dx<=1;dx++){
        int sx=x+dx;if(sx<0)sx=0;else if(sx>=w)sx=w-1;
        int q=pixels[row+sx];int qr=(q>>16)&255,qg=(q>>8)&255,qb=q&255;
        int spatial=dx==0&&dy==0?4:dx==0||dy==0?2:1;
        int wq=spatial*range[maxDiff(r,g,b,qr,qg,qb)];
        weight+=wq;rr+=qr*wq;gg+=qg*wq;bb+=qb*wq;
      }
    }
    float invW=noiseF/weight;
    int nr=clampInt(r+Math.round((rr-r*weight)*invW));
    int ng=clampInt(g+Math.round((gg-g*weight)*invW));
    int nb=clampInt(b+Math.round((bb-b*weight)*invW));
    out[idx]=(p&0xff000000)|(nr<<16)|(ng<<8)|nb;
  }
  private static void applyDenoiseSharpenBorderPixel(int[] pixels,int[] out,int[] range,int w,int h,int x,int y,double noise,double sharp){
    int idx=y*w+x;
    int p=pixels[idx],r=(p>>16)&255,g=(p>>8)&255,b=p&255;
    int weight=0,rr=0,gg=0,bb=0,br=0,bg=0,bb2=0;
    for(int dy=-1;dy<=1;dy++){
      int sy=y+dy;if(sy<0)sy=0;else if(sy>=h)sy=h-1;
      int row=sy*w;
      for(int dx=-1;dx<=1;dx++){
        int sx=x+dx;if(sx<0)sx=0;else if(sx>=w)sx=w-1;
        int q=pixels[row+sx];int qr=(q>>16)&255,qg=(q>>8)&255,qb=q&255;
        int spatial=dx==0&&dy==0?4:dx==0||dy==0?2:1;
        int wq=spatial*range[maxDiff(r,g,b,qr,qg,qb)];
        weight+=wq;rr+=qr*wq;gg+=qg*wq;bb+=qb*wq;
        br+=qr*spatial;bg+=qg*spatial;bb2+=qb*spatial;
      }
    }
    double nr=r+(rr/(double)weight-r)*noise,ng=g+(gg/(double)weight-g)*noise,nb=b+(bb/(double)weight-b)*noise;
    out[idx]=(p&0xff000000)|(clamp(nr+detail(nr-br/16.0)*sharp)<<16)|(clamp(ng+detail(ng-bg/16.0)*sharp)<<8)|clamp(nb+detail(nb-bb2/16.0)*sharp);
  }
  private static double detail(double n){return Math.abs(n)<3?0:Math.max(-24,Math.min(24,n));}
}
