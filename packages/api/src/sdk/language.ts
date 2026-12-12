import { PluginLanguage } from './enums';
/** V3 build policy: only null/omission infers a known directory; never normalize labels. */
export function resolvePluginLanguage(
  lang: PluginLanguage | null | undefined,
  languageDirectory: string,
): PluginLanguage {
  if (lang !== null && lang !== undefined) {
    if (!Object.values(PluginLanguage).includes(lang))
      throw new Error('Unknown explicit plugin language');
    return lang;
  }
  const entry = Object.entries(PluginLanguage).find(
    ([directory]) =>
      typeof languageDirectory === 'string' &&
      directory.toLowerCase() === languageDirectory.toLowerCase(),
  );
  if (!entry) throw new Error('Unknown plugin language directory');
  return entry[1];
}
