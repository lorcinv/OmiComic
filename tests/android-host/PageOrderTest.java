package io.github.lorcinv.omicomic;

import java.util.*;
import org.junit.Test;
import static org.junit.Assert.*;

public class PageOrderTest {
  @Test public void explorerNamesMatchDesktopAcrossScriptsAndPadding(){
    List<String> names=Arrays.asList("", "'", "-", " ", "!", "(", ")", ".", "[", "]", "_", "+", "00", "0", "001", "01b", "1", "1.2", "1.5", "1.9", "2", "005.jpg", "005_.jpg", "005-scan.jpg", "10", "a2", "A10", "b", "あ", "ヤ", "ン", "가", "啊", "波", "测", "夏のヤリなおし1", "夏のヤリなおし2", "夏のヤリなおし3", "夏のヤリなおし4", "夏のヤリなおし5", "夏のヤリなおし6", "夏の息ヌキ 6.5", "中文");
    for(int i=0;i<names.size();i++)for(int j=0;j<names.size();j++)
      assertEquals(names.get(i)+" vs "+names.get(j),Integer.compare(i,j),Integer.signum(LocalLibrary.natural(names.get(i),names.get(j))));
    assertEquals(0,LocalLibrary.natural("ABC2","abc2"));
    assertTrue(LocalLibrary.natural("９","10")<0);
    assertTrue(LocalLibrary.natural("99999999999999999999","100000000000000000000")<0);
  }

  @Test public void nativeOrderKeepsNumberedAndLetterSectionsTogether() {
    List<String> expected=Arrays.asList("0_000.jpg","0_001.jpg","a_000.jpg","a_001.jpg","a_002.jpg","a_003.jpg","e_001.jpg","e_002.jpg");
    List<String> actual=new ArrayList<>(expected);
    Collections.reverse(actual);
    actual.sort(LocalLibrary::natural);
    assertEquals(expected,actual);
  }

  @Test public void coversUseLargestPowerOfTwoSampleThatPreserves480Pixels() {
    int[][] cases={
      {320,1,320},{480,1,480},{600,1,600},{959,1,600},{960,2,480},
      {1000,2,500},{1200,2,600},{1400,2,600},{1600,2,600},{1800,2,600},
      {1919,2,600},{1920,4,480},{2000,4,500},{2400,4,600},{2800,4,600},
      {3000,4,600},{3200,4,600},{4000,8,500}
    };
    for(int[] row:cases){
      int edge=row[0],sample=LocalLibrary.coverSampleSize(edge/2,edge);
      assertEquals("height "+edge,row[1],sample);
      assertEquals("width "+edge,sample,LocalLibrary.coverSampleSize(edge,edge/2));
      assertEquals("target "+edge,row[2],LocalLibrary.coverTargetSize(edge/2/sample,edge/sample)[1]);
    }
  }

  @Test public void coverResizingPreservesAspectRatioAndNeverUpscales() {
    assertArrayEquals(new int[]{120,240},LocalLibrary.coverTargetSize(120,240));
    assertArrayEquals(new int[]{600,400},LocalLibrary.coverTargetSize(600,400));
    assertArrayEquals(new int[]{400,600},LocalLibrary.coverTargetSize(800,1200));
    assertArrayEquals(new int[]{600,338},LocalLibrary.coverTargetSize(1600,900));
    assertArrayEquals(new int[]{1,600},LocalLibrary.coverTargetSize(1,4000));
  }

  @Test public void nativeDirectoryAndArchiveOrderKeepsFormatLabelsWithTheirNumbers() {
    List<String> expected=Arrays.asList("00013.jpg","00014.jpg","00015.jpg","00016-GIF.gif","00017-GIF.gif","00018-GIF.gif","00019.jpg","00020.jpg","00021- GIF.gif","00022-GIF.gif","00023-GIF.gif","00024.jpg","00025.jpg","00026.jpg");
    List<String> actual=new ArrayList<>(expected);Collections.reverse(actual);
    actual.sort(LocalLibrary::natural);
    assertEquals(expected,actual);
  }
}
