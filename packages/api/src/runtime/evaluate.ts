import { createCompatibilityModules } from '../legacy/compatibility-modules';
import * as sdk from '../sdk';
import type { LegacyPlugin, RuntimeBindings } from './types';

export function evaluateSource(
  code: string,
  key: string,
  bindings: RuntimeBindings,
  fetchForModules: typeof fetch,
) {
  // Only imports during evaluation can inform the format of a legacy source.
  let evaluating = true;
  let v3 = false;
  let nekori = false;
  bindings.isLNReader = () => !nekori;
  let earlyLegacyImport: string | undefined;
  const modules =
    typeof bindings.modules === 'function' ? undefined : bindings.modules;
  let compatibility: Record<string, unknown> | undefined;
  const resolveModule = (name: string, legacy: boolean): unknown => {
    if (name === '@nekori/api/plugin') {
      if (evaluating) v3 = nekori = true;
      return sdk;
    }
    if (name === '@nekori/webview')
      return Object.freeze({ webview: bindings.webviewApi });

    if (name === '@nekori/plugin') {
      if (evaluating) nekori = true;
      return sdk;
    }
    if (name === '@libs/storage') {
      const { isLNReader } = bindings;
      const module = () => bindings.storage.module(key, { isLNReader });
      const storage = module().storage;
      const snapshot = (field: 'localStorage' | 'sessionStorage') => ({
        get: () => (module()[field] as { get(): unknown })?.get(),
      });
      return {
        storage: {
          ...storage,
          get(storageKey: string, raw = false) {
            if (!raw || !isLNReader?.()) return storage.get(storageKey, raw);
            const item = storage.get(storageKey, true);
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
    if (!legacy) return modules?.[name];
    compatibility ??= createCompatibilityModules(
      fetchForModules,
      bindings.fetchViaWebview,
      modules?.['@nekori/utils'],
    );
    return compatibility[name] ?? modules?.[name];
  };
  const requireModule = (name: string): unknown => {
    const legacy =
      name.startsWith('@libs/') ||
      name === '@nekori/aes' ||
      name === '@nekori/pluginMetadata' ||
      name === '@nekori/plugin';
    if (legacy && bindings.v3Only && !v3)
      throw new Error('Unsupported plugin API version: ' + name);
    const value = legacy && v3 ? undefined : resolveModule(name, legacy);
    if (value === undefined)
      (bindings.warn ?? console.warn)(
        'Plugin "' + key + '" tried to require unknown module "' + name + '"',
      );
    else if (legacy && evaluating) earlyLegacyImport ??= name;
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
  const raw = result as LegacyPlugin;
  const apiVersion = raw.apiVersion;
  // A CommonJS bundle can capture a helper before importing the SDK or exporting its version.
  if (apiVersion === 3 && earlyLegacyImport)
    throw new Error('V3 plugins cannot import ' + earlyLegacyImport);
  v3 = apiVersion === 3;
  nekori ||=
    apiVersion !== undefined ||
    raw.minApiVersion !== undefined ||
    raw.isNekoriPlugin === true;
  return { raw, apiVersion };
}
