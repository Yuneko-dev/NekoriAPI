/** V2-compatible output spelling only; no file probing, normalization or realpath proof. */
export function resolveAssetOutputPath(id: string, path: string): string {
  assertRelativeAssetPath(id);
  if (id.includes('/'))
    throw new Error('Plugin ID must be one safe path component');
  assertRelativeAssetPath(path);
  const output = path.includes('/') ? path : `src/${id}/${path}`;
  assertRelativeAssetPath(output);
  return output;
}

/** Lexical subset only. Hosts must ALSO enforce realpath/source/output containment. */
export function assertRelativeAssetPath(path: string): void {
  const parts = typeof path === 'string' ? path.split('/') : [];
  if (
    !parts.length ||
    // Reject control characters and Windows/URL metacharacters in declared artifact paths.
    // eslint-disable-next-line no-control-regex
    /[\u0000-\u001f\u007f<>:"\\|?*#%]/.test(path) ||
    parts.some(
      part =>
        !part ||
        part === '.' ||
        part === '..' ||
        /[. ]$/.test(part) ||
        /^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(part),
    )
  )
    throw new Error('Unsafe plugin-relative asset path');
}
