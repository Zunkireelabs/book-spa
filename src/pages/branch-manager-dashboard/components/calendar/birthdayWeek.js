import { daysUntilBirthday, formatBirthdayShort } from '../../../../utils/dobInput';

const BIRTHDAY_WEEK_RADIUS = 3; // days either side of the birthday

const shiftIso = (iso, days) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);

// "Birthday this week · 12 Mar" when the booking's date is within 3 days of the guest's birthday, else ''.
export function birthdayWeekLabel(dobIso, bookingDateIso) {
  if (!dobIso || !bookingDateIso) return '';
  for (let k = -BIRTHDAY_WEEK_RADIUS; k <= BIRTHDAY_WEEK_RADIUS; k++) {
    if (daysUntilBirthday(dobIso, shiftIso(bookingDateIso, k)) === 0) return `Birthday this week · ${formatBirthdayShort(dobIso)}`;
  }
  return '';
}
