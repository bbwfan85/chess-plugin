import { DEFAULT_CLOCK_SECONDS } from '../constants';

export function parseClock(text: string): number | null {
  const trimmed = text.trim();
  if (!/^\d+(?::\d{1,2}){0,2}(?:\.\d+)?$/.test(trimmed)) return null;
  return trimmed.split(':').reduce((total, part) => total * 60 + Number(part), 0);
}

/** Seconds each side starts with, from the first period of a TimeControl tag. */
export function initialClock(timeControl: string | undefined): number {
  const firstPeriod = (timeControl ?? '').split(':')[0].trim();
  const match = /^(?:\d+\/|\*)?(\d+)(?:\+\d+)?$/.exec(firstPeriod);
  return (match && Number(match[1])) || DEFAULT_CLOCK_SECONDS;
}
