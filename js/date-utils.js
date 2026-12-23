(function (global) {
  const MONTHS = {
    enero: 0, febrero: 1, marzo: 2, abril: 3, mayo: 4, junio: 5,
    julio: 6, agosto: 7, septiembre: 8, octubre: 9, noviembre: 10, diciembre: 11
  };

  function monthDateString(year, month, day) {
    const date = new Date(year, month, day);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  }

  function currentDateTimeInBogota(now = new Date()) {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Bogota',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23'
    }).formatToParts(now);
    const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
    return {
      date: `${values.year}-${values.month}-${values.day}`,
      time: `${values.hour}:${values.minute}`
    };
  }

  function currentDateInBogota() {
    return currentDateTimeInBogota().date;
  }

  function formatTimeForDisplay(value) {
    const match = String(value || '').match(/^(\d{1,2}):(\d{2})/);
    if (!match) return String(value || '');
    const hour = Number(match[1]);
    const suffix = hour >= 12 ? 'PM' : 'AM';
    return `${hour % 12 || 12}:${match[2]} ${suffix}`;
  }

  function timeToInput(value) {
    const match = String(value || '').match(/^(\d{1,2}):(\d{2})\s*(AM|PM)?$/i);
    if (!match) return '';
    let hour = Number(match[1]);
    if (match[3]?.toUpperCase() === 'PM' && hour < 12) hour += 12;
    if (match[3]?.toUpperCase() === 'AM' && hour === 12) hour = 0;
    return `${String(hour).padStart(2, '0')}:${match[2]}`;
  }

  function parseEventDateObject(fechaStr, horaStr, defaultYear = 2026) {
    if (!fechaStr) return null;

    if (/^\d{4}-\d{2}-\d{2}$/.test(fechaStr)) {
      const [year, month, day] = fechaStr.split('-').map(Number);
      let hour = 0;
      let minute = 0;
      const timeMatch = String(horaStr || '').match(/^(\d{1,2}):(\d{2})/);
      if (timeMatch) {
        hour = Number(timeMatch[1]);
        minute = Number(timeMatch[2]);
      }
      const date = new Date(year, month - 1, day, hour, minute);
      return Number.isNaN(date.getTime()) ? null : date;
    }

    const parts = String(fechaStr).toLowerCase().split(' ');
    if (parts.length < 3) return null;
    const day = parseInt(parts[0], 10);
    const month = MONTHS[parts[2]?.replace('de', '')];
    const year = parseInt(parts[4], 10) || defaultYear;
    if (month === undefined || Number.isNaN(day)) return null;

    let hour = 0;
    let minute = 0;
    const timeMatch = String(horaStr || '').match(/(\d{1,2}):?(\d{2})?\s*(am|pm)?/i);
    if (timeMatch) {
      hour = parseInt(timeMatch[1], 10);
      minute = parseInt(timeMatch[2], 10) || 0;
      const period = timeMatch[3]?.toLowerCase();
      if (period === 'pm' && hour < 12) hour += 12;
      if (period === 'am' && hour === 12) hour = 0;
    }

    return new Date(year, month, day, hour, minute);
  }

  global.ReservasDateUtils = {
    monthDateString,
    currentDateInBogota,
    currentDateTimeInBogota,
    formatTimeForDisplay,
    timeToInput,
    parseEventDateObject
  };
})(typeof window !== 'undefined' ? window : globalThis);
