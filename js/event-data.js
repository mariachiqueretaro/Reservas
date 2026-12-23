(function (global) {
  const dateUtils = global.ReservasDateUtils;

  function databaseRowToEvent(row) {
    const date = new Date(`${row.fecha}T12:00:00`);
    return {
      id: row.id,
      fecha: date.toLocaleDateString('es-CO', {day: 'numeric', month: 'long', year: 'numeric'}),
      dia: date.toLocaleDateString('es-CO', {weekday: 'long'}),
      hora: dateUtils.formatTimeForDisplay(row.hora),
      _timeValue: row.hora,
      notas: row.notas || '',
      lugar: row.lugar || '',
      encargado: row.encargado || '',
      pago: String(row.pago ?? 0),
      numMusicos: String(row.num_musicos ?? 0),
      transPago: String(row.trans_pago ?? 0),
      avisos: row.avisos || ''
    };
  }

  function eventFormToDatabase(form) {
    const dateValue = form.elements.fecha.value;
    const date = new Date(`${dateValue}T12:00:00`);
    return {
      fecha: dateValue,
      dia: date.toLocaleDateString('es-CO', {weekday: 'long'}),
      hora: form.elements.hora.value,
      lugar: form.elements.lugar.value.trim(),
      encargado: form.elements.encargado.value.trim(),
      notas: form.elements.notas.value.trim(),
      avisos: form.elements.avisos.value.trim(),
      pago: Number(form.elements.pago.value || 0),
      num_musicos: Number(form.elements.numMusicos.value || 0),
      trans_pago: Number(form.elements.transPago.value || 0)
    };
  }

  global.ReservasEventData = {
    databaseRowToEvent,
    eventFormToDatabase
  };
})(typeof window !== 'undefined' ? window : globalThis);
