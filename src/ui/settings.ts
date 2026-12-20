import type { SelectionMode } from '../core/selection';

export interface Settings {
  selection: SelectionMode;
  fixedBranch: string;
  mirror: 'off' | 'on' | 'random';
  rate: 0.5 | 1 | 1.5;
  setLength: number;
  groupMode: boolean; // coach hides results until reveal
  autoSpeak: boolean;
  previewZones: boolean; // preview mode shows zones before Check
}

export const DEFAULT_SETTINGS: Settings = {
  selection: 'shuffled',
  fixedBranch: '',
  mirror: 'off',
  rate: 1,
  setLength: 6,
  groupMode: false,
  autoSpeak: false,
  previewZones: false,
};

export function speak(text: string) {
  const s = typeof window !== 'undefined' ? window.speechSynthesis : undefined;
  if (!s) return false;
  s.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.rate = 0.9;
  s.speak(u);
  return true;
}

export const canSpeak = () => typeof window !== 'undefined' && 'speechSynthesis' in window;
