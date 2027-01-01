import test from 'node:test';
import assert from 'node:assert/strict';
import { createWeatherSound } from '../src/weather.js';

test('切天气不自动开声，显式打开后声景跟随、手动静音后不重开', async () => {
  const gains = [];
  const param = () => ({ value: 0, setTargetAtTime(value) { this.value = value; } });
  class AudioContextStub {
    constructor() { this.sampleRate = 10; this.currentTime = 0; this.state = 'running'; this.destination = {}; }
    createGain() { const node = { gain: param(), connect(target) { return target; } }; gains.push(node); return node; }
    createBuffer(_channels, len) { return { getChannelData: () => new Float32Array(len) }; }
    createBufferSource() { return { connect(target) { return target; }, start() {} }; }
    createBiquadFilter() { return { frequency: param(), connect(target) { return target; } }; }
    createOscillator() { return { frequency: param(), connect(target) { return target; }, start() {} }; }
  }
  const original = globalThis.window;
  globalThis.window = { AudioContext: AudioContextStub };
  try {
    const sound = createWeatherSound();
    assert.equal(await sound.play('rain'), false, '未显式打开时切天气不自动开声');
    assert.equal(sound.on, false);
    assert.equal(await sound.toggle('rain'), true);
    assert.equal(gains[2].gain.value, 0.035);
    sound.retune('snow');
    assert.equal(gains[2].gain.value, 0.022);
    assert.equal(await sound.toggle('snow'), false);
    assert.equal(gains[2].gain.value, 0);
    assert.equal(await sound.play('day'), false);
    assert.equal(sound.muted, true);
    assert.equal(gains[2].gain.value, 0);
  } finally {
    globalThis.window = original;
  }
});

test('移动端天气声：suspended/interrupted 触控解锁、切后台暂停与回前台恢复不破坏静音偏好', async () => {
  const gains = [];
  let ctxInstance = null;
  let resumeCalls = 0;
  let suspendCalls = 0;
  const param = () => ({
    value: 0,
    setTargetAtTime(value) { this.value = value; },
    setValueAtTime(value) { this.value = value; },
    exponentialRampToValueAtTime(value) { this.value = value; },
    linearRampToValueAtTime(value) { this.value = value; },
    cancelScheduledValues() {}
  });
  class MobileAudioContextStub {
    constructor() {
      ctxInstance = this;
      this.sampleRate = 10;
      this.currentTime = 0;
      this.state = 'suspended';
      this.destination = {};
    }
    createGain() { const node = { gain: param(), connect(target) { return target; } }; gains.push(node); return node; }
    createBuffer(_channels, len) { return { getChannelData: () => new Float32Array(len) }; }
    createBufferSource() { return { connect(target) { return target; }, start() {}, stop() {} }; }
    createBiquadFilter() { return { frequency: param(), connect(target) { return target; } }; }
    createOscillator() { return { frequency: param(), connect(target) { return target; }, start() {}, stop() {} }; }
    resume() {
      resumeCalls++;
      // 模拟 iOS pointerdown 首调未立即解锁，二次 click/touchend unlock() 才切回 running
      if (resumeCalls >= 2) {
        this.state = 'running';
        return Promise.resolve();
      }
      return new Promise(() => {});
    }
    suspend() {
      suspendCalls++;
      this.state = 'suspended';
      return Promise.resolve();
    }
  }
  const original = globalThis.window;
  globalThis.window = { AudioContext: MobileAudioContextStub };
  try {
    const sound = createWeatherSound();
    // 1) 未显式打开不自动开声；点天气声 toggle 后 on 立即为 true 且标记 needsUnlock
    assert.equal(await sound.play('rain'), false);
    assert.equal(await sound.toggle('rain'), true);
    assert.equal(sound.on, true);
    assert.equal(sound.needsUnlock, true);
    assert.equal(gains[2].gain.value, 0.035);

    // 2) 同次点击 click/touchend 调用 unlock() 完成解锁
    assert.equal(sound.unlock(), true);
    assert.equal(ctxInstance.state, 'running');
    assert.equal(sound.needsUnlock, false);

    // 3) 手机切后台暂停不改变 muted，回前台自动恢复音量
    sound.setPaused(true);
    assert.equal(suspendCalls, 1);
    assert.equal(sound.muted, false);
    assert.equal(gains[2].gain.value, 0);
    ctxInstance.state = 'interrupted';
    sound.setPaused(false);
    assert.equal(ctxInstance.state, 'running');
    assert.equal(gains[2].gain.value, 0.035);

    // 4) 手动静音后切后台再回来与切天气都保持安静
    assert.equal(await sound.toggle('rain'), false);
    assert.equal(sound.muted, true);
    sound.setPaused(true);
    sound.setPaused(false);
    assert.equal(await sound.play('snow'), false);
    assert.equal(gains[2].gain.value, 0);
    sound.hush();
  } finally {
    globalThis.window = original;
  }
});
