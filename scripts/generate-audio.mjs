import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.resolve(__dirname, '../public/audio');

const API_KEY = process.env.ELEVENLABS_API_KEY;
const SFX_ENDPOINT = 'https://api.elevenlabs.io/v1/sound-generation';
const MUSIC_ENDPOINT = 'https://api.elevenlabs.io/v1/music';

const AUDIO_MANIFEST = [
  {
    id: 'hoof_mud',
    kind: 'sfx',
    duration: 0.6,
    influence: 0.65,
    loop: false,
    prompt: 'Single crisp horse hoof step impact in wet forest mud and damp moss, close punchy foley transient, dry'
  },
  {
    id: 'hoof_gravel',
    kind: 'sfx',
    duration: 0.6,
    influence: 0.65,
    loop: false,
    prompt: 'Single crisp horse hoof strike on packed dirt and mountain gravel trail, sharp natural foley impact'
  },
  {
    id: 'hoof_snow',
    kind: 'sfx',
    duration: 0.6,
    influence: 0.65,
    loop: false,
    prompt: 'Single crisp horse hoof crunching into packed alpine snow, clean winter foley impact'
  },
  {
    id: 'hoof_water',
    kind: 'sfx',
    duration: 0.7,
    influence: 0.65,
    loop: false,
    prompt: 'Single crisp horse hoof splashing through a shallow rain puddle on a forest path, clean water splash foley'
  },
  {
    id: 'jump_exertion',
    kind: 'sfx',
    duration: 0.85,
    influence: 0.55,
    loop: false,
    prompt: 'Horse muscular leap whoosh with leather saddle creak exertion, short crisp outdoor foley'
  },
  {
    id: 'land_thud',
    kind: 'sfx',
    duration: 0.9,
    influence: 0.65,
    loop: false,
    prompt: 'Heavy four-hoof horse landing thud on dirt trail after jumping, deep weighty impact and saddle leather'
  },
  {
    id: 'horse_snort',
    kind: 'sfx',
    duration: 1.3,
    influence: 0.6,
    loop: false,
    prompt: 'Spirited horse snort and deep exhale breath while galloping outdoors, realistic close equine foley'
  },
  {
    id: 'stumble_impact',
    kind: 'sfx',
    duration: 1.1,
    influence: 0.6,
    loop: false,
    prompt: 'Horse brush and stumble against wooden log with startled equine breath and leather tack rattle'
  },
  {
    id: 'amb_spruce',
    kind: 'sfx',
    duration: 10.0,
    influence: 0.5,
    loop: true,
    prompt: 'Seamless ambient breeze rustling softly through dense Norwegian spruce forest canopy, quiet boreal woods'
  },
  {
    id: 'amb_highland',
    kind: 'sfx',
    duration: 10.0,
    influence: 0.5,
    loop: true,
    prompt: 'Seamless cold sweeping Nordic wind gusts blowing across open highland moor and mountain ridge'
  },
  {
    id: 'amb_night',
    kind: 'sfx',
    duration: 10.0,
    influence: 0.5,
    loop: true,
    prompt: 'Seamless quiet nocturnal Norwegian wilderness night air, subtle boreal breeze and distant owl'
  },
  {
    id: 'wolf_howl',
    kind: 'sfx',
    duration: 2.8,
    influence: 0.65,
    loop: false,
    prompt: 'Haunting wild Nordic timber wolf pack howl echoing across a dark mountain spruce forest at dusk, cinematic wildlife'
  },
  {
    id: 'wolf_snarl',
    kind: 'sfx',
    duration: 1.5,
    influence: 0.65,
    loop: false,
    prompt: 'Fierce wild wolf snarl, deep growl and hunting pant while sprinting outdoors, close realistic wildlife foley'
  },
  {
    id: 'music_nordic',
    kind: 'music',
    lengthMs: 35000,
    prompt: 'Atmospheric Nordic folk cinematic instrumental music for horseback riding through rugged Norwegian mountains, moody Hardanger fiddle, deep resonant cello drones, subtle rhythmic frame drum pulse, evocative Scandinavian wilderness'
  }
];

async function fileExists(p) {
  try {
    const st = await fs.stat(p);
    return st.size > 512;
  } catch {
    return false;
  }
}

async function generateAsset(item, force = false) {
  const targetPath = path.join(OUT_DIR, `${item.id}.mp3`);
  if (!force && (await fileExists(targetPath))) {
    console.log(`[skip] ${item.id}.mp3 already exists`);
    return;
  }

  const headers = {
    'xi-api-key': API_KEY,
    'Content-Type': 'application/json'
  };

  let buffer = null;

  if (item.kind === 'music') {
    console.log(`[gen] Generating music ${item.id}.mp3 via ElevenLabs Music API...`);
    const res = await fetch(MUSIC_ENDPOINT, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        prompt: item.prompt,
        music_length_ms: item.lengthMs,
        force_instrumental: true
      })
    });

    if (res.ok) {
      buffer = Buffer.from(await res.arrayBuffer());
    } else {
      const errText = await res.text();
      console.warn(`[warn] Music endpoint returned HTTP ${res.status} (${errText.slice(0, 120)}). Falling back to loopable sound-generation...`);
      const fb = await fetch(SFX_ENDPOINT, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          text: 'Seamless Nordic Hardanger fiddle and deep cello drone folk music loop with soft frame drum',
          duration_seconds: 20.0,
          prompt_influence: 0.5,
          loop: true
        })
      });
      if (!fb.ok) {
        throw new Error(`Fallback music generation failed: HTTP ${fb.status} ${await fb.text()}`);
      }
      buffer = Buffer.from(await fb.arrayBuffer());
    }
  } else {
    console.log(`[gen] Generating SFX ${item.id}.mp3...`);
    const body = {
      text: item.prompt,
      duration_seconds: item.duration,
      prompt_influence: item.influence
    };
    if (item.loop) body.loop = true;

    const res = await fetch(SFX_ENDPOINT, {
      method: 'POST',
      headers,
      body: JSON.stringify(body)
    });
    if (!res.ok) {
      throw new Error(`SFX generation failed for ${item.id}: HTTP ${res.status} ${await res.text()}`);
    }
    buffer = Buffer.from(await res.arrayBuffer());
  }

  await fs.writeFile(targetPath, buffer);
  console.log(`[ok] Saved ${item.id}.mp3 (${(buffer.length / 1024).toFixed(1)} KB)`);
}

async function main() {
  if (!API_KEY) {
    console.error('Missing ELEVENLABS_API_KEY environment variable.');
    process.exit(1);
  }

  const force = process.argv.includes('--force');
  await fs.mkdir(OUT_DIR, { recursive: true });

  const queue = [...AUDIO_MANIFEST];
  const worker = async () => {
    while (queue.length > 0) {
      const item = queue.shift();
      await generateAsset(item, force);
    }
  };

  // Run max 2 concurrent requests to respect ElevenLabs concurrency limits
  await Promise.all([worker(), worker()]);
  console.log('All static audio assets saved in public/audio/');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
