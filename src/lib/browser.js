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
async function launch(chromium) {
  try {
    return await chromium.launch({ channel: 'chrome' });
  } catch {
    try {
      return await chromium.launch();
    } catch {
      throw inputError('Browser mode found no browser: install Chrome, or run `npx playwright install chromium`');
    }
  }
}

// A DevTools session for a frame running in its own process, reached through
// its parent’s session (Playwright’s sessions can’t address it directly)
function childSession(parent, sessionId) {
  const pending = new Map();
  const listeners = new Map();
  let id = 0;
  parent.on('Target.receivedMessageFromTarget', event => {
    if (event.sessionId !== sessionId) return;
    const message = JSON.parse(event.message);
    if (!message.id) return listeners.get(message.method)?.forEach(listener => listener(message.params));
    const { resolve, reject } = pending.get(message.id) ?? {};
    pending.delete(message.id);
    if (message.error) reject?.(new Error(message.error.message));
    else resolve?.(message.result);
  });
  return {
    on: (method, listener) => listeners.set(method, [...listeners.get(method) ?? [], listener]),
    send: (method, params = {}) => new Promise((resolve, reject) => {
      pending.set(++id, { resolve, reject });
      parent.send('Target.sendMessageToTarget', { sessionId, message: JSON.stringify({ id, method, params }) }).catch(reject);
    }),
  };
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
  const browser = await launch(await loadChromium());
  const requests = new Map();

  try {
    const context = await browser.newContext({
      viewport: { width: viewport.width, height: viewport.height },
      deviceScaleFactor: viewport.deviceScaleFactor,
      userAgent,
    });
    const page = await context.newPage();

    // Per request rather than `extraHTTPHeaders`, which would send them to every
    // host; via CDP rather than `route()`, which skips redirect hops and carries
    // overrides along them, so every hop gets checked anew
    let refused = null;
    const continueRequest = async (session, { requestId, request }) => {
      const headersRequest = Object.fromEntries(Object.entries(request.headers).map(([name, value]) => [name.toLowerCase(), value]));
      const headersSent = sendsHeaders(request.url) && Object.entries({ ...headersRequest, ...headers }).map(([name, value]) => ({ name, value: String(value) }));
      try {
        await session.send('Fetch.continueRequest', { requestId, ...(headersSent && { headers: headersSent }) });
      } catch (err) {
        // Still paused if Chrome refused the headers, rather than the request
        // being canceled or the browser closing: fail it, and then the run
        try {
          await session.send('Fetch.failRequest', { requestId, errorReason: 'Failed' });
        } catch {
          return;
        }
        const name = err.message.match(/Unsafe header: (\S+)/)?.[1];
        refused ??= name ? `the \`${name}\` header` : `the configured headers (${err.message})`;
      }
    };
    // Frames in their own process (cross-site ones) are attached while paused
    // at their start, so none of their requests go out unchecked
    let errIntercept = null;
    const intercept = async session => {
      session.on('Fetch.requestPaused', event => continueRequest(session, event));
      session.on('Target.attachedToTarget', ({ sessionId }) => intercept(childSession(session, sessionId)).catch(err => errIntercept ??= err));
      let errSetup = null;
      try {
        await session.send('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Request' }] });
        await session.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: false, filter: [{ type: 'iframe' }] });
      } catch (err) {
        errSetup = err;
      }
      // A frame that can’t be resumed is gone, so nothing of it went out unchecked
      try {
        await session.send('Runtime.runIfWaitingForDebugger');
      } catch {
        return;
      }
      if (errSetup) throw errSetup;
    };
    if (Object.keys(headers).length) await intercept(await context.newCDPSession(page));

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
      if (!refused && !errIntercept && err.name !== 'TimeoutError') throw err;
    }
    if (refused) throw inputError(`Chrome refused to send ${refused} in browser mode`);
    if (errIntercept) throw new Error(`Couldn’t intercept a frame’s requests to send the configured headers: ${errIntercept.message}`);
  } finally {
    await browser.close();
  }

  return [...requests.values()];
}