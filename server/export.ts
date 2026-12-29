import { addDays, type Contract } from './service.js';

export function toCsv(list: Contract[]) {
  const cols = ['vendor_name', 'contract_name', 'contract_value', 'currency', 'billing_frequency', 'annual_value', 'start_date', 'end_date', 'renewal_date', 'notice_period_days', 'cancel_by', 'auto_renewal', 'owner', 'renewal_status'] as const;
  const cell = (v: unknown) => {
    let s = String(v ?? '');
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // stop spreadsheet formula injection
    return `"${s.replace(/"/g, '""')}"`;
  };
  return [cols.join(','), ...list.map((c) => cols.map((k) => cell(c[k])).join(','))].join('\r\n');
}

/** A calendar feed: Google Calendar / Outlook subscribe once and stay updated. */
export function toIcs(workspace: string, list: Contract[]) {
  const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/[,;]/g, '\\$&').replace(/\r?\n/g, '\\n');
  const day = (d: string) => d.replaceAll('-', '');
  const stamp = new Date().toISOString().replace(/[-:]|\.\d+/g, '');
  const event = (uid: string, date: string, summary: string, description: string) => [
    'BEGIN:VEVENT', `UID:${uid}@renewalradar`, `DTSTAMP:${stamp}`,
    `DTSTART;VALUE=DATE:${day(date)}`, `DTEND;VALUE=DATE:${day(addDays(date, 1))}`,
    `SUMMARY:${esc(summary)}`, `DESCRIPTION:${esc(description)}`,
    'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${esc(summary)}`, 'TRIGGER:-P7D', 'END:VALARM',
    'END:VEVENT',
  ];
  const events = list
    .filter((c) => c.urgency !== 'closed')
    .flatMap((c) => {
      const about = `${c.contract_name} | ${c.currency} ${c.contract_value} (${c.billing_frequency}) | Owner: ${c.owner ?? 'unassigned'}`;
      return [
        ...event(`${c.id}-cancel`, c.cancel_by, `Last day to cancel: ${c.vendor_name}`, about),
        ...event(`${c.id}-renew`, c.renewal_date, `${c.auto_renewal ? 'Auto-renews' : 'Expires'}: ${c.vendor_name}`, about),
      ];
    });
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//RenewalRadar//EN', `X-WR-CALNAME:${esc(`${workspace} renewals`)}`, ...events, 'END:VCALENDAR', ''].join('\r\n');
}
