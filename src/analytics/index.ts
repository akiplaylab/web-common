export interface AnalyticsOptions {
  measurementId?: string;
  enabled: boolean;
}

export type AnalyticsParameters = Readonly<Record<string, string | number | boolean>>;

export interface Analytics {
  initialize(): Promise<boolean>;
  setEnabled(enabled: boolean): void;
  track(name: string, parameters?: AnalyticsParameters): void;
}

type GoogleTagWindow = Window & {
  dataLayer?: unknown[];
  gtag?: (...args: unknown[]) => void;
} & Partial<Record<`ga-disable-${string}`, boolean>>;

interface Destination {
  disabled: boolean;
  generation: number;
  resume: boolean;
  configured: boolean;
}

const tags = new WeakMap<GoogleTagWindow, Promise<boolean>>();
const destinations = new WeakMap<GoogleTagWindow, Map<string, Destination>>();
const tagLoadTimeoutMs = 5000;

function isOffline(browser: Window): boolean {
  return browser.navigator.onLine === false;
}

function getDestination(browser: GoogleTagWindow, id: string): Destination {
  let byId = destinations.get(browser);
  if (!byId) destinations.set(browser, byId = new Map());
  let destination = byId.get(id);
  if (!destination) {
    destination = { disabled: false, generation: 0, resume: false, configured: false };
    byId.set(id, destination);
  }
  return destination;
}

function getTag(browser: GoogleTagWindow, measurementId: string): Promise<boolean> {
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

  tags.set(browser, loaded);
  return loaded;
}

export function createAnalytics({ measurementId, enabled }: AnalyticsOptions): Analytics {
  const id = measurementId?.trim();
  const disableKey = id && /^G-[A-Z0-9]+$/.test(id) ? `ga-disable-${id}` as const : undefined;
  let initializedBrowser: GoogleTagWindow | undefined;

  const analytics: Analytics = {
    async initialize() {
      if (!enabled || !id || !disableKey || typeof window === 'undefined') {
        return false;
      }

      const browser = window as Window as GoogleTagWindow;
      try {
        const destination = getDestination(browser, id);
        if (destination.disabled || isOffline(browser)) return false;
        const generation = destination.generation;
        if (!await getTag(browser, id) || !enabled || destination.generation !== generation ||
            isOffline(browser) || !browser.gtag) return false;

        if (destination.resume) {
          browser[disableKey] = false;
          destination.resume = false;
        }
        if (!destination.configured) {
          browser.gtag('config', id, {
            allow_google_signals: false,
            allow_ad_personalization_signals: false,
            send_page_view: false,
          });
          destination.configured = true;
          browser.addEventListener('offline', () => {
            destination.generation++;
            destination.resume = true;
            browser[disableKey] = true;
          });
          browser.gtag('event', 'page_view', { send_to: id });
        }
        initializedBrowser = browser;
        return true;
      } catch {
        return false;
      }
    },

    setEnabled(nextEnabled) {
      if (enabled === nextEnabled) return;
      enabled = nextEnabled;
      if (!id || !disableKey || typeof window === 'undefined') return;

      const browser = window as Window as GoogleTagWindow;
      const destination = getDestination(browser, id);
      destination.disabled = !enabled;
      if (enabled) {
        destination.resume = true;
        void analytics.initialize();
      } else {
        initializedBrowser = undefined;
        destination.generation++;
        try {
          browser[disableKey] = true;
        } catch {}
      }
    },

    track(name, parameters) {
      const browser = initializedBrowser;
      if (!enabled || !browser || !id || !disableKey) return;

      try {
        if (getDestination(browser, id).disabled || browser[disableKey] || isOffline(browser)) return;
        browser.gtag?.('event', name, { ...parameters, send_to: id });
      } catch {}
    },
  };
  return analytics;
}
