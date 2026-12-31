export const WORLD_CONFIG = {
  BIOME_CYCLE_METERS: 2400,
  CHUNK_LENGTH: 40,
  CHUNK_WIDTH: 148,
  CHUNK_SEG_X: 74,
  CHUNK_SEG_Z: 28,
  NUM_CHUNKS: 9,         // 360m active sliding window
  CHUNKS_BEHIND: 2,      // 80m behind, 280m ahead
  DAY_CYCLE_SECONDS: 155 // 2m 35s continuous Nordic day-night cycle
};

export const BIOMES = [
  { id: 0, name: 'Deep Lowland Spruce Forest', kicker: '0m — Boreal Valley', range: [0, 600] },
  { id: 1, name: 'Birch & Scots Pine Ridge', kicker: '600m — Foothill Ascent', range: [600, 1200] },
  { id: 2, name: 'Windswept Highland Moor', kicker: '1200m — Fjellvidda Plateau', range: [1200, 1800] },
  { id: 3, name: 'Alpine Ridge & Valley Descent', kicker: '1800m — High Crags', range: [1800, 2400] }
];

export const PACES = [
  { name: 'Walk', targetSpeed: 2.8 },
  { name: 'Trot', targetSpeed: 7.8 },
  { name: 'Canter', targetSpeed: 13.8 },
  { name: 'Full Gallop', targetSpeed: 20.4 }
];

export const MAX_SPRINT_SPEED = 27.6;

// Pre-generated static ElevenLabs audio assets served from public/audio/
export const STATIC_AUDIO_MANIFEST = [
  { id: 'hoof_mud', url: '/audio/hoof_mud.mp3', kind: 'sfx', loop: false },
  { id: 'hoof_gravel', url: '/audio/hoof_gravel.mp3', kind: 'sfx', loop: false },
  { id: 'hoof_snow', url: '/audio/hoof_snow.mp3', kind: 'sfx', loop: false },
  { id: 'hoof_water', url: '/audio/hoof_water.mp3', kind: 'sfx', loop: false },
  { id: 'jump_exertion', url: '/audio/jump_exertion.mp3', kind: 'sfx', loop: false },
  { id: 'land_thud', url: '/audio/land_thud.mp3', kind: 'sfx', loop: false },
  { id: 'horse_snort', url: '/audio/horse_snort.mp3', kind: 'sfx', loop: false },
  { id: 'stumble_impact', url: '/audio/stumble_impact.mp3', kind: 'sfx', loop: false },
  { id: 'wolf_howl', url: '/audio/wolf_howl.mp3', kind: 'sfx', loop: false },
  { id: 'wolf_snarl', url: '/audio/wolf_snarl.mp3', kind: 'sfx', loop: false },
  { id: 'amb_spruce', url: '/audio/amb_spruce.mp3', kind: 'ambience', loop: true },
  { id: 'amb_highland', url: '/audio/amb_highland.mp3', kind: 'ambience', loop: true },
  { id: 'amb_night', url: '/audio/amb_night.mp3', kind: 'ambience', loop: true },
  { id: 'music_nordic', url: '/audio/music_nordic.mp3', kind: 'music', loop: true }
];
