const resumeTimeoutMs = 220;
const clockSampleMs = 60;

export type CancelMode = 'pending' | 'stop';
export type ReleaseReason = 'stop' | 'replace';
export type ScheduleSound = (context: AudioContext, elapsedMs: number) => void;

export interface AudioLifecycleOptions {
  enabled?: () => boolean;
  release: (reason: ReleaseReason) => void;
  createContext?: () => AudioContext;
}

type Recovery = {
  activated: boolean;
  retryResume?: () => void;
  queue: (() => void)[];
};

function createBrowserContext(): AudioContext {
  const browser = globalThis as typeof globalThis & { webkitAudioContext?: typeof AudioContext };
  const Context = browser.AudioContext ?? browser.webkitAudioContext;
  return new Context();
}

async function resume(context: AudioContext, recovery: Recovery): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const attempt = async () => {
    try {
      await context.resume();
      return context.state === 'running';
    } catch {
      return false;
    }
  };

  try {
    const activation = new Promise<boolean>(resolve => {
      recovery.retryResume = () => {
        void attempt().then(ready => {
          if (ready) resolve(true);
        });
      };
    });
    const timeout = new Promise<boolean>(resolve => {
      timer = setTimeout(() => resolve(context.state === 'running'), resumeTimeoutMs);
    });
    return await Promise.race([attempt(), activation, timeout]);
  } finally {
    recovery.retryResume = undefined;
    clearTimeout(timer);
  }
}

export class AudioLifecycle {
  private context?: AudioContext;
  private recovery?: Recovery;
  private checkClock = false;
  private visible = true;
  private generation = 0;

  constructor(private readonly options: AudioLifecycleOptions) {}

  private get available() {
    return this.visible && (this.options.enabled?.() ?? true);
  }

  begin(mode: CancelMode): number {
    this.cancel(mode);
    this.prepare();
    return this.generation;
  }

  cancel(mode: CancelMode): void {
    this.generation++;
    if (this.recovery) this.recovery.queue.length = 0;
    if (mode === 'stop') this.options.release('stop');
  }

  mute(): void {
    this.recovery = undefined;
    this.checkClock = true;
    this.cancel('stop');
  }

  hide(): void {
    if (!this.visible) return;
    this.visible = false;
    this.mute();
  }

  show(): void {
    this.visible = true;
    this.prepare(false);
  }

  bindPageEvents(page: Document = document, view: Window = window): () => void {
    const updateVisibility = () => {
      if (page.visibilityState === 'visible') this.show();
      else this.hide();
    };
    const hide = () => this.hide();

    page.addEventListener('visibilitychange', updateVisibility);
    view.addEventListener('pagehide', hide);
    view.addEventListener('pageshow', updateVisibility);
    updateVisibility();

    return () => {
      page.removeEventListener('visibilitychange', updateVisibility);
      view.removeEventListener('pagehide', hide);
      view.removeEventListener('pageshow', updateVisibility);
    };
  }

  prepare(activated = true): void {
    if (!this.available) return;
    if (this.recovery) {
      if (activated && !this.recovery.activated) {
        this.recovery.activated = true;
        this.recovery.retryResume?.();
      }
      return;
    }

    if (!this.context) {
      if (!activated) return;
      try {
        this.context = this.createContext();
        this.checkClock = false;
      } catch {
        return;
      }
    }

    if (this.context.state === 'running' && !this.checkClock) return;
    const recovery: Recovery = { activated, queue: [] };
    this.recovery = recovery;
    void this.recover(this.context, recovery);
  }

  play(generation: number, maxDelayMs: number, schedule: ScheduleSound): void {
    if (!this.available || generation !== this.generation) return;
    const play = (elapsedMs: number) => {
      const context = this.context;
      if (elapsedMs > maxDelayMs || !this.available || generation !== this.generation ||
          this.recovery || this.checkClock || context?.state !== 'running') return;
      try {
        schedule(context, elapsedMs);
      } catch {}
    };

    if (this.recovery) {
      const requested = performance.now();
      this.recovery.queue.push(() => play(performance.now() - requested));
    } else {
      play(0);
    }
  }

  private createContext() {
    return (this.options.createContext ?? createBrowserContext)();
  }

  private isCurrent(recovery: Recovery) {
    return this.recovery === recovery && this.available;
  }

  private async usable(context: AudioContext, recovery: Recovery) {
    if (context.state === 'closed') return false;
    const needsResume = context.state !== 'running';
    if (needsResume) {
      this.options.release('stop');
      if (!this.isCurrent(recovery) || !await resume(context, recovery)) return false;
    }

    if (!this.isCurrent(recovery) || context.state !== 'running') return false;
    if (!this.checkClock && !needsResume) return true;

    const start = context.currentTime;
    for (let sample = 0; sample < 2; sample++) {
      await new Promise(resolve => setTimeout(resolve, clockSampleMs));
      if (!this.isCurrent(recovery) || context.state !== 'running') return false;
      if (context.currentTime > start) return true;
    }
    return false;
  }

  private replaceContext(previous: AudioContext) {
    this.context = undefined;
    try {
      this.options.release('replace');
    } finally {
      if (previous.state !== 'closed') {
        try {
          void previous.close().catch(() => undefined);
        } catch {}
      }
    }
    return this.context = this.createContext();
  }

  private async recover(previous: AudioContext, recovery: Recovery) {
    let ready = false;
    try {
      const context = previous.state === 'closed' ? this.replaceContext(previous) : previous;
      ready = await this.usable(context, recovery);
      if (!ready && context === previous && this.isCurrent(recovery)) {
        const replacement = this.replaceContext(previous);
        recovery.activated = false;
        ready = await this.usable(replacement, recovery);
      }
      ready = ready && this.isCurrent(recovery);
    } catch {
      ready = false;
    } finally {
      if (this.recovery === recovery) {
        this.recovery = undefined;
        this.checkClock = !ready;
        if (ready) recovery.queue.forEach(play => play());
      }
    }
  }
}
