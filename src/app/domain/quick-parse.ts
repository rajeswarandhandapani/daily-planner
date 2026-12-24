import { addDays, formatDuration } from './logic';
import { CATEGORIES, type CategoryId, MAX_DURATION_MIN, MIN_DURATION_MIN } from './models';

export interface QuickParse {
  title: string;
  date?: string;
  startTime?: string;
  durationMin?: number;
  category?: CategoryId;
  high?: boolean;
}

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const CONNECTORS = new Set(['at', 'on', 'for', 'by']);

function weekdayIndex(word: string): number {
  if (word.length < 3) return -1;
  const short = word === 'tues' ? 'tue' : word === 'thur' || word === 'thurs' ? 'thu' : word;
  return WEEKDAYS.findIndex(d => d === short || d.slice(0, 3) === short);
}

function parseTime(word: string): string | null {
  const twelve = /^(\d{1,2})(?::([0-5]\d))?(am|pm)$/.exec(word);
  if (twelve) {
    const h = Number(twelve[1]);
    if (h < 1 || h > 12) return null;
    const hour = (h % 12) + (twelve[3] === 'pm' ? 12 : 0);
    return `${String(hour).padStart(2, '0')}:${twelve[2] ?? '00'}`;
  }
  const full = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(word);
  return full ? `${full[1].padStart(2, '0')}:${full[2]}` : null;
}

function parseDuration(word: string): number | null {
  const m = /^(?:(\d+(?:\.\d+)?)h)?(?:(\d+)(?:m|min|mins))?$/.exec(word);
  if (!m || (!m[1] && !m[2])) return null;
  const total = Math.round(Number(m[1] ?? 0) * 60 + Number(m[2] ?? 0));
  return total >= MIN_DURATION_MIN && total <= MAX_DURATION_MIN ? total : null;
}

/**
 * Reads shortcuts typed at the END of a task title, e.g. "Dentist Fri 3pm 30m #health !".
 * Only trailing words count, so "Review Friday report" keeps its title untouched.
 * Returns null when there is nothing to pick up.
 */
export function parseQuickTask(raw: string, todayIso: string): QuickParse | null {
  const words = raw.trim().split(/\s+/).filter(Boolean);
  const out: QuickParse = { title: '' };
  let found = false;

  while (words.length > 1) {
    const word = words[words.length - 1].toLowerCase();

    if ((word === '!' || word === '!high') && !out.high) {
      out.high = true;
    } else if (word.length > 2 && word.startsWith('#') && !out.category) {
      const name = word.slice(1);
      const cat = CATEGORIES.find(c => c.id.startsWith(name));
      if (!cat) break;
      out.category = cat.id;
    } else if (!out.date && (word === 'today' || word === 'tomorrow' || word === 'tmr')) {
      out.date = word === 'today' ? todayIso : addDays(todayIso, 1);
    } else if (!out.date && weekdayIndex(word) >= 0) {
      const now = new Date(`${todayIso}T12:00:00`).getDay();
      // A weekday always means the next one: on a Friday, "Fri" is a week away.
      out.date = addDays(todayIso, (weekdayIndex(word) - now + 7) % 7 || 7);
    } else if (!out.startTime && parseTime(word)) {
      out.startTime = parseTime(word)!;
    } else if (!out.durationMin && parseDuration(word)) {
      out.durationMin = parseDuration(word)!;
    } else if (found && CONNECTORS.has(word)) {
      // "Call Sam at 3pm" → drop the leftover "at".
    } else {
      break;
    }
    found = true;
    words.pop();
  }

  if (!found) return null;
  out.title = words.join(' ');
  return out;
}

/** Plain-language summary of what was understood, e.g. "Fri, Nov 27, 15:00, 30m, Health". */
export function describeQuickParse(p: QuickParse): string {
  const parts: string[] = [];
  if (p.date) {
    parts.push(
      new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric' }).format(
        new Date(`${p.date}T12:00:00`),
      ),
    );
  }
  if (p.startTime) parts.push(p.startTime);
  if (p.durationMin) parts.push(formatDuration(p.durationMin));
  if (p.category) parts.push(CATEGORIES.find(c => c.id === p.category)?.label ?? p.category);
  if (p.high) parts.push('High priority');
  return parts.join(', ');
}
