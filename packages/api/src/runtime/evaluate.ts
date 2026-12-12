import * as sdk from '../sdk';
import type { LegacyPlugin, RuntimeBindings } from './types';

export function evaluateSource(
  code: string,
  key: string,
  bindings: RuntimeBindings,
): LegacyPlugin {
  const requireModule = (name: string): unknown => {
    if (name === '@libs/storage') return bindings.storage.module(key);
    if (name === '@nekori/api/plugin' || name === '@nekori/plugin') return sdk;
    const value = bindings.modules?.[name];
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
  if (!result || (typeof result !== 'object' && typeof result !== 'function'))
    throw new Error(`Plugin "${key}" evaluated but exported no default`);
  return result as LegacyPlugin;
}

export function evaluateExpression(
  plugin: LegacyPlugin,
  expression: string,
): Promise<unknown> {
  return Promise.resolve(Function('plugin', `return (${expression});`)(plugin));
}
