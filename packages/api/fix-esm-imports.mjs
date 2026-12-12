import { readdir, readFile, writeFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Source remains Metro-friendly; published JavaScript and declarations use Node ESM specifiers.
async function rewrite(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) await rewrite(path);
    else if (entry.name.endsWith('.js') || entry.name.endsWith('.d.ts')) {
      const before = await readFile(path, 'utf8');
      const after = before.replace(
        /((?:from\s*|import\s*\(|import\s*)["'])(\.\.?\/[^"']+)(["'])/g,
        (all, prefix, specifier, quote) =>
          extname(specifier) ? all : `${prefix}${specifier}.js${quote}`,
      );
      if (before !== after) await writeFile(path, after);
    }
  }
}

await rewrite(fileURLToPath(new URL('./dist/', import.meta.url)));
