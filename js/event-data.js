(function (global) {
  const dateUtils = global.ReservasDateUtils;

  function databaseRowToEvent(row) {
    const postponed = row.aplazado === true || row.fecha === null;
    const date = postponed ? null : new Date(`${row.fecha}T12:00:00`);
    // Durante la transición, pago podía contener el importe del grupo.
    const pagoMusico = String(row.pago_musico ?? row.pago ?? 0);
    const numMusicos = String(row.num_musicos ?? 0);
    const privateDetails = Array.isArray(row.event_private_details)
      ? row.event_private_details[0] || {}
      : row.event_private_details || {};
    return {
      id: row.id,
      createdBy: row.created_by || null,
      creatorEmail: row.creator_email || null,
      createdAt: row.created_at || null,
      updatedAt: row.updated_at || null,
      aplazado: postponed,
      realizado: row.realizado === true,
      fecha: postponed ? 'Sin fecha' : date.toLocaleDateString('es-CO', {day: 'numeric', month: 'long', year: 'numeric'}),
      dia: postponed ? '' : date.toLocaleDateString('es-CO', {weekday: 'long'}),
      hora: postponed ? 'Sin hora' : dateUtils.formatTimeForDisplay(row.hora),
      _dateValue: row.fecha,
      _timeValue: row.hora,
      notas: privateDetails.notas || '',
      lugar: row.lugar || '',
      encargado: row.encargado || '',
      pago: pagoMusico,
      pagoMusico,
      numMusicos,
      transPago: String(row.trans_pago ?? 0),
      clienteContacto: privateDetails.cliente_contacto || '',
      valorEvento: privateDetails.valor_evento == null ? '' : String(privateDetails.valor_evento),
      abonoCliente: privateDetails.abono_cliente == null ? '' : String(privateDetails.abono_cliente),
      valorCobrarCliente: privateDetails.valor_cobrar_cliente == null ? '' : String(privateDetails.valor_cobrar_cliente),
      pagoSonido: privateDetails.pago_sonido == null ? '' : String(privateDetails.pago_sonido),
      gastoExtra: privateDetails.gasto_extra == null ? '' : String(privateDetails.gasto_extra)
    };
  }

  function eventFormToDatabase(form) {
    const postponed = form.elements.aplazado?.checked === true;
    const dateValue = form.elements.fecha.value;
    const date = new Date(`${dateValue}T12:00:00`);
    const musicianPayValue = form.elements.pagoMusico.value.trim();
    const musicianPay = musicianPayValue === '' ? null : Number(musicianPayValue);
    const musicianCount = Number(form.elements.numMusicos.value || 0);
    return {
      ...(postponed ? {aplazado: true} : {}),
      fecha: postponed ? null : dateValue,
      dia: postponed ? null : date.toLocaleDateString('es-CO', {weekday: 'long'}),
      hora: postponed ? null : form.elements.hora.value,
      lugar: form.elements.lugar.value.trim(),
      encargado: form.elements.encargado.value.trim(),
      pago: musicianPay ?? 0,
      pago_musico: musicianPay,
      num_musicos: musicianCount,
      trans_pago: Number(form.elements.transPago.value || 0)
    };
  }

  // Restar en centavos evita errores de redondeo con importes decimales.
  function clientBalance(total, deposit) {
    const price = parseNonnegativeAmount(total);
    const paid = parseNonnegativeAmount(deposit);
    if (price === null || paid === null) return null;
    return (Math.round(price * 100) - Math.round(paid * 100)) / 100;
  }

  function formBalance(fields) {
    const {valorEvento: total, abonoCliente: deposit, valorCobrarCliente: balance} = fields;
    const calculated = clientBalance(total.value, deposit.value);
    const unchanged = total.value === total.defaultValue && deposit.value === deposit.defaultValue;
    const stored = parseNonnegativeAmount(balance.defaultValue);
    // Conservar ajustes anteriores al editar otros datos de la reserva.
    const adjusted = unchanged && calculated !== null && stored !== null && stored !== calculated;
    return {calculated, adjusted, unchanged};
  }

  function privateEventFormToDatabase(form) {
    const fields = form.elements;
    const {calculated, adjusted} = formBalance(fields);
    const optionalAmount = value => value.trim() === '' ? null : Number(value);
    return {
      notas: fields.notas.value.trim(),
      cliente_contacto: fields.clienteContacto.value.trim() || null,
      valor_evento: optionalAmount(fields.valorEvento.value),
      abono_cliente: optionalAmount(fields.abonoCliente.value),
      valor_cobrar_cliente: calculated !== null && calculated >= 0 && !adjusted
        ? calculated : optionalAmount(fields.valorCobrarCliente.value),
      pago_sonido: optionalAmount(fields.pagoSonido.value),
      gasto_extra: optionalAmount(fields.gastoExtra.value)
    };
  }

  function parseNonnegativeAmount(raw) {
    if (raw == null || String(raw).trim() === '') return null;
    const value = Number(raw);
    return Number.isFinite(value) && value >= 0 ? value : null;
  }

  function resolveEventRevenue(event) {
    // Un valor contratado registrado tiene prioridad, incluso si es cero.
    if (String(event?.valorEvento ?? '').trim() !== '') {
      return parseNonnegativeAmount(event.valorEvento);
    }
    // Sin valor contratado explícito, el abono y el saldo pendiente
    // deben estar ambos registrados. No se presume que un campo vacío sea cero.
    const deposit = parseNonnegativeAmount(event?.abonoCliente);
    const balance = parseNonnegativeAmount(event?.valorCobrarCliente);
    return deposit === null || balance === null ? null : parseNonnegativeAmount(deposit + balance);
  }

  function calculateEventUtility(eventValue, expenses) {
    const value = parseNonnegativeAmount(eventValue);
    if (value === null) return null;

    const total = sumExpenses(expenses);
    return total === null ? null : value - total;
  }

  function sumExpenses(expenses) {
    const costs = expenses.map(expense =>
      expense == null || String(expense).trim() === '' ? 0 : Number(expense)
    );
    if (costs.some(cost => !Number.isFinite(cost) || cost < 0)) return null;
    return costs.reduce((total, cost) => total + cost, 0);
  }

  function musicianRate(event) {
    return Number(String(event.pagoMusico ?? '').trim() || event.pago || 0);
  }

  function calculateTotalMusicianPay(event) {
    if (!event) return null;
    const rate = musicianRate(event);
    const count = Number(event.numMusicos);
    if (!Number.isFinite(rate) || rate < 0 || !Number.isInteger(count) || count <= 0) return null;
    return rate * count;
  }

  function individualMusicianPay(event) {
    const rate = event ? musicianRate(event) : 0;
    return Number.isFinite(rate) && rate >= 0 ? rate : 0;
  }

  function calculateEventExpenses(event) {
    const groupCost = calculateTotalMusicianPay(event);
    if (groupCost === null) return null;
    return sumExpenses([groupCost, event.transPago, event.pagoSonido, event.gastoExtra]);
  }

  function calculateEventUtilityForEvent(event) {
    const expenses = calculateEventExpenses(event);
    return expenses === null ? null : calculateEventUtility(resolveEventRevenue(event), [expenses]);
  }

  function summarizeEventUtilities(events) {
    const byManager = new Map();
    let total = 0;
    let eventCount = 0;

    events.forEach(event => {
      const utility = calculateEventUtilityForEvent(event);
      if (utility === null) return;
      const encargado = String(event.encargado || '').trim() || 'Sin asignar';
      const managerSummary = byManager.get(encargado) || {encargado, total: 0, eventCount: 0};
      managerSummary.total += utility;
      managerSummary.eventCount++;
      byManager.set(encargado, managerSummary);
      total += utility;
      eventCount++;
    });

    return {
      total,
      eventCount,
      byEncargado: [...byManager.values()].sort((a, b) => b.total - a.total)
    };
  }

  // Unifica diferencias tipográficas de nombres, sin fusionar apodos ni la ñ.
  function profileManagerKey(encargado) {
    return encargado.toLocaleLowerCase('es-CO').normalize('NFD')
      .replace(/[\u0300\u0301\u0308]/g, '').normalize('NFC');
  }

  // Equivalente a pending_deposits_by_manager; se usa si aún no se ha instalado
  // la RPC. Agrupa únicamente filas ya autorizadas por RLS sin datos comerciales adicionales.
  function summarizePendingDepositsByManager(rows, now) {
    const managers = new Map();
    for (const row of rows) {
      const time = String(row.hora ?? '');
      const canonicalTime = /^([01][0-9]|2[0-3]):[0-5][0-9](:[0-5][0-9])?$/.test(time);
      const pending = row.aplazado === true || row.fecha > now.date ||
        (row.fecha === now.date && (!canonicalTime || (time.length === 5 ? time + ':00' : time) > now.time + ':00'));
      if (!pending) continue;
      const details = Array.isArray(row.event_private_details)
        ? row.event_private_details[0] : row.event_private_details;
      const value = Number(details?.abono_cliente);
      if (!Number.isFinite(value) || value <= 0) continue;
      const cents = BigInt(Math.round(value * 100));
      const name = String(row.encargado || '').replace(/\s+/g, ' ').trim();
      const key = profileManagerKey(name);
      if (!managers.has(key)) managers.set(key, {encargado: name || null, pending: 0n, postponed: 0n, count: 0});
      const manager = managers.get(key);
      manager.pending += cents;
      if (row.aplazado === true) {
        manager.postponed += cents;
        manager.count++;
      }
    }
    const money = cents => String(cents / 100n) + '.' + String(cents % 100n).padStart(2,'0');
    return [...managers.values()]
      .sort((a,b) => String(a.encargado || '').localeCompare(String(b.encargado || ''), 'es'))
      .map(manager => ({
        encargado: manager.encargado,
        total_pendiente: money(manager.pending),
        total_aplazado: money(manager.postponed),
        cantidad_aplazados: manager.count
      }));
  }

  // Resumen de un período: la utilidad pertenece al encargado, no al creador.
  function summarizeProfileUtilityPeriod(events, now, managerNames = new Map()) {
    const empty = () => ({pastTotal: 0, futureTotal: 0, pastCount: 0, futureCount: 0});
    const totals = {
      ...empty(),
      missingCount: 0,
      missingReasons: {valorEvento: 0, musicos: 0, gastos: 0, encargado: 0}
    };
    const managers = new Map();

    for (const event of events) {
      const period = reservationPeriod(event, now);
      if (period === 'unconfirmed') {
        totals.unconfirmedCount = (totals.unconfirmedCount || 0) + 1;
        continue;
      }
      if (period === 'postponed') continue;
      const utility = calculateEventUtilityForEvent(event);
      const encargado = String(event.encargado || '').replace(/\s+/g, ' ').trim();
      if (utility === null || !encargado) {
        totals.missingCount++;
        // Un evento excluido puede tener más de un dato incompleto.
        if (resolveEventRevenue(event) === null) totals.missingReasons.valorEvento++;
        if (calculateTotalMusicianPay(event) === null) totals.missingReasons.musicos++;
        if (sumExpenses([event.transPago, event.pagoSonido, event.gastoExtra]) === null) totals.missingReasons.gastos++;
        if (!encargado) totals.missingReasons.encargado++;
        continue;
      }
      const key = profileManagerKey(encargado);
      if (!managers.has(key)) managers.set(key, {encargado: managerNames.get(key) || encargado, ...empty()});
      const manager = managers.get(key);
      manager[period + 'Total'] += utility;
      manager[period + 'Count']++;
      totals[period + 'Total'] += utility;
      totals[period + 'Count']++;
    }

    const withTotal = summary => ({
      ...summary,
      // El total acumulado excluye la proyección. eventCount conserva
      // todas las reservas con utilidad calculable.
      total: summary.pastTotal,
      eventCount: summary.pastCount + summary.futureCount
    });
    return {
      ...withTotal(totals),
      byEncargado: [...managers.values()].map(withTotal).sort((a, b) =>
        b.pastTotal - a.pastTotal || b.futureTotal - a.futureTotal || a.encargado.localeCompare(b.encargado, 'es'))
    };
  }

  function summarizeProfileUtilities(events, now) {
    events = events.filter(event => !event.aplazado && event.fecha !== null);
    const currentMonth = now.date.slice(0, 7);
    const currentYear = currentMonth.slice(0, 4);
    const months = new Map([[currentMonth, []]]);
    const years = new Map([[currentYear, []]]);

    for (const event of events) {
      // La fecha ISO de la reserva, no la de su creación, determina el mes.
      const month = /^(\d{4}-(?:0[1-9]|1[0-2]))-\d{2}$/.exec(event._dateValue ?? event.fecha)?.[1] || null;
      if (!months.has(month)) months.set(month, []);
      months.get(month).push(event);
      if (month) {
        const year = month.slice(0, 4);
        if (!years.has(year)) years.set(year, []);
        years.get(year).push(event);
      }
    }

    const overall = summarizeProfileUtilityPeriod(events, now);
    // Conserva la misma presentación del nombre en todos los meses.
    const managerNames = new Map(overall.byEncargado.map(manager => [profileManagerKey(manager.encargado), manager.encargado]));

    return {
      ...overall,
      currentYear,
      currentMonth,
      byMonth: [...months].sort(([a], [b]) =>
        a === null ? 1 : b === null ? -1 : b.localeCompare(a))
        .map(([month, rows]) => ({month, ...summarizeProfileUtilityPeriod(rows, now, managerNames)})),
      byYear: [...years].sort(([a], [b]) => b.localeCompare(a))
        .map(([year, rows]) => ({year, ...summarizeProfileUtilityPeriod(rows, now, managerNames)}))
    };
  }

  function canManageEvent(event, user, isAdmin = false) {
    return Boolean(event && user?.id && (isAdmin === true || event.createdBy === user.id));
  }

  function findSchedulingConflict(events, fecha, hora, excludedEventId = null) {
    const timeMatch = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(dateUtils.timeToInput(hora));
    if (!timeMatch) return null;
    const requestedMinutes = (Number(timeMatch[1]) * 60) + Number(timeMatch[2]);

    return events.find(event => {
      if (event.id === excludedEventId || (event._dateValue ?? event.fecha) !== fecha) return false;
      const eventTime = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(dateUtils.timeToInput(event._timeValue ?? event.hora));
      if (!eventTime) return false;
      const eventMinutes = (Number(eventTime[1]) * 60) + Number(eventTime[2]);
      return Math.abs(requestedMinutes - eventMinutes) < 30;
    }) || null;
  }

  function requiresPasswordChange(user) {
    return user?.app_metadata?.must_change_password === true;
  }

  function validateEventForm(form) {
    const fields = form.elements;
    const errors = [];
    const postponed = fields.aplazado?.checked === true;
    const dateValue = fields.fecha.value.trim();
    const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateValue);

    if (!postponed) {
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
    }
    if (!fields.lugar.value.trim()) {
      errors.push({field: 'lugar', message: 'El lugar es obligatorio.'});
    }
    if (!fields.encargado.value.trim()) {
      errors.push({field: 'encargado', message: 'El encargado es obligatorio.'});
    }

    const validAmount = raw => {
      const value = Number(raw);
      return /^\d+(?:\.\d{1,2})?$/.test(raw) && Number.isFinite(value) &&
        value >= 0 && value <= 9999999999.99;
    };
    [
      ['pagoMusico', 'El pago por músico', true],
      ['transPago', 'El transporte', true],
      ['pagoSonido', 'El pago de sonido', true],
      ['gastoExtra', 'El gasto extra', false],
      ['valorEvento', 'El valor del evento', false],
      ['abonoCliente', 'El abono del cliente', false],
      ['valorCobrarCliente', 'El valor a cobrar', false]
    ].forEach(([name, label, required]) => {
      const rawValue = fields[name]?.value?.trim() || '';
      if (!rawValue && !required) return;
      if (!rawValue) {
        errors.push({field: name, message: `${label} es obligatorio. Escribe 0 si no hay costo.`});
      } else if (!validAmount(rawValue)) {
        errors.push({field: name, message: `${label} debe ser un importe válido mayor o igual a cero (máximo dos decimales).`});
      }
    });

    if (fields.valorEvento && fields.abonoCliente && fields.valorCobrarCliente) {
      const {calculated, unchanged} = formBalance(fields);
      if (calculated !== null && calculated < 0 && !unchanged) {
        errors.push({field: 'abonoCliente', message: 'El abono no puede superar el valor del evento.'});
      }
    }
    if (postponed && !(Number(fields.abonoCliente?.value) > 0)) {
      errors.push({field: 'abonoCliente', message: 'Registra un abono mayor que cero para aplazar el evento.'});
    }
    const musiciansValue = fields.numMusicos.value.trim();
    const musicians = Number(musiciansValue);
    if (!/^\d+$/.test(musiciansValue) || !Number.isInteger(musicians) ||
        musicians < 1 || musicians > 2147483647) {
      errors.push({field: 'numMusicos', message: 'El número de músicos es obligatorio y debe ser un entero mayor o igual a uno.'});
    }

    if ((fields.clienteContacto?.value?.length || 0) > 180) {
      errors.push({field: 'clienteContacto', message: 'El contacto del cliente no puede superar 180 caracteres.'});
    }

    return {valid: errors.length === 0, errors};
  }

  function isFutureReservation(event, now) {
    if (event.aplazado || event.fecha === null || event._dateValue === null) return false;
    const date = event._dateValue ?? event.fecha;
    const time = dateUtils.timeToInput(event._timeValue ?? event.hora);
    return date > now.date || (date === now.date && time > now.time);
  }

  // La fecha determina si es futuro; el estado determina si fue realizado.
  function reservationPeriod(event, now) {
    if (event.aplazado || event.fecha === null || event._dateValue === null) return 'postponed';
    const passed = typeof event._isPast === 'boolean' ? event._isPast : !isFutureReservation(event, now);
    if (!passed) return 'future';
    return event.realizado === false ? 'unconfirmed' : 'past';
  }

  function filterFutureReservations(events, now) {
    return events.filter(event => isFutureReservation(event, now));
  }

  function formatAgendaText(events) {
    const lines = [];
    let activeMonth = '';
    let activeDate = '';

    [...events].sort((a, b) =>
      String(a.fecha || '').localeCompare(String(b.fecha || '')) ||
      dateUtils.timeToInput(a._timeValue ?? a.hora).localeCompare(dateUtils.timeToInput(b._timeValue ?? b.hora)) ||
      String(a.lugar || '').trim().localeCompare(String(b.lugar || '').trim(), 'es', {sensitivity: 'base'}) ||
      String(a.encargado || '').trim().localeCompare(String(b.encargado || '').trim(), 'es', {sensitivity: 'base'})
    ).forEach(event => {
      const date = new Date(`${event.fecha}T12:00:00Z`);
      if (Number.isNaN(date.getTime())) {
        throw new Error(`No se puede formatear la fecha de una reserva: ${event.fecha}`);
      }

      const monthKey = event.fecha.slice(0, 7);
      if (monthKey !== activeMonth) {
        if (activeMonth) lines.push('');
        activeMonth = monthKey;
        const monthLabel = date.toLocaleDateString('es-CO', {
          month: 'long',
          year: 'numeric',
          timeZone: 'UTC'
        });
        lines.push(monthLabel.toLocaleUpperCase('es-CO'));
      }

      const weekday = date.toLocaleDateString('es-CO', {weekday: 'long', timeZone: 'UTC'});
      // El encabezado de mes ya indica el mes y el año. La fecha corta
      // conserva el día de la semana sin repetir texto en WhatsApp.
      const dateLabel = `${String(date.getUTCDate()).padStart(2, '0')}/${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
      const dayLabel = weekday.charAt(0).toLocaleUpperCase('es-CO') + weekday.slice(1);
      if (event.fecha !== activeDate) {
        activeDate = event.fecha;
        lines.push(`${dateLabel} ${dayLabel}`);
      }

      const rawTime = String(event._timeValue ?? event.hora ?? '').replace(/\s+/g, ' ').trim();
      const time = dateUtils.timeToInput(rawTime);
      const timeLabel = time
        ? dateUtils.formatTimeForDisplay(time).replace(' ', '').toLowerCase()
        : rawTime || 'Hora sin definir';

      const place = String(event.lugar || '').replace(/\s+/g, ' ').trim();
      const person = String(event.encargado || '').replace(/\s+/g, ' ').trim();
      const reservationDetails = [
        timeLabel,
        place ? `📍${place}` : '',
        person ? `👤${person}` : ''
      ].filter(Boolean);
      lines.push(`• ${reservationDetails.join(' ')}`);
    });

    return lines.join('\n');
  }

  global.ReservasEventData = {
    databaseRowToEvent,
    eventFormToDatabase,
    privateEventFormToDatabase,
    clientBalance,
    formBalance,
    calculateEventUtility,
    calculateTotalMusicianPay,
    calculateEventExpenses,
    individualMusicianPay,
    calculateEventUtilityForEvent,
    summarizeEventUtilities,
    summarizeProfileUtilities,
    summarizePendingDepositsByManager,
    canManageEvent,
    findSchedulingConflict,
    requiresPasswordChange,
    validateEventForm,
    isFutureReservation,
    reservationPeriod,
    filterFutureReservations,
    formatAgendaText
  };
})(typeof window !== 'undefined' ? window : globalThis);
