import type { LoadOptions, RuntimeBindings } from '../runtime/types';
import { member, text } from '../schema/assertions';
import { snapshotHostPermissions } from '../schema/host-permissions';
import {
  ContentType,
  ContentWarning,
  PluginLanguage,
  resolvePluginLanguage,
  type SourcePlugin,
} from '../sdk';
import { snapshotImageRequest } from './image-request';
import type { RuntimeMetadata } from './loaded-source';

/** Project runtime identity, not an authored Manifest, onto a detached frozen snapshot. */
export function snapshotMetadata(
  metadata: unknown,
  userAgent?: () => string,
): RuntimeMetadata {
  if (
    metadata === null ||
    typeof metadata !== 'object' ||
    Array.isArray(metadata)
  )
    throw new Error('Runtime metadata must be an object');
  const {
    apiVersion,
    id,
    name,
    version,
    lang,
    baseUrl,
    defaultContentType,
    contentWarning,
    imageRequestInit,
    hostPermissions,
    assets,
  } = metadata as Record<string, unknown>;
  if (apiVersion !== 3)
    throw new Error('Runtime metadata apiVersion must be 3');
  // Historical labels and non-HTTP base URLs are valid runtime data.
  text(id, 'Runtime metadata id');
  text(name, 'Runtime metadata name');
  text(version, 'Runtime metadata version');
  if (lang !== undefined) text(lang, 'Runtime metadata language');
  text(baseUrl, 'Runtime metadata baseUrl');
  member(
    defaultContentType,
    Object.values(ContentType),
    'default content type',
  );
  member(
    contentWarning,
    [
      ContentWarning.Unspecified,
      ContentWarning.Safe,
      ContentWarning.Mixed,
      ContentWarning.Nsfw,
    ],
    'content warning',
  );

  const permissions = snapshotHostPermissions(hostPermissions);
  let sourceAssets: RuntimeMetadata['assets'];
  if (assets !== undefined) {
    if (assets === null || typeof assets !== 'object' || Array.isArray(assets))
      throw new Error('Runtime metadata assets must be an object');
    const { icon, customJS, customCSS } = assets as Record<string, unknown>;
    text(icon, 'Runtime metadata icon');
    if (customJS !== undefined) text(customJS, 'Runtime metadata customJS');
    if (customCSS !== undefined) text(customCSS, 'Runtime metadata customCSS');
    sourceAssets = Object.freeze({
      icon,
      ...(customJS !== undefined ? { customJS } : {}),
      ...(customCSS !== undefined ? { customCSS } : {}),
    });
  }
  return Object.freeze({
    apiVersion: 3,
    id,
    name,
    version,
    ...(lang !== undefined ? { lang } : {}),
    baseUrl,
    defaultContentType,
    contentWarning,
    imageRequestInit: snapshotImageRequest(imageRequestInit, userAgent),
    ...(permissions !== undefined ? { hostPermissions: permissions } : {}),
    ...(sourceAssets ? { assets: sourceAssets } : {}),
  });
}

export function v3Metadata(
  plugin: SourcePlugin,
  bindings: RuntimeBindings,
  options: LoadOptions,
) {
  let language = plugin.lang;
  if (language == null) {
    if (options.language !== undefined) {
      if (
        !Object.values(PluginLanguage).includes(
          options.language as PluginLanguage,
        )
      )
        throw new Error('Invalid catalog language label');
      language = options.language as PluginLanguage;
    } else
      language = resolvePluginLanguage(
        language,
        options.languageDirectory ?? '',
      );
  }
  return snapshotMetadata(
    {
      id: plugin.id,
      name: plugin.name,
      version: plugin.version,
      lang: language,
      apiVersion: 3 as const,
      baseUrl: plugin.baseUrl,
      contentWarning: plugin.contentWarning ?? 0,
      defaultContentType: plugin.defaultContentType ?? ContentType.Novel,
      imageRequestInit: plugin.imageRequestInit ?? {},
      hostPermissions: plugin.hostPermissions,
      assets: plugin.assets,
    },
    bindings.getUserAgent,
  );
}
