package io.github.lorcinv.omicomic;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.provider.DocumentsContract;
import java.lang.reflect.Field;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.ExecutorService;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.annotation.Config;
import static org.junit.Assert.*;

@RunWith(RobolectricTestRunner.class)
@Config(manifest = Config.NONE, sdk = 28, instrumentedPackages = "io.github.lorcinv.omicomic")
public class FolderCoverOrderTest {
  static final String AUTHORITY = "io.github.lorcinv.omicomic.test.foldercover";
  static final Map<String, List<String>> CHILDREN = new LinkedHashMap<>();
  static final Map<String, Node> NODES = new HashMap<>();

  static final class Node {
    final String id;
    final String name;
    final boolean directory;
    final long size;
    final long modified;

    Node(String id, String name, boolean directory, long size, long modified) {
      this.id = id;
      this.name = name;
      this.directory = directory;
      this.size = size;
      this.modified = modified;
    }
  }

  public static final class FakeTreeProvider extends ContentProvider {
    @Override public boolean onCreate() { return true; }
    @Override public String getType(Uri uri) {
      Node node = NODES.get(DocumentsContract.getDocumentId(uri));
      return node != null && node.directory ? DocumentsContract.Document.MIME_TYPE_DIR : "application/octet-stream";
    }
    @Override public Cursor query(Uri uri, String[] projection, String selection, String[] selectionArgs, String sortOrder) {
      String id = DocumentsContract.getDocumentId(uri);
      MatrixCursor cursor = new MatrixCursor(projection);
      if ("children".equals(uri.getLastPathSegment())) {
        for (String childId : CHILDREN.getOrDefault(id, Collections.emptyList())) {
          Node child = NODES.get(childId);
          if (child != null) addRow(cursor, projection, child);
        }
      } else {
        Node node = NODES.get(id);
        if (node != null) addRow(cursor, projection, node);
      }
      return cursor;
    }
    private static void addRow(MatrixCursor cursor, String[] projection, Node node) {
      Object[] row = new Object[projection.length];
      for (int i = 0; i < projection.length; i++) {
        String col = projection[i];
        if (DocumentsContract.Document.COLUMN_DOCUMENT_ID.equals(col)) row[i] = node.id;
        else if (DocumentsContract.Document.COLUMN_DISPLAY_NAME.equals(col)) row[i] = node.name;
        else if (DocumentsContract.Document.COLUMN_MIME_TYPE.equals(col)) {
          row[i] = node.directory ? DocumentsContract.Document.MIME_TYPE_DIR : "application/octet-stream";
        } else if (DocumentsContract.Document.COLUMN_SIZE.equals(col)) row[i] = node.size;
        else if (DocumentsContract.Document.COLUMN_LAST_MODIFIED.equals(col)) row[i] = node.modified;
      }
      cursor.addRow(row);
    }
    @Override public Uri insert(Uri uri, ContentValues values) { throw new UnsupportedOperationException(); }
    @Override public int delete(Uri uri, String selection, String[] selectionArgs) { throw new UnsupportedOperationException(); }
    @Override public int update(Uri uri, ContentValues values, String selection, String[] selectionArgs) { throw new UnsupportedOperationException(); }
  }

  private static void dir(String id, String name, String... childIds) {
    NODES.put(id, new Node(id, name, true, 0L, 1_700_000_000_000L));
    CHILDREN.put(id, Arrays.asList(childIds));
  }

  private static void file(String id, String name, long size) {
    NODES.put(id, new Node(id, name, false, size, 1_700_000_000_000L));
  }

  private static void awaitIndexWrites(LocalLibrary library) throws Exception {
    Field field = LocalLibrary.class.getDeclaredField("indexWrites");
    field.setAccessible(true);
    ((ExecutorService) field.get(library)).submit(() -> null).get();
  }

  private static String savedCoverHintPath(LocalLibrary library, String folderPath) throws Exception {
    Field field = LocalLibrary.class.getDeclaredField("folderCovers");
    field.setAccessible(true);
    DiskCache cache = (DiskCache) field.get(library);
    byte[] bytes = cache.get(folderPath);
    if (bytes == null) return null;
    return new JSONObject(new String(bytes, StandardCharsets.UTF_8)).getString("path");
  }

  private static long directoryIndexHits(LocalLibrary library) throws Exception {
    Field field = LocalLibrary.class.getDeclaredField("directoryIndexHits");
    field.setAccessible(true);
    return field.getLong(library);
  }

  private static JSONObject resolveThumbnail(LocalLibrary library, String path, JSONObject customCovers) throws Exception {
    JSONObject base = new JSONObject().put("path", path);
    if (customCovers != null) base.put("folderCovers", customCovers).put("folderCoversSig", customCovers.toString());
    JSONObject request = new JSONObject(base.toString());
    for (int attempt = 0; attempt < 20; attempt++) {
      JSONObject result = (JSONObject) library.call("getThumbnail", request);
      if (result.optBoolean("pending")) {
        request = new JSONObject(base.toString());
        continue;
      }
      return result;
    }
    throw new AssertionError("getThumbnail stayed pending for " + path);
  }

  @Before public void setUp() {
    CHILDREN.clear();
    NODES.clear();
    Robolectric.buildContentProvider(FakeTreeProvider.class).create(AUTHORITY);
  }

  @Test public void catalogScanDoesNotPolluteFolderCoverOrder() throws Exception {
    dir("root", "Lib", "root/Parent");
    // Intentionally return subdirectories out of natural order.
    dir("root/Parent", "Parent", "root/Parent/03_第三部", "root/Parent/01_第一部", "root/Parent/02_第二部");
    dir("root/Parent/03_第三部", "03_第三部", "root/Parent/03_第三部/001.jpg");
    file("root/Parent/03_第三部/001.jpg", "001.jpg", 300);
    dir("root/Parent/01_第一部", "01_第一部", "root/Parent/01_第一部/001.jpg");
    file("root/Parent/01_第一部/001.jpg", "001.jpg", 100);
    dir("root/Parent/02_第二部", "02_第二部", "root/Parent/02_第二部/001.jpg");
    file("root/Parent/02_第二部/001.jpg", "001.jpg", 200);

    Context context = RuntimeEnvironment.getApplication();
    LocalLibrary library = new LocalLibrary(context);
    try {
      String rootPath = library.addGrant(DocumentsContract.buildTreeDocumentUri(AUTHORITY, "root"), true);
      String parentPath = rootPath + "/Parent";

      // Run full catalog scan first so SQLite directories cache is populated via catalogChildren().
      JSONObject scan = (JSONObject) library.call("scanLibrary", new JSONObject().put("path", rootPath));
      assertTrue(scan.getBoolean("complete"));
      awaitIndexWrites(library);

      // Verify directoryIndex actually holds sorted children and is hit on folder cover scan.
      long beforeHits = directoryIndexHits(library);
      JSONObject cover = resolveThumbnail(library, parentPath, null);
      assertTrue(directoryIndexHits(library) > beforeHits);
      assertFalse(cover.isNull("url"));
      assertEquals(parentPath + "/01_第一部/001.jpg", savedCoverHintPath(library, parentPath));
    } finally {
      library.close();
    }
  }

  @Test public void subfoldersTakePrecedenceOverSiblingBooksWhenNoDirectImages() throws Exception {
    dir("root", "Lib", "root/Mixed");
    // Deliberately put the book ahead of subfolders in raw cursor order.
    dir("root/Mixed", "Mixed", "root/Mixed/zz_单行本.pdf", "root/Mixed/01_子文件夹", "root/Mixed/00_空文件夹");
    file("root/Mixed/zz_单行本.pdf", "zz_单行本.pdf", 500);
    dir("root/Mixed/00_空文件夹", "00_空文件夹");
    dir("root/Mixed/01_子文件夹", "01_子文件夹", "root/Mixed/01_子文件夹/001.jpg");
    file("root/Mixed/01_子文件夹/001.jpg", "001.jpg", 120);

    Context context = RuntimeEnvironment.getApplication();
    LocalLibrary library = new LocalLibrary(context);
    try {
      String rootPath = library.addGrant(DocumentsContract.buildTreeDocumentUri(AUTHORITY, "root"), true);
      String mixedPath = rootPath + "/Mixed";

      JSONObject cover = resolveThumbnail(library, mixedPath, null);
      assertFalse(cover.isNull("url"));
      assertEquals(mixedPath + "/01_子文件夹/001.jpg", savedCoverHintPath(library, mixedPath));
      assertEquals(3, cover.getInt("itemCount"));
    } finally {
      library.close();
    }
  }

  @Test public void fallsBackToBooksAfterAllSubfoldersAreEmpty() throws Exception {
    dir("root", "Lib", "root/Fallback");
    dir("root/Fallback", "Fallback", "root/Fallback/02_b.cbz", "root/Fallback/00_空文件夹", "root/Fallback/01_a.cbz");
    dir("root/Fallback/00_空文件夹", "00_空文件夹");
    file("root/Fallback/02_b.cbz", "02_b.cbz", 220);
    file("root/Fallback/01_a.cbz", "01_a.cbz", 110);

    Context context = RuntimeEnvironment.getApplication();
    LocalLibrary library = new LocalLibrary(context);
    try {
      String rootPath = library.addGrant(DocumentsContract.buildTreeDocumentUri(AUTHORITY, "root"), true);
      String folderPath = rootPath + "/Fallback";

      JSONObject first = resolveThumbnail(library, folderPath, null);
      assertTrue(first.isNull("url"));
      assertFalse(first.getBoolean("coverCandidatesAreImages"));
      JSONArray candidates = first.getJSONArray("coverCandidates");
      assertEquals(2, candidates.length());
      assertEquals("01_a.cbz", candidates.getString(0));
      assertEquals("02_b.cbz", candidates.getString(1));

      JSONObject selected = (JSONObject) library.call("getThumbnail", new JSONObject()
          .put("path", folderPath)
          .put("coverSelection", first.getString("coverSelection"))
          .put("coverName", "01_a.cbz"));
      assertEquals(folderPath + "/01_a.cbz", selected.getString("archiveCoverPath"));
      assertEquals(folderPath + "/01_a.cbz", savedCoverHintPath(library, folderPath));
      assertEquals(3, selected.getInt("itemCount"));
    } finally {
      library.close();
    }
  }

  @Test public void directImagesBeatSubfoldersAndEmptyCustomFolderFallsBackInOrder() throws Exception {
    dir("root", "Lib", "root/WithImage", "root/CustomEmpty");

    dir("root/WithImage", "WithImage", "root/WithImage/00_子文件夹", "root/WithImage/001.jpg", "root/WithImage/book.cbz");
    dir("root/WithImage/00_子文件夹", "00_子文件夹", "root/WithImage/00_子文件夹/sub.jpg");
    file("root/WithImage/00_子文件夹/sub.jpg", "sub.jpg", 10);
    file("root/WithImage/001.jpg", "001.jpg", 20);
    file("root/WithImage/book.cbz", "book.cbz", 30);

    dir("root/CustomEmpty", "CustomEmpty", "root/CustomEmpty/custom_empty", "root/CustomEmpty/zz.cbz", "root/CustomEmpty/01_sub");
    dir("root/CustomEmpty/custom_empty", "custom_empty");
    dir("root/CustomEmpty/01_sub", "01_sub", "root/CustomEmpty/01_sub/cover.jpg");
    file("root/CustomEmpty/01_sub/cover.jpg", "cover.jpg", 40);
    file("root/CustomEmpty/zz.cbz", "zz.cbz", 50);

    Context context = RuntimeEnvironment.getApplication();
    LocalLibrary library = new LocalLibrary(context);
    try {
      String rootPath = library.addGrant(DocumentsContract.buildTreeDocumentUri(AUTHORITY, "root"), true);
      String withImagePath = rootPath + "/WithImage";
      JSONObject direct = resolveThumbnail(library, withImagePath, null);
      assertFalse(direct.isNull("url"));
      assertEquals(withImagePath + "/001.jpg", savedCoverHintPath(library, withImagePath));

      String customEmptyPath = rootPath + "/CustomEmpty";
      JSONObject custom = new JSONObject().put(customEmptyPath, customEmptyPath + "/custom_empty");
      JSONObject fallback = resolveThumbnail(library, customEmptyPath, custom);
      assertFalse(fallback.isNull("url"));
      assertEquals(customEmptyPath + "/01_sub/cover.jpg", savedCoverHintPath(library, customEmptyPath));
      assertEquals(3, fallback.getInt("itemCount"));
    } finally {
      library.close();
    }
  }
}
