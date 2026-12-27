const CHALLENGE_TITLES = [
  'bot verification',
  'you are being redirected...',
  'un instant...',
  'one moment...',
  'just a moment...',
  'redirecting...',
  'attention required! | cloudflare',
];

export function hasChallengeTitle(html: string): boolean {
  const titleMatch = html.match(/<title[^>]*>([^<]*)<\/title>/i);
  const title = titleMatch ? titleMatch[1].trim().toLowerCase() : '';
  if (!title) {
    return false;
  }
  return (
    CHALLENGE_TITLES.indexOf(title) !== -1 || /\bcloudflare\b/i.test(title)
  );
}

/** Read a successful response. For site documents, also check for a challenge page. */
export async function readSourceText(
  response: Response,
  requestUrl?: string,
): Promise<string> {
  const { status, url } = response;
  if (!response.ok)
    throw Object.assign(new Error('HTTP ' + status), {
      status,
      url: url || requestUrl,
    });
  const text = await response.text();
  if (requestUrl && hasChallengeTitle(text))
    throw Object.assign(new Error('Challenge page returned by source'), {
      status: 403,
      url: url || requestUrl,
    });
  return text;
}
