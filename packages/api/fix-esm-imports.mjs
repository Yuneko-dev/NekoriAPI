import { readdir, readFile, writeFile } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Source remains Metro-friendly; published JavaScript and declarations use Node ESM specifiers.
export function rewriteEsmImports(source) {
  return source.replace(
    /((?:from\s*|import\s*\(|import\s*)["'])(\.\.?(?:\/[^"']*)?)(["'])/g,
    (all, prefix, specifier, quote) => {
      if (specifier === '.' || specifier === '..')
        return `${prefix}${specifier}/index.js${quote}`;
      if (specifier.endsWith('/'))
        return `${prefix}${specifier}index.js${quote}`;
      return extname(specifier) ? all : `${prefix}${specifier}.js${quote}`;
    },
  );
}

export async function rewriteDirectory(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) await rewriteDirectory(path);
    else if (entry.name.endsWith('.js') || entry.name.endsWith('.d.ts')) {
      const before = await readFile(path, 'utf8');
      const after = rewriteEsmImports(before);
      if (before !== after) await writeFile(path, after);
    }
  }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  await rewriteDirectory(fileURLToPath(new URL('./dist/', import.meta.url)));
}
