export interface AnalyticsOptions {
  measurementId?: string;
  enabled: boolean;
}

export type AnalyticsParameters = Readonly<Record<string, string | number | boolean>>;

export interface Analytics {
  initialize(): Promise<boolean>;
  track(name: string, parameters?: AnalyticsParameters): void;
}

type GoogleTagWindow = Window & {
  dataLayer?: unknown[];
  gtag?: (...args: unknown[]) => void;
};

interface GoogleTag {
  loaded: Promise<boolean>;
  configuredIds: Set<string>;
}

const tags = new WeakMap<GoogleTagWindow, GoogleTag>();
const tagLoadTimeoutMs = 5000;

function isOffline(browser: Window): boolean {
  return browser.navigator.onLine === false;
}

function getTag(browser: GoogleTagWindow, measurementId: string): GoogleTag {
  const existing = tags.get(browser);
  if (existing) return existing;

  const loaded = new Promise<boolean>(resolve => {
    const dataLayer = browser.dataLayer ??= [];
    browser.gtag ??= function () {
      dataLayer.push(arguments);
    };
    browser.gtag('js', new Date());

    const script = browser.document.createElement('script');
    script.async = true;
    script.src = `https://www.googletagmanager.com/gtag/js?id=${measurementId}`;

    const finish = (success: boolean) => {
      browser.clearTimeout(timeout);
      script.onload = null;
      script.onerror = null;
      if (!success) script.remove();
      resolve(success);
    };
    const timeout = browser.setTimeout(() => finish(false), tagLoadTimeoutMs);
    script.onload = () => finish(true);
    script.onerror = () => finish(false);
    try {
      browser.document.head.appendChild(script);
    } catch {
      finish(false);
    }
  }).catch(() => false);

  const tag: GoogleTag = { loaded, configuredIds: new Set() };
  tags.set(browser, tag);
  return tag;
}

export function createAnalytics({ measurementId, enabled }: AnalyticsOptions): Analytics {
  const id = measurementId?.trim();
  let initializedBrowser: GoogleTagWindow | undefined;

  return {
    async initialize() {
      if (!enabled || !id || !/^G-[A-Z0-9]+$/.test(id) || typeof window === 'undefined') {
        return false;
      }

      const browser: GoogleTagWindow = window;
      try {
        if (isOffline(browser)) return false;
        const tag = getTag(browser, id);
        if (!await tag.loaded || isOffline(browser) || !browser.gtag) return false;

        if (!tag.configuredIds.has(id)) {
          browser.gtag('config', id, {
            allow_google_signals: false,
            allow_ad_personalization_signals: false,
            send_page_view: false,
          });
          tag.configuredIds.add(id);
          browser.gtag('event', 'page_view', { send_to: id });
        }
        initializedBrowser = browser;
        return true;
      } catch {
        return false;
      }
    },

    track(name, parameters) {
      const browser = initializedBrowser;
      if (!browser || isOffline(browser)) return;

      try {
        browser.gtag?.('event', name, { ...parameters, send_to: id });
      } catch {}
    },
  };
}
