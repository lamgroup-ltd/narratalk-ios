// In-app notification tones. A small family of warm "bloop" sounds played on chat events
// (receive, send, photo, voice, group, reaction). Uses expo-audio (already a native dependency)
// with bundled .m4a assets, so it is OTA-safe. Sound is best-effort: any failure is swallowed so
// it can never break a send or receive.
import { createAudioPlayer, type AudioPlayer } from 'expo-audio';

export type ToneName =
  | 'new_message'
  | 'message_sent'
  | 'photo_shared'
  | 'voice_message'
  | 'group_event'
  | 'reaction';

// Static requires so Metro bundles the assets into the (OTA-updatable) bundle.
const SOURCES: Record<ToneName, number> = {
  new_message: require('../../assets/tones/01_new_message.m4a'),
  message_sent: require('../../assets/tones/02_message_sent.m4a'),
  photo_shared: require('../../assets/tones/03_photo_shared.m4a'),
  voice_message: require('../../assets/tones/04_voice_message.m4a'),
  group_event: require('../../assets/tones/05_group_event.m4a'),
  reaction: require('../../assets/tones/06_reaction.m4a'),
};

// One cached player per tone (created lazily on first play, then restarted on repeat).
const players: Partial<Record<ToneName, AudioPlayer>> = {};
let enabled = true;

/** Master switch, so a future "message sounds" setting can mute these without code changes. */
export function setTonesEnabled(value: boolean): void {
  enabled = value;
}

/**
 * Play a tone once. Reuses a cached player per tone and restarts it from the top so rapid repeats
 * re-trigger. Best-effort: a missing asset or an audio-session hiccup is swallowed (sound is never
 * allowed to break the surrounding send/receive flow).
 */
export function playTone(name: ToneName): void {
  if (!enabled) return;
  try {
    let p = players[name];
    if (!p) {
      p = createAudioPlayer(SOURCES[name]);
      players[name] = p;
    }
    void p.seekTo(0);
    p.play();
  } catch {
    // non-critical
  }
}
