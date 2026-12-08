package io.github.lorcinv.omicomic.test;

import android.database.Cursor;
import android.database.MatrixCursor;
import android.content.ContentProvider;
import android.content.ContentValues;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.DocumentsContract.Document;
import android.provider.DocumentsContract;
import java.io.File;
import java.io.FileNotFoundException;

/** Exposes unchanged, adb-provisioned private samples only in the test APK. */
public final class ClarityProvider extends ContentProvider {
  private static final String[] COLUMNS = {
    Document.COLUMN_DOCUMENT_ID, Document.COLUMN_DISPLAY_NAME,
    Document.COLUMN_MIME_TYPE, Document.COLUMN_SIZE,
    Document.COLUMN_LAST_MODIFIED, Document.COLUMN_FLAGS
  };

  @Override public boolean onCreate() { return true; }

  private File sample(String id) throws FileNotFoundException {
    if (!id.equals("C103.cbz") && !id.equals("C108.cbz")) {
      throw new FileNotFoundException(id);
    }
    return new File(getContext().getFilesDir(), "fixtures/" + id);
  }

  private void row(MatrixCursor result, String id) throws FileNotFoundException {
    boolean directory = id.equals("root") || id.equals("samples");
    File file = directory ? null : sample(id);
    MatrixCursor.RowBuilder row = result.newRow();
    for (String column : result.getColumnNames()) {
      Object value = null;
      if (column.equals(Document.COLUMN_DOCUMENT_ID)) value = id;
      if (column.equals(Document.COLUMN_DISPLAY_NAME)) value = id.equals("root") ? "OmiSmoke" : id.equals("samples") ? "OmiSeekPrivate" : id;
      if (column.equals(Document.COLUMN_MIME_TYPE)) value = directory ? Document.MIME_TYPE_DIR : "application/zip";
      if (column.equals(Document.COLUMN_SIZE)) value = file == null ? 0 : file.length();
      if (column.equals(Document.COLUMN_LAST_MODIFIED)) value = 1796742079000L;
      if (column.equals(Document.COLUMN_FLAGS)) value = 0;
      row.add(value);
    }
  }

  public Cursor queryDocument(String id, String[] projection) throws FileNotFoundException {
    MatrixCursor result = new MatrixCursor(projection == null ? COLUMNS : projection);
    row(result, id);
    return result;
  }

  public Cursor queryChildDocuments(String id, String[] projection, String order) throws FileNotFoundException {
    MatrixCursor result = new MatrixCursor(projection == null ? COLUMNS : projection);
    if (id.equals("root")) row(result, "samples");
    if (id.equals("samples")) {
      row(result, "C103.cbz");
      row(result, "C108.cbz");
    }
    return result;
  }

  @Override public Cursor query(Uri uri, String[] projection, String selection, String[] args, String order) {
    try {
      if (uri.getLastPathSegment().equals("root")) return queryDocument("root", projection);
      String id = DocumentsContract.getDocumentId(uri);
      return uri.getLastPathSegment().equals("children") ? queryChildDocuments(id, projection, order) : queryDocument(id, projection);
    } catch (FileNotFoundException error) { throw new IllegalArgumentException(error); }
  }

  @Override public String getType(Uri uri) {
    String id = DocumentsContract.getDocumentId(uri);
    return id.equals("root") || id.equals("samples") ? Document.MIME_TYPE_DIR : "application/zip";
  }

  @Override public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
    return ParcelFileDescriptor.open(sample(DocumentsContract.getDocumentId(uri)), ParcelFileDescriptor.MODE_READ_ONLY);
  }

  @Override public Uri insert(Uri uri, ContentValues values) { throw new UnsupportedOperationException(); }
  @Override public int update(Uri uri, ContentValues values, String selection, String[] args) { return 0; }
  @Override public int delete(Uri uri, String selection, String[] args) { return 0; }
}
