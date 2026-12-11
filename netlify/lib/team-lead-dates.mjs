// The Team Lead report's "day" runs until 4 AM Charlotte time, so a close that
// goes past midnight still lands on that night's report.
export const DAY_ENDS_AT_HOUR = 4;

export function reportDateNow(now = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23',
  }).formatToParts(now).map(part => [part.type, part.value]));
  const date = `${parts.year}-${parts.month}-${parts.day}`;
  return Number(parts.hour) < DAY_ENDS_AT_HOUR ? previousDate(date) : date;
}

export function previousDate(date) {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

// A page may work on today's report, or finish the previous night's if it was
// never submitted. Anything else is refused.
export function resolveReportDate(requested) {
  const today = reportDateNow();
  if (requested === undefined || requested === null || requested === '' || requested === today) {
    return { date: today, today, previous: false };
  }
  if (requested === previousDate(today)) return { date: requested, today, previous: true };
  throw new Error('That report date can no longer be opened');
}
