// @ts-check
/** Event day + minutes after local midnight -> Date. India has no daylight saving, so a fixed +05:30 is exact. */
export const minutesToDate = (dateStr, mins) =>
  new Date(new Date(`${dateStr}T00:00:00+05:30`).getTime() + mins * 60000);
