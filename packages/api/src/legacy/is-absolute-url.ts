/** LNReader's historical URL boundary; opaque paths are otherwise concatenated literally. */
export function isUrlAbsolute(url: string): boolean {
  if (!url) return false;
  if (url.indexOf('//') === 0) return true;
  if (
    url.indexOf('://') === -1 ||
    url.indexOf('.') === -1 ||
    url.indexOf('/') === -1
  )
    return false;
  if (url.indexOf(':') > url.indexOf('/')) return false;
  return url.indexOf('://') < url.indexOf('.');
}
