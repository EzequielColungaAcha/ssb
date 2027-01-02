declare const __SSB_MEASURE__: boolean;

export const SSB_MEASURE =
  typeof __SSB_MEASURE__ !== 'undefined' && __SSB_MEASURE__ === true;

export function installMeasureCounters(): void {
  if (!SSB_MEASURE || typeof window === 'undefined') return;
  window.posCommits = window.posCommits || 0;
  window.cardCommits = window.cardCommits || 0;
}

export function countPosCommit(): void {
  if (!SSB_MEASURE || typeof window === 'undefined') return;
  window.posCommits = (window.posCommits || 0) + 1;
}

export function countCardCommit(): void {
  if (!SSB_MEASURE || typeof window === 'undefined') return;
  window.cardCommits = (window.cardCommits || 0) + 1;
}

declare global {
  interface Window {
    posCommits?: number;
    cardCommits?: number;
  }
}
