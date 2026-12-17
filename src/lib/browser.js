// Browser mode: loads the page in headless Chrome to learn what it actually
// requests—including what scripts load, only the CSS images and fonts in use,
// and the `srcset` candidates picked for the viewport

export const VIEWPORT_DEFAULT = { width: 1350, height: 940, deviceScaleFactor: 1 };

// Playwright resource types, as resource kinds
const HINTS = {
  document: 'html',
  font: 'font',
  image: 'image',
  manifest: 'json',
  media: 'media',
  script: 'js',
  stylesheet: 'css',
};

// Requests that aren’t resources of the page
const IGNORED_TYPES = new Set(['eventsource', 'websocket', 'ping', 'cspreport']);

// Marks a failure as caused by the input or setup rather than by a bug
function inputError(message) {
  const err = new Error(message);
  err.inputError = true;
  return err;
}

async function loadChromium() {
  for (const name of ['playwright-core', 'playwright']) {
    try {
      return (await import(name)).chromium;
    } catch (err) {
      if (err.code !== 'ERR_MODULE_NOT_FOUND') throw err;
    }
  }
  throw inputError('Browser mode needs Playwright: install `playwright-core` (`npm i -D playwright-core`), which uses your installed Chrome');
}

// The installed Chrome, else Playwright’s own Chromium if downloaded
async function launch(chromium, options) {
  try {
    return await chromium.launch({ channel: 'chrome', ...options });
  } catch {
    try {
      return await chromium.launch(options);
    } catch {
      throw inputError('Browser mode found no browser: install Chrome, or run `npx playwright install chromium`');
    }
  }
}

// Parses `1350x940` or `412x823@1.75`
export function parseViewport(value) {
  const match = String(value).match(/^(\d+)x(\d+)(?:@(\d+(?:\.\d+)?))?$/);
  if (!match) return null;
  const [, width, height, deviceScaleFactor = '1'] = match;
  return { width: Number(width), height: Number(height), deviceScaleFactor: Number(deviceScaleFactor) };
}

// The GET requests the page makes until the network is idle (or the
// timeout is up), as `[{ url, hint, via }]`, in request order
export async function observePage(url, { viewport = VIEWPORT_DEFAULT, userAgent, headers = {}, sendsHeaders = () => false, timeout = 30000 } = {}) {
  const routing = Object.keys(headers).length > 0;
  // Documents fulfilled from a route count as public, so Chrome would otherwise
  // block what they load from local and private hosts
  const browser = await launch(await loadChromium(), routing ? { args: ['--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests'] } : {});
  const requests = new Map();

  try {
    const context = await browser.newContext({
      viewport: { width: viewport.width, height: viewport.height },
      deviceScaleFactor: viewport.deviceScaleFactor,
      userAgent,
    });
    // Per request rather than `extraHTTPHeaders`, which would send them to every
    // host; fetched here without following redirects, as Chrome would carry
    // the headers along, so every hop gets checked anew
    if (routing) {
      await context.route('**/*', async route => {
        const request = route.request();
        if (!sendsHeaders(request.url())) return route.continue();
        const response = await route.fetch({ headers: { ...request.headers(), ...headers }, maxRedirects: 0 });
        return route.fulfill({ response });
      });
    }
    const page = await context.newPage();

    page.on('request', request => {
      const type = request.resourceType();
      const target = request.url();
      if (request.method() !== 'GET' || IGNORED_TYPES.has(type) || !/^https?:/i.test(target) || requests.has(target)) return;
      // Redirect targets are reached by fetching the original URL again
      if (request.redirectedFrom()) return;
      requests.set(target, { url: target, hint: HINTS[type], via: `browser (${type})` });
    });

    try {
      await page.goto(url, { waitUntil: 'networkidle', timeout });
    } catch (err) {
      // A page that never goes quiet (polling, streaming) still yields what it requested
      if (err.name !== 'TimeoutError') throw err;
    }
  } finally {
    await browser.close();
  }

  return [...requests.values()];
}