import type { LoadOptions, RuntimeBindings } from '../runtime/types';
import {
  ContentType,
  PluginLanguage,
  resolvePluginLanguage,
  type SourcePlugin,
} from '../sdk';
import { imageRequest } from './image-request';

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
  return {
    id: plugin.id,
    name: plugin.name,
    version: plugin.version,
    lang: language,
    apiVersion: 3,
    sourceApiVersion: 3,
    origin: 'v3',
    minApiVersion: 3,
    isNekoriPlugin: true,
    site: plugin.baseUrl,
    baseUrl: plugin.baseUrl,
    contentWarning: plugin.contentWarning ?? 0,
    contentType: plugin.defaultContentType ?? ContentType.Novel,
    webStorageUtilized: false,
    imageRequestInit: imageRequest(
      plugin.imageRequestInit,
      bindings.getUserAgent,
    ),
    assets: plugin.assets,
  };
}
