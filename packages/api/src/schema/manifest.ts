import {
  ContentType,
  ContentWarning,
  OutputTarget,
  PluginLanguage,
} from '../sdk/enums';
import type { Manifest } from '../sdk/manifest-types';
import type { PluginDefinition } from '../sdk/plugin-types';
import { httpUrl, member, record, text } from './assertions';
import { resolveAssetOutputPath } from './assets';

/** Chrome-like HTTP(S) match-pattern syntax; this does not grant network permission. */
export function validateHostPermission(value: unknown): void {
  text(value, 'Host permission', true);
  const match = /^(https?|\*):\/\/([^/]+)\/\*$/.exec(value);
  if (!match) throw new Error('Invalid host permission match pattern');
  const host = match[2];
  if (host === '*') return;
  const bare = host.startsWith('*.') ? host.slice(2) : host;
  if (
    !bare ||
    bare.includes('*') ||
    bare.length > 253 ||
    !bare
      .split('.')
      .every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))
  )
    throw new Error('Invalid host permission hostname');
  const parsed = new URL(`https://${bare}`);
  if (
    parsed.port ||
    parsed.username ||
    parsed.password ||
    parsed.hostname !== bare.toLowerCase()
  )
    throw new Error('Invalid host permission hostname');
}

export function validateManifest(value: unknown): asserts value is Manifest {
  record(value, 'Manifest');
  if (value.apiVersion !== 3) throw new Error('Plugin apiVersion must be 3');
  text(value.id, 'Plugin id', true);
  text(value.name, 'Plugin name', true);
  text(value.version, 'Plugin version', true);
  httpUrl(value.baseUrl, 'Plugin baseUrl');
  record(value.assets, 'Plugin assets');
  text(value.assets.icon, 'Plugin icon', true);
  resolveAssetOutputPath(value.id, value.assets.icon);
  for (const name of ['customJS', 'customCSS']) {
    const asset = value.assets[name];
    if (asset !== undefined) {
      text(asset, name, true);
      resolveAssetOutputPath(value.id, asset);
    }
  }
  if (value.lang !== undefined && value.lang !== null)
    member(value.lang, Object.values(PluginLanguage), 'plugin language');
  if (value.defaultContentType !== undefined)
    member(
      value.defaultContentType,
      Object.values(ContentType),
      'default content type',
    );
  if (value.contentWarning !== undefined)
    member(
      value.contentWarning,
      [
        ContentWarning.Unspecified,
        ContentWarning.Safe,
        ContentWarning.Mixed,
        ContentWarning.Nsfw,
      ],
      'content warning',
    );
  if (value.outputTarget !== undefined)
    member(value.outputTarget, Object.values(OutputTarget), 'output target');
  if (!Array.isArray(value.hostPermissions))
    throw new Error('hostPermissions must be an array');
  const permissions = new Set<string>();
  for (const permission of value.hostPermissions) {
    validateHostPermission(permission);
    if (permissions.has(permission))
      throw new Error('Duplicate host permission');
    permissions.add(permission);
  }
}

export function validatePluginDefinition(
  value: unknown,
): asserts value is PluginDefinition {
  validateManifest(value);
  const definition = value as unknown as Record<string, unknown>;
  for (const name of ['renderHomepage', 'details', 'chapter'])
    if (typeof definition[name] !== 'function')
      throw new Error(`${name} method is required`);
  for (const name of [
    'getFilters',
    'getSettings',
    'resolveBaseUrl',
    'search',
    'getChapterPage',
    'resolveUrl',
  ])
    if (
      definition[name] !== undefined &&
      typeof definition[name] !== 'function'
    )
      throw new Error(`${name} must be a function`);
  if (definition.imageRequestInit !== undefined) {
    record(definition.imageRequestInit, 'imageRequestInit');
    for (const name of ['method', 'body'])
      if (definition.imageRequestInit[name] !== undefined)
        text(definition.imageRequestInit[name], name);
    const headers = definition.imageRequestInit.headers;
    if (
      headers !== undefined &&
      !(typeof Headers !== 'undefined' && headers instanceof Headers)
    ) {
      record(headers, 'Image headers');
      for (const header of Object.values(headers)) text(header, 'Image header');
    }
  }
}
