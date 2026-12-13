import * as sdk from '../sdk';
import type { LegacyPlugin, RuntimeBindings } from './types';

export function evaluateSource(
  code: string,
  key: string,
  bindings: RuntimeBindings,
  onNekoriImport: () => void,
): LegacyPlugin {
  let evaluating = true;
  const requireModule = (name: string): unknown => {
    if (name === '@libs/storage') {
      const { isLNReader } = bindings;
      const module = () => bindings.storage.module(key, { isLNReader });
      const storage = module().storage;
      const snapshot = (name: 'localStorage' | 'sessionStorage') => ({
        get: () => (module()[name] as { get(): unknown })?.get(),
      });
      return {
        storage: {
          ...storage,
          get(name: string, raw = false) {
            if (!raw || !isLNReader?.()) return storage.get(name, raw);
            const item = storage.get(name, true);
            if (!item) return undefined;
            return {
              created: item.created.toISOString(),
              value: item.value,
              ...(item.expires === undefined
                ? {}
                : { expires: item.expires.getTime() }),
            };
          },
        },
        localStorage: snapshot('localStorage'),
        sessionStorage: snapshot('sessionStorage'),
      };
    }
    if (name === '@nekori/api/plugin' || name === '@nekori/plugin') {
      if (evaluating) onNekoriImport();
      return sdk;
    }
    if (name === '@nekori/webview')
      return Object.freeze({ webview: bindings.webviewApi });
    const value =
      typeof bindings.modules === 'function'
        ? undefined
        : bindings.modules?.[name];
    if (name === '@libs/fetch')
      return Object.freeze({
        ...(value as object | undefined),
        fetchViaWebview: bindings.fetchViaWebview,
      });
    if (value === undefined)
      (bindings.warn ?? console.warn)(
        `Plugin "${key}" tried to require unknown module "${name}"`,
      );
    return value;
  };
  const result = Function(
    'require',
    'module',
    `const exports = module.exports = {};\n${code}\n;return module.exports.default;\n//# sourceURL=lnreader-plugin://${encodeURIComponent(
      key,
    )}.js`,
  )(requireModule, {}) as unknown;
  evaluating = false;
  if (!result || (typeof result !== 'object' && typeof result !== 'function'))
    throw new Error(`Plugin "${key}" evaluated but exported no default`);
  return result as LegacyPlugin;
}
