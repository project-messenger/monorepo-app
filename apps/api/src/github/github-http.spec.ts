import { githubErrorFromResponse } from './github-http.js';

function response(
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

describe('githubErrorFromResponse', () => {
  it('detects a secondary rate limit 403 from the message without Retry-After', async () => {
    const error = await githubErrorFromResponse(
      response(
        403,
        {
          message:
            'You have exceeded a secondary rate limit. Please wait a few minutes before you try again.',
        },
        { 'x-ratelimit-remaining': '4999' },
      ),
      'repository request',
    );

    expect(error).toMatchObject({ status: 403, rateLimited: true });
  });

  it('keeps a plain 403 as denied access, not a rate limit', async () => {
    const error = await githubErrorFromResponse(
      response(
        403,
        { message: 'Resource not accessible by integration' },
        { 'x-ratelimit-remaining': '4999' },
      ),
      'repository request',
    );

    expect(error).toMatchObject({ status: 403, rateLimited: false });
  });

  it.each([
    ['429', 429, {}],
    ['exhausted quota', 403, { 'x-ratelimit-remaining': '0' }],
    ['Retry-After header', 403, { 'retry-after': '60' }],
  ])('marks a %s response as rate limited', async (_label, status, headers) => {
    const error = await githubErrorFromResponse(
      response(status, { message: 'rate limited' }, headers),
      'repository request',
    );

    expect(error.rateLimited).toBe(true);
  });

  it('handles a non-JSON error page safely', async () => {
    const error = await githubErrorFromResponse(
      new Response('<html>Bad Gateway</html>', { status: 502 }),
      'repository request',
    );

    expect(error).toMatchObject({
      status: 502,
      rateLimited: false,
      message: 'GitHub repository request failed with 502',
    });
  });
});
