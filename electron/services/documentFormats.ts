/** Filename routing only. Each document source still validates its own content. */
export const documentFormats = new Map<string, 'pdf' | 'epub' | 'mobi'>([
  ['pdf', 'pdf'],
  ['epub', 'epub'],
  ['mobi', 'mobi'],
  ['azw3', 'mobi'],
]);
