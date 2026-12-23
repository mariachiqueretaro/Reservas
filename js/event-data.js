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

  function validateEventForm(form) {
    const fields = form.elements;
    const errors = [];
    const dateValue = fields.fecha.value.trim();
    const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateValue);

    if (!dateMatch) {
      errors.push({field: 'fecha', message: 'Selecciona una fecha válida.'});
    } else {
      const [, year, month, day] = dateMatch.map(Number);
      const date = new Date(Date.UTC(year, month - 1, day));
      const isRealDate = date.getUTCFullYear() === year &&
        date.getUTCMonth() === month - 1 &&
        date.getUTCDate() === day;
      if (!isRealDate) {
        errors.push({field: 'fecha', message: 'La fecha seleccionada no existe.'});
      } else if (fields.fecha.min && dateValue < fields.fecha.min) {
        errors.push({
          field: 'fecha',
          message: fields.fecha.max
            ? 'La fecha debe estar dentro del mes seleccionado.'
            : 'La fecha debe ser hoy o una fecha futura.'
        });
      } else if (fields.fecha.max && dateValue > fields.fecha.max) {
        errors.push({field: 'fecha', message: 'La fecha debe estar dentro del mes seleccionado.'});
      }
    }

    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(fields.hora.value)) {
      errors.push({field: 'hora', message: 'Ingresa una hora válida.'});
    }
    if (!fields.lugar.value.trim()) {
      errors.push({field: 'lugar', message: 'El lugar es obligatorio.'});
    }

    [
      ['pago', 'El pago debe ser un número mayor o igual a cero.'],
      ['transPago', 'El transporte debe ser un número mayor o igual a cero.']
    ].forEach(([name, message]) => {
      const rawValue = fields[name].value.trim();
      const value = rawValue === '' ? 0 : Number(rawValue);
      if (!Number.isFinite(value) || value < 0) errors.push({field: name, message});
    });

    const musiciansValue = fields.numMusicos.value.trim();
    const musicians = musiciansValue === '' ? 0 : Number(musiciansValue);
    if (!Number.isSafeInteger(musicians) || musicians < 0) {
      errors.push({field: 'numMusicos', message: 'El número de músicos debe ser un entero mayor o igual a cero.'});
    }

    return {valid: errors.length === 0, errors};
  }

  global.ReservasEventData = {
    databaseRowToEvent,
    eventFormToDatabase,
    validateEventForm
  };
})(typeof window !== 'undefined' ? window : globalThis);
