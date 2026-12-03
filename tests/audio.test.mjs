import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { AudioLifecycle } from '../dist/index.js';

class Context {
  state = 'running';
  stalled = false;
  resumeCalls = 0;
  closeCalls = 0;

  get currentTime() { return this.stalled ? 0 : performance.now() / 1000; }

  recover = async () => { this.state = 'running'; };

  resume() {
    this.resumeCalls++;
    return this.recover();
  }

  async close() {
    this.closeCalls++;
    this.state = 'closed';
  }
}

function setup() {
  const contexts = [];
  const releases = [];
  const played = [];
  let enabled = true;
  const audio = new AudioLifecycle({
    enabled: () => enabled,
    release: reason => releases.push(reason),
    createContext: () => {
      const context = new Context();
      contexts.push(context);
      return context;
    },
  });
  return {
    audio, contexts, releases, played,
    get first() { return contexts[0]; },
    play(answer, maxDelay = 1000) {
      audio.play(answer, maxDelay, context => played.push(context));
    },
    mute() {
      enabled = false;
      audio.mute();
    },
    unmute() {
      enabled = true;
      audio.prepare();
    },
  };
}

async function until(condition) {
  const deadline = performance.now() + 1500;
  while (!condition()) {
    assert.ok(performance.now() < deadline, 'Timed out waiting for audio recovery');
    await delay(10);
  }
}

test('first operation plays immediately and healthy contexts are reused', () => {
  const sound = setup();
  sound.audio.show();
  assert.equal(sound.contexts.length, 0);
  sound.play(sound.audio.begin('pending'));
  sound.play(sound.audio.begin('pending'));
  assert.deepEqual(sound.played, [sound.first, sound.first]);
  assert.equal(sound.first.resumeCalls, 0);
});

test('an interrupted context waits for resume and coalesces recovery', async () => {
  const sound = setup();
  sound.audio.begin('pending');
  sound.first.state = 'interrupted';
  let finish;
  sound.first.recover = () => new Promise(resolve => {
    finish = () => { sound.first.state = 'running'; resolve(); };
  });
  sound.play(sound.audio.begin('pending'));
  sound.play(sound.audio.begin('pending'));
  assert.equal(sound.first.resumeCalls, 1);
  assert.deepEqual(sound.played, []);
  finish();
  await until(() => sound.played.length);
  assert.deepEqual(sound.played, [sound.first]);
  assert.equal(sound.contexts.length, 1);
});

for (const state of ['closed', 'rejected resume', 'pending resume']) {
  test(`replaces an audio context after ${state}`, async () => {
    const sound = setup();
    sound.audio.begin('pending');
    sound.first.state = state === 'closed' ? 'closed' : 'suspended';
    sound.first.recover = state === 'rejected resume'
      ? async () => { throw new Error('failed to resume'); }
      : () => new Promise(() => {});
    sound.play(sound.audio.begin('pending'));
    await until(() => sound.played.length);
    assert.deepEqual(sound.played, [sound.contexts[1]]);
    assert.equal(sound.contexts.length, 2);
    assert.equal(sound.first.closeCalls, state === 'closed' ? 0 : 1);
    assert.equal(sound.releases.filter(reason => reason === 'replace').length, 1);
  });
}

test('checks a stalled running clock after return and discards expired audio', async () => {
  const sound = setup();
  const previous = sound.audio.begin('pending');
  sound.audio.hide();
  sound.first.stalled = true;
  sound.play(previous);
  sound.audio.show();
  sound.audio.show();
  const answer = sound.audio.begin('pending');
  sound.play(answer, 32);
  assert.equal(sound.contexts.length, 1);
  await until(() => sound.contexts.length === 2);
  assert.deepEqual(sound.played, []);
  sound.play(answer);
  await until(() => sound.played.length);
  assert.deepEqual(sound.played, [sound.contexts[1]]);
  assert.equal(sound.first.closeCalls, 1);
});

test('does not replace a running clock that advances on the second observation', async () => {
  const sound = setup();
  sound.audio.begin('pending');
  sound.audio.hide();
  let observations = 0;
  Object.defineProperty(sound.first, 'currentTime', {
    get: () => ++observations >= 3 ? 1 : 0,
  });
  sound.audio.show();
  sound.play(sound.audio.begin('pending'));
  await until(() => sound.played.length);
  assert.equal(observations, 3);
  assert.deepEqual(sound.played, [sound.first]);
  assert.equal(sound.contexts.length, 1);
});

test('a foreground resume can be retried in the next user activation', async () => {
  const sound = setup();
  sound.audio.begin('pending');
  sound.audio.hide();
  sound.first.state = 'suspended';
  sound.first.recover = () => {
    if (sound.first.resumeCalls === 1) return new Promise(() => {});
    sound.first.state = 'running';
    return Promise.resolve();
  };
  sound.audio.show();
  sound.play(sound.audio.begin('pending'));
  sound.audio.prepare();
  await until(() => sound.played.length);
  assert.deepEqual(sound.played, [sound.first]);
  assert.equal(sound.first.resumeCalls, 2);
  assert.equal(sound.contexts.length, 1);
});

test('muting and leaving the page discard active and deferred sound', async () => {
  const sound = setup();
  sound.audio.begin('pending');
  sound.first.state = 'suspended';
  let finish;
  sound.first.recover = () => new Promise(resolve => {
    finish = () => { sound.first.state = 'running'; resolve(); };
  });
  const oldAnswer = sound.audio.begin('pending');
  sound.play(oldAnswer);
  sound.mute();
  sound.audio.hide();
  sound.audio.show();
  assert.equal(sound.first.resumeCalls, 1);
  finish();
  await delay(0);
  sound.play(oldAnswer);
  assert.deepEqual(sound.played, []);
  sound.unmute();
  sound.play(oldAnswer);
  sound.play(sound.audio.begin('pending'));
  await until(() => sound.played.length);
  assert.deepEqual(sound.played, [sound.first]);
  assert.equal(sound.contexts.length, 1);
});

test('recovery plays all cues in order for the current operation', async () => {
  const sound = setup();
  sound.audio.begin('pending');
  sound.first.state = 'suspended';
  const answer = sound.audio.begin('pending');
  for (const cue of ['discard', 'draw', 'win']) {
    sound.audio.play(answer, 1000, () => sound.played.push(cue));
  }
  await until(() => sound.played.length === 3);
  assert.deepEqual(sound.played, ['discard', 'draw', 'win']);
});

test('cancel discards deferred cues without cutting off healthy tones', async () => {
  const sound = setup();
  sound.play(sound.audio.begin('pending'));
  sound.audio.cancel('pending');
  assert.deepEqual(sound.releases, []);

  sound.first.state = 'suspended';
  const previous = sound.audio.begin('pending');
  sound.play(previous);
  sound.audio.cancel('pending');
  sound.play(previous);
  sound.play(sound.audio.begin('pending'));
  await until(() => sound.played.length === 2);
  assert.deepEqual(sound.played, [sound.first, sound.first]);
});

test('stop cancels the generation and asks the app to stop active sounds', () => {
  const sound = setup();
  const previous = sound.audio.begin('pending');
  sound.play(previous);
  const current = sound.audio.begin('stop');
  sound.play(previous);
  sound.play(current);
  sound.audio.cancel('stop');
  sound.play(current);
  assert.deepEqual(sound.played, [sound.first, sound.first]);
  assert.deepEqual(sound.releases, ['stop', 'stop']);
});

test('page events invalidate pending audio and all listeners can be removed', async () => {
  const sound = setup();
  const page = Object.assign(new EventTarget(), { visibilityState: 'hidden' });
  const view = new EventTarget();
  const unbind = sound.audio.bindPageEvents(page, view);
  sound.play(sound.audio.begin('pending'));
  assert.equal(sound.contexts.length, 0);

  page.visibilityState = 'visible';
  page.dispatchEvent(new Event('visibilitychange'));
  sound.play(sound.audio.begin('pending'));
  assert.deepEqual(sound.played, [sound.first]);

  sound.first.state = 'suspended';
  const pending = sound.audio.begin('pending');
  sound.play(pending);
  view.dispatchEvent(new Event('pagehide'));
  view.dispatchEvent(new Event('pageshow'));
  sound.play(pending);
  sound.play(sound.audio.begin('pending'));
  await until(() => sound.played.length === 2);

  unbind();
  const releases = sound.releases.length;
  page.visibilityState = 'hidden';
  page.dispatchEvent(new Event('visibilitychange'));
  view.dispatchEvent(new Event('pagehide'));
  view.dispatchEvent(new Event('pageshow'));
  sound.play(sound.audio.begin('pending'));
  assert.equal(sound.releases.length, releases);
  assert.deepEqual(sound.played, [sound.first, sound.first, sound.first]);
});

test('the default factory supports webkitAudioContext and is lazy', t => {
  const factory = t.mock.fn(Context);
  Object.defineProperty(globalThis, 'webkitAudioContext', { configurable: true, value: factory });
  t.after(() => delete globalThis.webkitAudioContext);
  const audio = new AudioLifecycle({ release() {} });
  audio.show();
  assert.equal(factory.mock.callCount(), 0);
  audio.prepare();
  assert.equal(factory.mock.callCount(), 1);
});
