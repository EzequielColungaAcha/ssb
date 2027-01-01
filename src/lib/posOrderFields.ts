export function capitalizeCustomerName(value: string): string {
  return value.replace(
    /(^|[\s-])(\S)/g,
    (_match, separator: string, letter: string) =>
      separator + letter.toLocaleUpperCase('es-AR')
  );
}

export function formatScheduledTimeInput(value: string): string {
  let digits = value.replace(/[^0-9]/g, '');
  if (digits.length > 4) digits = digits.slice(0, 4);

  let formatted = digits;
  if (digits.length > 2) {
    formatted = digits.slice(0, 2) + ':' + digits.slice(2);
  }

  if (digits.length >= 2) {
    let hours = parseInt(digits.slice(0, 2), 10);
    if (hours > 23) hours = 23;
    const hoursStr = hours.toString().padStart(2, '0');

    if (digits.length > 2) {
      let minutes = parseInt(digits.slice(2), 10);
      if (digits.length === 4 && minutes > 59) minutes = 59;
      const minutesStr = minutes.toString().padStart(digits.length - 2, '0');
      formatted = hoursStr + ':' + minutesStr;
    } else {
      formatted = hoursStr;
    }
  }

  return formatted;
}

export function isValidScheduledTime(time: string): boolean {
  if (!time) return true;
  const match = time.match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return false;
  const hours = parseInt(match[1], 10);
  const minutes = parseInt(match[2], 10);
  return hours >= 0 && hours <= 23 && minutes >= 0 && minutes <= 59;
}
