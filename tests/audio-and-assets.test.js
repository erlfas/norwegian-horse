import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { STATIC_AUDIO_MANIFEST } from '../src/config.js';
import { NordicAudioEngine } from '../src/audio/NordicAudioEngine.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

describe('Static Audio Assets, Onset Synchronization & Client Security', () => {
  it('verifies all 14 static MP3 sound effects, ambiences, and Nordic music tracks exist in public/audio/ with valid MP3 headers', async () => {
    assert.equal(STATIC_AUDIO_MANIFEST.length, 14);

    for (const item of STATIC_AUDIO_MANIFEST) {
      const relPath = item.url.replace(/^\//, '');
      const fullPath = path.join(ROOT, 'public', relPath);
      const stat = await fs.stat(fullPath);
      assert.ok(stat.size > 5000, `Audio asset ${item.id} (${fullPath}) is unexpectedly small: ${stat.size} bytes`);

      const handle = await fs.open(fullPath, 'r');
      const header = Buffer.alloc(4);
      await handle.read(header, 0, 4, 0);
      await handle.close();

      // Valid MP3 starts either with 'ID3' tag or MPEG audio frame sync (0xFF 0xFB / 0xFF 0xF3 / 0xFF 0xFA / 0xFF 0xE3)
      const isId3 = header[0] === 0x49 && header[1] === 0x44 && header[2] === 0x33;
      const isMpegSync = header[0] === 0xff && (header[1] & 0xe0) === 0xe0;
      assert.ok(isId3 || isMpegSync, `Invalid MP3 header bytes in ${item.url}`);
    }
  });

  it('accurately detects transient onset offset to strip leading MP3 silence for sample-accurate 4-beat hoofbeats', () => {
    // Prevent background fetch warning in Node test environment
    const origFetch = globalThis.fetch;
    globalThis.fetch = async () => ({ ok: false });
    try {
      const engine = new NordicAudioEngine();
      const sampleRate = 44100;
      const samples = new Float32Array(sampleRate * 0.5);

      // Inject 85ms of near-silence followed by a sharp hoofbeat transient at 0.085s
      const transientIdx = Math.floor(0.085 * sampleRate);
      for (let i = transientIdx; i < transientIdx + 800; i++) {
        samples[i] = 0.85 * Math.exp(-(i - transientIdx) / 200);
      }

      const fakeAudioBuffer = {
        sampleRate,
        getChannelData: () => samples
      };

      const onsetSec = engine._detectTransientOnset(fakeAudioBuffer);
      // Expected: ~0.085s minus 4ms pre-roll = ~0.081s
      assert.ok(
        Math.abs(onsetSec - 0.081) < 0.003,
        `Expected transient onset around 0.081s, got ${onsetSec}s`
      );
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('ensures zero API keys or secret tokens exist anywhere in client-deployed source files', async () => {
    const filesToScan = [
      path.join(ROOT, 'index.html'),
      path.join(ROOT, 'netlify.toml'),
      path.join(ROOT, 'vite.config.js')
    ];

    async function collectSrc(dir) {
      const entries = await fs.readdir(dir, { withFileTypes: true });
      for (const e of entries) {
        const full = path.join(dir, e.name);
        if (e.isDirectory()) await collectSrc(full);
        else if (e.name.endsWith('.js') || e.name.endsWith('.css')) filesToScan.push(full);
      }
    }
    await collectSrc(path.join(ROOT, 'src'));

    for (const file of filesToScan) {
      const text = await fs.readFile(file, 'utf8');
      assert.doesNotMatch(text, /xi-api-key/i, `Client file ${file} must not contain xi-api-key header`);
      assert.doesNotMatch(text, /sk_[a-f0-9]{24,}/i, `Client file ${file} must not contain hardcoded ElevenLabs sk_ key`);
      assert.doesNotMatch(text, /api\.elevenlabs\.io/i, `Client file ${file} must use static audio, not live API calls`);
    }
  });
});
