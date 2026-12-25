const assert = require('node:assert/strict');
const test = require('node:test');

require('../js/date-utils.js');
require('../js/event-data.js');
const dates = global.ReservasDateUtils;
const events = global.ReservasEventData;

test('24-hour, AM/PM and database times normalize without changing morning or afternoon', () => {
  const cases = [
    ['00:00:00', '00:00', '12:00 AM'],
    ['12:00:00', '12:00', '12:00 PM'],
    ['18:30:00.123456', '18:30', '6:30 PM'],
    ['6:30 PM', '18:30', '6:30 PM'],
    [' 6:30 p. m. ', '18:30', '6:30 PM'],
    ['6:30am', '06:30', '6:30 AM'],
    ['12:01 AM', '00:01', '12:01 AM'],
    ['12:01 PM', '12:01', '12:01 PM'],
    ['23:59', '23:59', '11:59 PM']
  ];
  for (const [raw, input, label] of cases) {
    assert.equal(dates.timeToInput(raw), input, raw);
    assert.equal(dates.formatTimeForDisplay(raw), label, raw);
    assert.equal(dates.formatTimeForDisplay(label), label, raw);
  }
});

test('invalid or ambiguous times are not silently converted to another time', () => {
  for (const raw of ['25:00', '12:60', '24:00', '13:00 PM', '00:00 AM', '18:30:99', '18:30 text', '']) {
    assert.equal(dates.timeToInput(raw), '', raw);
    assert.equal(dates.formatTimeForDisplay(raw), raw);
  }
});

test('calendar date parsing preserves civil AM/PM times on ISO and Spanish dates', () => {
  for (const date of ['2026-12-31', '31 de diciembre de 2026']) {
    const pm = dates.parseEventDateObject(date, '6:30 PM');
    const am = dates.parseEventDateObject(date, '12:30 AM');
    assert.deepEqual([pm.getFullYear(), pm.getMonth(), pm.getDate(), pm.getHours(), pm.getMinutes()], [2026, 11, 31, 18, 30]);
    assert.deepEqual([am.getHours(), am.getMinutes()], [0, 30]);
    assert(pm > am);
  }
});

test('Bogota determines the date and future status across UTC midnight and New Year', () => {
  const now = dates.currentDateTimeInBogota(new Date('2027-01-01T00:00:00Z'));
  assert.deepEqual(now, {date: '2026-12-31', time: '19:00'});
  const rows = [
    {id:'past', fecha:'2026-12-31', hora:'6:59 PM'},
    {id:'same-minute', fecha:'2026-12-31', hora:'19:00:00'},
    {id:'future', fecha:'2026-12-31', hora:'9:00 PM'},
    {id:'tomorrow', fecha:'2027-01-01', hora:'00:00:00'}
  ];
  const mapped = rows.map(events.databaseRowToEvent);
  assert.deepEqual(events.filterFutureReservations(rows, now).map(e => e.id), ['future','tomorrow']);
  assert.deepEqual(events.filterFutureReservations(mapped, now).map(e => e.id), ['future','tomorrow']);
  assert.deepEqual(dates.currentDateTimeInBogota(new Date('2027-01-01T05:00:00Z')), {date: '2027-01-01', time: '00:00'});
});

test('compact WhatsApp sharing keeps the correct hour and chronological order', () => {
  const rows = [
    {fecha:'2026-12-31', hora:'6:30 PM', lugar:'Tarde', encargado:'Tatan'},
    {fecha:'2026-12-31', hora:'12:00 PM', lugar:'Mediodía', encargado:'Tatan'},
    {fecha:'2026-12-31', hora:'12:00 AM', lugar:'Medianoche', encargado:'Tatan'}
  ];
  const lines = events.formatAgendaText(rows).split('\n');
  assert.deepEqual(lines.slice(2), [
    '• 12:00am 📍Medianoche 👤Tatan',
    '• 12:00pm 📍Mediodía 👤Tatan',
    '• 6:30pm 📍Tarde 👤Tatan'
  ]);
});

test('schedule conflicts use normalized times and retain the 30-minute interval', () => {
  const afternoon = {id:'pm', fecha:'2026-12-31', hora:'6:30 PM'};
  assert.equal(events.findSchedulingConflict([afternoon], afternoon.fecha, '18:45'), afternoon);
  assert.equal(events.findSchedulingConflict([afternoon], afternoon.fecha, '06:45'), null);
  assert.equal(events.findSchedulingConflict([afternoon], afternoon.fecha, '19:00'), null);
});
