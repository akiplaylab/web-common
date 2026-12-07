import assert from 'node:assert/strict';
import { test } from 'node:test';

function mockBrowser(t) {
  const scripts = [];
  const browser = {
    navigator: { onLine: true },
    document: {
      createElement: () => ({ remove() { this.removed = true; } }),
      head: { appendChild: script => scripts.push(script) },
    },
    setTimeout,
    clearTimeout,
  };
  Object.defineProperty(globalThis, 'window', { configurable: true, value: browser });
  t.after(() => {
    delete globalThis.window;
  });
  return { browser, scripts };
}

test('import and factory do not read browser state', async t => {
  const { browser, scripts } = mockBrowser(t);
  Object.defineProperty(globalThis, 'window', { get: () => assert.fail('window was read') });
  const { createAnalytics } = await import('@akiplaylab/web-common/analytics');
  createAnalytics({ measurementId: 'G-TEST123', enabled: true }).track('tile_played');
  assert.equal(scripts.length, 0);
  assert.equal(browser.dataLayer, undefined);
});

test('disabled, missing or invalid IDs are no-ops', async t => {
  const { browser, scripts } = mockBrowser(t);
  const { createAnalytics } = await import('@akiplaylab/web-common/analytics');
  for (const options of [
    { enabled: false, measurementId: 'G-TEST123' },
    { enabled: true },
    { enabled: true, measurementId: 'AW-TEST123' },
    { enabled: true, measurementId: 'G-TEST&other=value' },
  ]) {
    const analytics = createAnalytics(options);
    assert.equal(await analytics.initialize(), false);
    analytics.track('tile_played');
  }
  assert.equal(scripts.length, 0);
  assert.equal(browser.dataLayer, undefined);
});

test('explicit initialization shares one tag and configures each destination once', async t => {
  const { browser, scripts } = mockBrowser(t);
  const { createAnalytics } = await import('@akiplaylab/web-common/analytics');
  const first = createAnalytics({ enabled: true, measurementId: ' G-TEST123 ' });
  const second = createAnalytics({ enabled: true, measurementId: 'G-TEST123' });
  const other = createAnalytics({ enabled: true, measurementId: 'G-OTHER123' });
  const ready = [first.initialize(), first.initialize(), second.initialize(), other.initialize()];
  first.track('too_early');
  assert.equal(scripts.length, 1);
  assert.equal(scripts[0].async, true);
  assert.equal(scripts[0].src, 'https://www.googletagmanager.com/gtag/js?id=G-TEST123');
  scripts[0].onload();
  assert.deepEqual(await Promise.all(ready), [true, true, true, true]);

  browser.navigator.onLine = false;
  first.track('offline');
  browser.navigator.onLine = true;
  second.track('tile_played', { count: 2, send_to: 'G-UNRELATED' });
  const [bootstrap, ...commands] = browser.dataLayer.map(args => Array.from(args));
  assert.equal(bootstrap[0], 'js');
  const config = {
    allow_google_signals: false,
    allow_ad_personalization_signals: false,
    send_page_view: false,
  };
  assert.deepEqual(commands, [
    ['config', 'G-TEST123', config],
    ['event', 'page_view', { send_to: 'G-TEST123' }],
    ['config', 'G-OTHER123', config],
    ['event', 'page_view', { send_to: 'G-OTHER123' }],
    ['event', 'tile_played', { count: 2, send_to: 'G-TEST123' }],
  ]);
  browser.gtag = () => { throw new Error('blocked'); };
  assert.doesNotThrow(() => first.track('blocked'));
});

test('offline initialization avoids loading and a later explicit call can initialize', async t => {
  const { browser, scripts } = mockBrowser(t);
  const { createAnalytics } = await import('@akiplaylab/web-common/analytics');
  const analytics = createAnalytics({ enabled: true, measurementId: 'G-TEST123' });
  browser.navigator.onLine = false;
  assert.equal(await analytics.initialize(), false);
  assert.equal(scripts.length, 0);
  browser.navigator.onLine = true;
  const ready = analytics.initialize();
  browser.navigator.onLine = false;
  scripts[0].onload();
  assert.equal(await ready, false);
  assert.equal(browser.dataLayer.length, 1);
  browser.navigator.onLine = true;
  assert.equal(await analytics.initialize(), true);
  assert.equal(scripts.length, 1);
});

for (const failure of ['error', 'timeout']) {
  test(`tag ${failure} leaves analytics inactive without reinsertion`, async t => {
    const { browser, scripts } = mockBrowser(t);
    t.mock.timers.enable({ apis: ['setTimeout'] });
    browser.setTimeout = setTimeout;
    browser.clearTimeout = clearTimeout;
    const { createAnalytics } = await import('@akiplaylab/web-common/analytics');
    const analytics = createAnalytics({ enabled: true, measurementId: 'G-TEST123' });
    const ready = analytics.initialize();
    if (failure === 'error') scripts[0].onerror();
    else t.mock.timers.tick(5000);
    assert.equal(await ready, false);
    assert.equal(await analytics.initialize(), false);
    analytics.track('tile_played');
    assert.equal(scripts.length, 1);
    assert.equal(scripts[0].removed, true);
    assert.equal(browser.dataLayer.length, 1);
  });
}
