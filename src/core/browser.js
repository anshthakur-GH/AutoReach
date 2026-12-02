import { chromium } from 'playwright-core';

/** Probe the CDP endpoint before attaching, so failures give a usable message. */
export async function checkEndpoint(port) {
  const url = `http://127.0.0.1:${port}/json/version`;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(4000) });
    if (!res.ok) return { ok: false, error: `HTTP ${res.status} from ${url}` };
    return { ok: true, info: await res.json() };
  } catch (err) {
    return { ok: false, error: `${err.message} (${url})` };
  }
}

export async function attach(settings) {
  const port = settings.debugPort;
  const probe = await checkEndpoint(port);
  if (!probe.ok) {
    throw new Error(
      `Could not reach Chrome's debug port on ${port}.\n` +
        `  ${probe.error}\n\n` +
        `  Start Chrome with scripts/start-chrome.bat first.\n` +
        `  Note: Chrome 136+ ignores --remote-debugging-port on the DEFAULT profile,\n` +
        `  so the launcher must pass its own --user-data-dir (it does).`
    );
  }

  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
  const contexts = browser.contexts();
  if (!contexts.length) {
    await browser.close();
    throw new Error('Attached to Chrome but it exposed no browser context.');
  }
  return { browser, context: contexts[0], version: probe.info };
}

export async function listPages(context) {
  const pages = context.pages();
  const out = [];
  for (const p of pages) {
    let title = '(unreadable)';
    try {
      title = await p.title();
    } catch {}
    out.push({ page: p, url: p.url(), title });
  }
  return out;
}

/** Find an already-open LinkedIn tab. We never navigate behind the user's back. */
export async function findLinkedInPage(context, { require = true } = {}) {
  const pages = await listPages(context);
  const match = pages.find((p) => /:\/\/([a-z]+\.)?linkedin\.com/i.test(p.url));
  if (!match && require) {
    const seen = pages.map((p) => `    - ${p.title} :: ${p.url}`).join('\n') || '    (no tabs)';
    throw new Error(
      `No LinkedIn tab found in the attached Chrome window.\n` +
        `  Open LinkedIn in that window and navigate to your connections list.\n` +
        `  Tabs currently open:\n${seen}`
    );
  }
  return match ? match.page : null;
}

/**
 * The checks the plan gates step 1 on. `navigator.webdriver` is the one that
 * matters: it is set by --enable-automation (which playwright.launch() passes).
 * Attaching to a self-launched Chrome should leave it false. If it is true, the
 * detection assumptions in the plan need revisiting before sending anything.
 */
export async function healthChecks(page) {
  const probe = await page.evaluate(() => ({
    webdriver: navigator.webdriver,
    userAgent: navigator.userAgent,
    pluginCount: navigator.plugins?.length ?? 0,
    languages: navigator.languages,
    hasChromeObj: typeof window.chrome === 'object' && window.chrome !== null,
    webglVendor: (() => {
      try {
        const gl = document.createElement('canvas').getContext('webgl');
        const ext = gl.getExtension('WEBGL_debug_renderer_info');
        return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : null;
      } catch {
        return null;
      }
    })(),
  }));

  const checks = [
    {
      name: 'navigator.webdriver is false',
      pass: probe.webdriver === false || probe.webdriver === undefined,
      detail: String(probe.webdriver),
      critical: true,
    },
    {
      name: 'User-agent is not headless',
      pass: !/headless/i.test(probe.userAgent),
      detail: probe.userAgent,
      critical: true,
    },
    {
      name: 'window.chrome present',
      pass: probe.hasChromeObj,
      detail: String(probe.hasChromeObj),
      critical: false,
    },
    {
      name: 'Plugins present',
      pass: probe.pluginCount > 0,
      detail: `${probe.pluginCount} plugin(s)`,
      critical: false,
    },
    {
      name: 'Real GPU renderer',
      pass: !!probe.webglVendor && !/swiftshader|llvmpipe/i.test(probe.webglVendor),
      detail: probe.webglVendor || '(unavailable)',
      critical: false,
    },
  ];

  return { probe, checks, ok: checks.every((c) => c.pass || !c.critical) };
}
