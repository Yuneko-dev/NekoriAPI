import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { rewriteDirectory, rewriteEsmImports } from '../fix-esm-imports.mjs';

test('rewriteEsmImports normalizes bare dot, trailing-slash, and extensionless relative specifiers', () => {
  assert.equal(
    rewriteEsmImports('export declare const a: import("..").StorageBindings;'),
    'export declare const a: import("../index.js").StorageBindings;',
  );
  assert.equal(
    rewriteEsmImports('import { x } from ".";'),
    'import { x } from "./index.js";',
  );
  assert.equal(
    rewriteEsmImports('import { x } from "../";'),
    'import { x } from "../index.js";',
  );
  assert.equal(
    rewriteEsmImports('export { y } from "./runtime/types";'),
    'export { y } from "./runtime/types.js";',
  );
  assert.equal(
    rewriteEsmImports('export { y } from "./runtime/types.js";'),
    'export { y } from "./runtime/types.js";',
  );
});

test('emitted package declarations type-check cleanly under NodeNext moduleResolution', async () => {
  const pkgRoot = fileURLToPath(new URL('..', import.meta.url));
  const buildConfigPath = join(pkgRoot, 'tsconfig.build.json');
  const parsed = ts.getParsedCommandLineOfConfigFile(
    buildConfigPath,
    undefined,
    {
      ...ts.sys,
      onUnRecoverableConfigFileDiagnostic(diagnostic) {
        throw new Error(
          ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'),
        );
      },
    },
  );
  assert.ok(parsed, 'tsconfig.build.json must parse');

  const outDir = mkdtempSync(join(tmpdir(), 'nekori-api-dts-'));
  try {
    const emitProgram = ts.createProgram(parsed.fileNames, {
      ...parsed.options,
      outDir,
      declaration: true,
      emitDeclarationOnly: true,
      declarationMap: false,
      sourceMap: false,
    });
    const emitResult = emitProgram.emit();
    assert.equal(
      emitResult.emitSkipped,
      false,
      'declaration emit must not be skipped',
    );
    await rewriteDirectory(outDir);

    const entryDeclarations = [
      join(outDir, 'index.d.ts'),
      join(outDir, 'sdk.d.ts'),
      join(outDir, 'react-native.d.ts'),
      join(outDir, 'react-native', 'storage.d.ts'),
    ];
    const checkProgram = ts.createProgram(entryDeclarations, {
      noEmit: true,
      strict: true,
      skipLibCheck: false,
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.NodeNext,
      moduleResolution: ts.ModuleResolutionKind.NodeNext,
      types: ['node'],
    });
    const diagnostics = ts
      .getPreEmitDiagnostics(checkProgram)
      .filter(
        diagnostic =>
          !diagnostic.file ||
          diagnostic.file.fileName
            .replaceAll('\\', '/')
            .startsWith(outDir.replaceAll('\\', '/')),
      );
    assert.equal(
      diagnostics.length,
      0,
      ts.formatDiagnosticsWithColorAndContext(diagnostics, {
        getCurrentDirectory: ts.sys.getCurrentDirectory,
        getCanonicalFileName: value => value,
        getNewLine: () => '\n',
      }),
    );
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
});
