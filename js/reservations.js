// Formulario, persistencia y detalle de las reservas.
// Comparte la sesión de auth.js y el estado de la agenda de app.js.

    function openEventForm(event = null) {
      if (mustChangePassword) {
        showPasswordChangeForm();
        return;
      }
      if (!currentUser) {
        showLoginForm();
        return;
      }
      if (event && !window.ReservasEventData.canManageEvent(event, currentUser, isEventAdmin)) {
        renderEventDetails(event);
        return;
      }

      activeEventId = event?.id || null;
      const config = SHEETS_CONFIG[currentMonth];
      const monthStart = monthDateString(config.year, config.month, 1);
      const monthEnd = monthDateString(config.year, config.month + 1, 0);
      const today = window.ReservasDateUtils.currentDateInBogota();
      const minDate = event ? monthStart : today;
      const maxDate = event ? monthEnd : '';
      const eventDate = event?._dateObj
        ? monthDateString(event._dateObj.getFullYear(), event._dateObj.getMonth(), event._dateObj.getDate())
        : monthStart;
      const defaultDate = event ? eventDate : today;
      const musicianPayValue = event ? individualMusicianPay(event) : 70000;
      const privateFieldsSection = !event ||
        window.ReservasEventData.canManageEvent(event, currentUser, isEventAdmin)
        ? `
          <div class="form-field-wide private-fields-heading">
            <strong>Datos financieros y del cliente (opcionales)</strong>
            <span>Solo el creador o el administrador puede verlos. La utilidad se calcula con el valor del evento menos los gastos registrados.</span>
          </div>
          <label class="form-field">
            <span>Contacto del cliente</span>
            <input name="clienteContacto" type="text" maxlength="180" autocomplete="tel" value="${escapeHtml(event?.clienteContacto || '')}">
          </label>
          <label class="form-field">
            <span>Valor del evento (COP)</span>
            <input name="valorEvento" type="number" inputmode="decimal" min="0" max="9999999999.99" step="0.01" value="${escapeHtml(event?.valorEvento ?? '')}">
          </label>
          <label class="form-field">
            <span>Abono del cliente (COP)</span>
            <input name="abonoCliente" type="number" inputmode="decimal" min="0" max="9999999999.99" step="0.01" value="${escapeHtml(event?.abonoCliente ?? '')}">
          </label>
          <label class="form-field">
            <span>Valor a cobrar al cliente (saldo pendiente, COP)</span>
            <input name="valorCobrarCliente" type="number" inputmode="decimal" min="0" max="9999999999.99" step="0.01" value="${escapeHtml(event?.valorCobrarCliente ?? '')}">
          </label>
          <label class="form-field">
            <span>Pago de sonido (COP)</span>
            <input name="pagoSonido" type="number" inputmode="decimal" min="0" max="9999999999.99" step="0.01" value="${escapeHtml(event?.pagoSonido ?? '')}">
          </label>
          <label class="form-field">
            <span>Gasto extra (COP)</span>
            <input name="gastoExtra" type="number" inputmode="decimal" min="0" max="9999999999.99" step="0.01" value="${escapeHtml(event?.gastoExtra ?? '')}">
          </label>
        `
        : `
          <div class="form-field-wide private-fields-heading">
            <strong>Datos privados</strong>
            <span>Solo la cuenta que creó esta reserva puede verlos o editarlos.</span>
          </div>
        `;
      const body = openModal(event ? 'Editar evento' : 'Agregar evento');
      body.innerHTML = `
        <form id="eventForm" class="event-form">
          <div class="form-grid">
            <label class="form-field">
              <span>Fecha *</span>
              <input name="fecha" type="date" min="${minDate}" ${maxDate ? `max="${maxDate}"` : ''} value="${defaultDate}" required aria-required="true">
            </label>
            <label class="form-field">
              <span>Hora *</span>
              <input name="hora" type="time" value="${escapeHtml(event ? timeToInput(event._timeValue ?? event.hora) : '19:00')}" required aria-required="true">
            </label>
            <label class="form-field">
              <span>Lugar *</span>
              <input name="lugar" type="text" maxlength="180" autocomplete="organization" value="${escapeHtml(event?.lugar || '')}" required aria-required="true">
            </label>
            <label class="form-field">
              <span>Encargado *</span>
              <input name="encargado" type="text" maxlength="100" value="${escapeHtml(event?.encargado || '')}" required aria-required="true">
            </label>
            <label class="form-field">
              <span>Pago por músico (COP)</span>
              <input name="pagoMusico" type="number" inputmode="decimal" min="0" max="9999999999.99" step="0.01" value="${escapeHtml(musicianPayValue)}">
            </label>
            <label class="form-field">
              <span>Número de músicos</span>
              <input name="numMusicos" type="number" inputmode="numeric" min="0" step="1" value="${escapeHtml(event?.numMusicos ?? '0')}">
            </label>
            <label class="form-field">
              <span>Transporte (COP)</span>
              <input name="transPago" type="number" inputmode="decimal" min="0" step="0.01" value="${escapeHtml(event?.transPago ?? '0')}">
            </label>
            <label class="form-field form-field-wide">
              <span>Notas</span>
              <textarea name="notas" maxlength="1000" rows="2">${escapeHtml(event?.notas || '')}</textarea>
            </label>
            <label class="form-field form-field-wide">
              <span>Avisos</span>
              <textarea name="avisos" maxlength="1000" rows="2">${escapeHtml(event?.avisos || '')}</textarea>
            </label>
            ${privateFieldsSection}
            ${isEventAdmin ? `<label class="form-field form-field-wide">
              <span>Gastos del evento (COP)</span>
              <output id="eventExpenses">—</output>
              <small>Pago por músico × cantidad + transporte + sonido + gasto extra</small>
            </label>` : ''}
          </div>
          <div class="form-error" id="formError" role="alert" aria-live="polite"></div>
          <div class="form-actions">
            <button type="button" class="modal-btn-secondary" onclick="closeModal()">Cancelar</button>
            <button type="submit" class="modal-btn-primary">${event ? 'Guardar cambios' : 'Crear evento'}</button>
          </div>
        </form>
      `;
      const eventForm = body.querySelector('#eventForm');
      const expensesOutput = eventForm.querySelector('#eventExpenses');
      if (expensesOutput) {
        const updateExpenses = () => {
          const fields = eventForm.elements;
          const total = window.ReservasEventData.calculateEventExpenses({
            pagoMusico: fields.pagoMusico.value,
            numMusicos: fields.numMusicos.value,
            transPago: fields.transPago.value,
            pagoSonido: fields.pagoSonido.value,
            gastoExtra: fields.gastoExtra.value
          });
          expensesOutput.value = total === null ? 'Revisa la cantidad de músicos y los gastos' : formatMoney(total);
        };
        eventForm.addEventListener('input', updateExpenses);
        updateExpenses();
      }
      eventForm.addEventListener('input', () => {
        eventForm.querySelectorAll('[aria-invalid="true"]').forEach(field => {
          field.removeAttribute('aria-invalid');
          field.removeAttribute('aria-describedby');
        });
        eventForm.querySelector('#formError').textContent = '';
      });
    }

    const timeToInput = value => window.ReservasDateUtils.timeToInput(value);
    const eventFormToDatabase = form => window.ReservasEventData.eventFormToDatabase(form);
    const privateEventFormToDatabase = form => window.ReservasEventData.privateEventFormToDatabase(form);

    async function savePrivateEventDetails(eventId, ownerId, details) {
      if (Object.values(details).every(value => value === null)) {
        const {error} = await supabaseClient
          .from('event_private_details')
          .delete()
          .eq('event_id', eventId);
        if (error) throw error;
        return;
      }

      const {error} = await supabaseClient
        .from('event_private_details')
        .upsert({
          event_id: eventId,
          owner_id: ownerId,
          ...details
        }, {onConflict: 'event_id'});
      if (error) throw error;
    }

    async function saveEvent(form) {
      if (mustChangePassword) {
        showPasswordChangeForm();
        return;
      }
      if (!currentUser || !supabaseClient) return;
      const errorBox = form.querySelector('#formError');
      const submit = form.querySelector('[type="submit"]');
      errorBox.textContent = '';
      const eventToEdit = activeEventId
        ? allEvents.find(event => event.id === activeEventId)
        : null;
      if (activeEventId &&
          !window.ReservasEventData.canManageEvent(eventToEdit, currentUser, isEventAdmin)) {
        errorBox.textContent = 'Solo el creador o el administrador puede modificar esta reserva.';
        return;
      }
      if (!form.reportValidity()) return;

      const validation = window.ReservasEventData.validateEventForm(form);
      if (!validation.valid) {
        errorBox.textContent = validation.errors.map(error => error.message).join(' ');
        validation.errors.forEach(error => {
          const field = form.elements[error.field];
          field.setAttribute('aria-invalid', 'true');
          field.setAttribute('aria-describedby', 'formError');
        });
        form.elements[validation.errors[0].field].focus();
        return;
      }

      const payload = eventFormToDatabase(form);
      const privatePayload = form.elements.clienteContacto
        ? privateEventFormToDatabase(form)
        : null;
      const isNewEvent = !activeEventId;
      submit.disabled = true;
      errorBox.textContent = '';
      try {
        const {data: reservationsOnDate, error: scheduleError} = await supabaseClient
          .from('events')
          .select('id,fecha,hora,lugar,encargado')
          .eq('fecha', payload.fecha);
        if (scheduleError) throw scheduleError;
        const conflict = window.ReservasEventData.findSchedulingConflict(
          reservationsOnDate || [],
          payload.fecha,
          payload.hora,
          isNewEvent ? null : activeEventId
        );
        if (conflict) {
          const conflictTime = window.ReservasDateUtils.formatTimeForDisplay(conflict.hora);
          const conflictPlace = String(conflict.lugar || '').trim();
          throw new Error(
            `Ya existe una reserva a las ${conflictTime}${conflictPlace ? ` en ${conflictPlace}` : ''}. ` +
            'Debe haber al menos 30 minutos de diferencia.'
          );
        }

        const result = !isNewEvent
          ? await supabaseClient.from('events').update(payload).eq('id', activeEventId).select('id').single()
          : await supabaseClient.from('events').insert(payload).select('id').single();
        if (result.error) throw result.error;
        if (privatePayload) {
          try {
            const ownerId = eventToEdit?.createdBy || currentUser.id;
            await savePrivateEventDetails(result.data.id, ownerId, privatePayload);
          } catch (privateError) {
            if (isNewEvent) {
              const {error: rollbackError} = await supabaseClient
                .from('events')
                .delete()
                .eq('id', result.data.id);
              if (rollbackError) {
                throw new Error(
                  `No se guardaron los datos privados (${privateError.message}) y no se pudo revertir el evento (${rollbackError.message}).`
                );
              }
              throw new Error(`No se guardó el evento porque falló el guardado privado: ${privateError.message}`);
            }
            throw new Error(`El evento se guardó, pero fallaron sus datos privados: ${privateError.message}`);
          }
        }
        closeModal();
        await refreshAvailableMonths(false);
        const [year, month] = payload.fecha.split('-').map(Number);
        const savedMonth = `${getMonthName(month - 1).toLowerCase()}-${year}`;
        if (SHEETS_CONFIG[savedMonth]) {
          currentMonth = savedMonth;
          filterMonthsByYear(year);
          switchMonth(savedMonth);
        }
      } catch (error) {
        console.error('Error guardando evento:', error);
        errorBox.textContent = `No fue posible guardar el evento: ${error.message}`;
      } finally {
        submit.disabled = false;
      }
    }

    async function deleteEvent(id) {
      if (mustChangePassword) {
        showPasswordChangeForm();
        return;
      }
      if (!currentUser || !supabaseClient || !id) return;
      if (!window.ReservasEventData.canManageEvent(
        allEvents.find(event => event.id === id),
        currentUser,
        isEventAdmin
      )) {
        showBackendStatus('Solo el creador o el administrador puede eliminar esta reserva.', 'warning');
        return;
      }
      if (!window.confirm('¿Eliminar este evento? Esta acción no se puede deshacer.')) return;

      try {
        const {error} = await supabaseClient.from('events').delete().eq('id', id).select('id').single();
        if (error) throw error;
        closeModal();
        await refreshAvailableMonths(false);
        if (SHEETS_CONFIG[currentMonth]) {
          await loadMonthData(currentMonth);
        } else {
          monthSelected = false;
          hideDataSections();
        }
      } catch (error) {
        console.error('Error eliminando evento:', error);
        showBackendStatus(`No fue posible eliminar el evento: ${error.message}`, 'error');
      }
    }

    // ========================================
    // MODAL DETALLES
    // ========================================
    window.showModalEvent = function (fecha, hora) {
      const event = allEvents.find(item => item.fecha === fecha && item.hora === hora);
      if (event) renderEventDetails(event);
    };

    window.showModalEventById = function (id) {
      const event = allEvents.find(item => item.id === id);
      if (event) renderEventDetails(event);
    };

    function renderEventDetails(event) {
      activeEventId = event.id;
      const d = event._dateObj;
      const dn = d.toLocaleDateString('es-CO', {weekday: 'long'});
      const fd = d.toLocaleDateString('es-CO', {day: 'numeric', month: 'long', year: 'numeric'});

      const avisoSection = event._hasAviso ? `
        <div class="modal-aviso-section">
          <div class="modal-aviso-icon">⚠️</div>
          <div class="modal-aviso-content">
            <div class="modal-aviso-title">🚨 AVISO IMPORTANTE</div>
            <div class="modal-aviso-text">${escapeHtml(event.avisos)}</div>
          </div>
        </div>
      ` : '';

      const privateRows = window.ReservasEventData.canManageEvent(
        event,
        currentUser,
        isEventAdmin
      ) ? [
        event.clienteContacto
          ? `<div class="modal-row"><div class="modal-icon">📞</div><div class="modal-content-wrapper"><div class="modal-label">CONTACTO DEL CLIENTE</div><div class="modal-value">${escapeHtml(event.clienteContacto)}</div></div></div>`
          : '',
        event.valorEvento !== ''
          ? `<div class="modal-row"><div class="modal-icon">💵</div><div class="modal-content-wrapper"><div class="modal-label">VALOR DEL EVENTO</div><div class="modal-value">${formatMoney(event.valorEvento)}</div></div></div>`
          : '',
        event.abonoCliente !== ''
          ? `<div class="modal-row"><div class="modal-icon">💳</div><div class="modal-content-wrapper"><div class="modal-label">ABONO DEL CLIENTE</div><div class="modal-value">${formatMoney(event.abonoCliente)}</div></div></div>`
          : '',
        event.valorCobrarCliente !== ''
          ? `<div class="modal-row"><div class="modal-icon">🧾</div><div class="modal-content-wrapper"><div class="modal-label">VALOR A COBRAR AL CLIENTE</div><div class="modal-value">${formatMoney(event.valorCobrarCliente)}</div></div></div>`
          : '',
        event.pagoSonido !== ''
          ? `<div class="modal-row"><div class="modal-icon">🔊</div><div class="modal-content-wrapper"><div class="modal-label">PAGO DE SONIDO</div><div class="modal-value">${formatMoney(event.pagoSonido)}</div></div></div>`
          : '',
        event.gastoExtra !== ''
          ? `<div class="modal-row"><div class="modal-icon">➕</div><div class="modal-content-wrapper"><div class="modal-label">GASTO EXTRA</div><div class="modal-value">${formatMoney(event.gastoExtra)}</div></div></div>`
          : ''
      ].filter(Boolean).join('') : '';
      const expenses = isEventAdmin ? window.ReservasEventData.calculateEventExpenses(event) : null;
      const expensesRow = isEventAdmin
        ? `<div class="modal-row"><div class="modal-icon">🧾</div><div class="modal-content-wrapper"><div class="modal-label">GASTOS DEL EVENTO</div><div class="modal-value">${expenses === null ? 'Revisa la cantidad de músicos y los gastos' : formatMoney(expenses)}</div></div></div>`
        : '';

      const creationMetadataSection = isEventAdmin
        ? `<div class="modal-row admin-event-metadata"><div class="modal-icon">🛡️</div><div class="modal-content-wrapper"><div class="modal-label">DATOS DE CREACIÓN</div><div class="modal-value">${event.creationMetadataUnavailable ? 'No disponibles; actualiza el esquema de Supabase.' : `Cuenta creadora: ${event.creatorEmail ? escapeHtml(event.creatorEmail) : 'Sin cuenta registrada'}<br>Creada: ${formatAuditTimestamp(event.createdAt)}<br>Última actualización: ${formatAuditTimestamp(event.updatedAt)}`}</div></div></div>`
        : '';

      const modalBody = openModal('📅 Detalles del Evento');
      modalBody.innerHTML =
        `<div class="modal-date-section"><div class="modal-date-main"><span style="background:#d32f2f;color:white;padding:2px 10px;border-radius:6px;font-size:0.85rem;font-weight:700;">${d.getDate()}</span> ${dn.charAt(0).toUpperCase() + dn.slice(1)}, ${fd}</div><div class="modal-date-time"><span>🕐</span><span>${event._safe.hora}</span></div></div>` +
        avisoSection +
        `<div class="modal-row"><div class="modal-icon">📍</div><div class="modal-content-wrapper"><div class="modal-label">LUGAR</div><div class="modal-value">${event._safe.lugar || 'Sin lugar'}</div></div></div>` +
        `<div class="modal-row"><div class="modal-icon">🎹</div><div class="modal-content-wrapper"><div class="modal-label">ENCARGADO</div><div class="modal-value">${event._safe.encargado || '-'} <span class="modal-badge modal-badge-purple">🎹 ${event._safe.encargado || '-'}</span></div></div></div>` +
        `<div class="modal-row"><div class="modal-icon">👥</div><div class="modal-content-wrapper"><div class="modal-label">MÚSICOS</div><div class="modal-value">${event.numMusicos || '0'} integrantes</div></div></div>` +
        `<div class="modal-row"><div class="modal-icon">📝</div><div class="modal-content-wrapper"><div class="modal-label">NOTAS</div><div class="modal-value">${event._safe.notas || 'Sin notas'}</div></div></div>` +
        `<div class="modal-row"><div class="modal-icon">🚗</div><div class="modal-content-wrapper"><div class="modal-label">TRANSPORTE</div><div class="modal-value money-transport">${formatMoney(event.transPago)}</div></div></div>` +
        `<div class="modal-row"><div class="modal-icon">💰</div><div class="modal-content-wrapper"><div class="modal-label">PAGO POR MÚSICO</div><div class="modal-value money-event">${formatMoney(individualMusicianPay(event))}</div></div></div>` +
        privateRows +
        expensesRow +
        creationMetadataSection +
        `<div class="modal-row"><div class="modal-icon">✅</div><div class="modal-content-wrapper"><div class="modal-label">ESTADO</div><div class="modal-value"><span class="modal-badge modal-badge-green">${event._isPast ? 'CONFIRMADO' : 'PENDIENTE'}</span></div></div></div>` +
        `<div class="form-actions event-detail-actions">${window.ReservasEventData.canManageEvent(event, currentUser, isEventAdmin) ? `<button type="button" class="modal-btn-secondary" data-action="delete-event">Eliminar</button><button type="button" class="modal-btn-primary" data-action="edit-event">Editar</button>` : ''}<button type="button" class="modal-btn-close" onclick="closeModal()">Cerrar</button></div>`;
    }
