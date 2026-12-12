import { decode } from 'html-entities';

const HTML_TAG =
  /<(?:p|div|br|span|h[1-6]|ul|ol|li|a|img|table|blockquote|strong|em|b|i|code)\b/i;
const DOUBLE_ENCODED =
  /&amp;([a-zA-Z][a-zA-Z0-9]{1,30}|#[0-9]{1,7}|#x[0-9a-fA-F]{1,6});/g;
/** Preserve HTML entity escaping while adapting historical LNReader plain text. */
export function normalizeLegacyHtml(raw: string): string {
  return HTML_TAG.test(raw)
    ? raw.replace(DOUBLE_ENCODED, '&$1;')
    : decode(raw, { scope: 'body' });
}
