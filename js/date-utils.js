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

  // Normaliza horas de la base de datos y etiquetas AM/PM a HH:mm.
  function timeToInput(value) {
    const match = String(value ?? '').trim().match(/^(\d{1,2}):(\d{2})(?::([0-5]\d)(?:\.\d+)?)?\s*([ap]\.?\s*m\.?)?$/i);
    if (!match) return '';
    let hour = Number(match[1]);
    const minute = Number(match[2]);
    const period = match[4]?.[0].toLowerCase();
    if (minute > 59 || hour > 23 || (period && (hour < 1 || hour > 12))) return '';
    if (period) hour = (hour % 12) + (period === 'p' ? 12 : 0);
    return `${String(hour).padStart(2, '0')}:${match[2]}`;
  }

  function formatTimeForDisplay(value) {
    const time = timeToInput(value);
    if (!time) return String(value ?? '');
    const [hour, minute] = time.split(':');
    const suffix = Number(hour) >= 12 ? 'PM' : 'AM';
    return `${Number(hour) % 12 || 12}:${minute} ${suffix}`;
  }

  function parseEventDateObject(fechaStr, horaStr, defaultYear = 2026) {
    if (!fechaStr) return null;
    // Fecha civil para agrupar y ordenar la agenda, no un instante absoluto.
    const [hour, minute] = (timeToInput(horaStr) || '00:00').split(':').map(Number);

    if (/^\d{4}-\d{2}-\d{2}$/.test(fechaStr)) {
      const [year, month, day] = fechaStr.split('-').map(Number);
      const date = new Date(year, month - 1, day, hour, minute);
      return Number.isNaN(date.getTime()) ? null : date;
    }

    const parts = String(fechaStr).toLowerCase().split(' ');
    if (parts.length < 3) return null;
    const day = parseInt(parts[0], 10);
    const month = MONTHS[parts[2]?.replace('de', '')];
    const year = parseInt(parts[4], 10) || defaultYear;
    if (month === undefined || Number.isNaN(day)) return null;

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
