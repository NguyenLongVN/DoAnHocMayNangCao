type DateValue = Date | string | null | undefined;

const formatter = new Intl.DateTimeFormat('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh', hourCycle: 'h23',
  day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
});

function parts(value: DateValue) {
  if (!value) return null;
  // Date-only and offset-free inputs represent Vietnamese wall time.
  const date = typeof value === 'string' && /^\d{4}-\d\d-\d\d(T\d\d:\d\d(:\d\d(\.\d+)?)?)?$/.test(value)
    ? new Date((value.length === 10 ? value + 'T00:00' : value) + '+07:00') : new Date(value);
  if (!Number.isFinite(date.getTime())) return null;
  const fields = Object.fromEntries(formatter.formatToParts(date).map(part => [part.type, part.value]));
  return {
    date: [fields.day, fields.month, fields.year].join('/'),
    time: fields.hour + ':' + fields.minute,
    key: [fields.year, fields.month, fields.day].join('-'),
  };
}

export function formatVietnamDateTime(value: DateValue) {
  const result = parts(value);
  return result ? result.date + ' ' + result.time : '—';
}

export const formatVietnamDate = (value: DateValue) => parts(value)?.date ?? '—';
export const formatVietnamTime = (value: DateValue) => parts(value)?.time ?? '—';
export const vietnamDateKey = (value: DateValue) => parts(value)?.key ?? '';

export function toDatetimeLocalValue(value: DateValue) {
  const result = parts(value);
  return result ? result.key + 'T' + result.time : '';
}

export const vietnamInputToIso = (value: string) => new Date(value + '+07:00').toISOString();
