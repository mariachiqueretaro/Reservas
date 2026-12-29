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
              <span>Pago por músico (COP) *</span>
              <input name="pagoMusico" type="number" inputmode="decimal" min="0" max="9999999999.99" step="0.01" value="${escapeHtml(musicianPayValue)}" required aria-required="true">
            </label>
            <label class="form-field">
              <span>Número de músicos *</span>
              <input name="numMusicos" type="number" inputmode="numeric" min="1" max="2147483647" step="1" value="${escapeHtml(event?.numMusicos ?? '')}" required aria-required="true">
            </label>
            <label class="form-field">
              <span>Transporte (COP) *</span>
              <input name="transPago" type="number" inputmode="decimal" min="0" max="9999999999.99" step="0.01" value="${escapeHtml(event?.transPago ?? '')}" required aria-required="true">
            </label>
            <label class="form-field">
              <span>Pago de sonido (COP) *</span>
              <input name="pagoSonido" type="number" inputmode="decimal" min="0" max="9999999999.99" step="0.01" value="${escapeHtml(event?.pagoSonido ?? '')}" required aria-required="true">
              <small>Privado. Escribe 0 si no hay gasto de sonido.</small>
            </label>
            <label class="form-field form-field-wide">
              <span>Notas privadas (opcional)</span>
              <textarea name="notas" maxlength="${Math.max(2010, (event?.notas || '').length)}" rows="3">${escapeHtml(event?.notas || '')}</textarea>
              <small>Solo el creador de la reserva y el administrador pueden ver o modificar esta nota.</small>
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
      eventForm.dataset.revision = event?.revision || '';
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

    async function saveEvent(form) {
      if (mustChangePassword) {
        showPasswordChangeForm();
        return;
      }
      if (!currentUser || !supabaseClient) return;
      const errorBox = form.querySelector('#formError');
      const submit = form.querySelector('[type="submit"]');
      if (form.dataset.stale || submit.disabled) return;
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
      const privatePayload = privateEventFormToDatabase(form);
      const eventId = activeEventId;
      const userId = currentUser.id;
      const sessionVersion = agendaSessionVersion;
      const revision = modalRevision;
      const sameSession = () => isCurrentAgendaSession(userId, sessionVersion);
      const sameForm = () => sameSession() && modalRevision === revision;
      submit.disabled = true;
      errorBox.textContent = '';
      try {
        const {data: reservationsOnDate, error: scheduleError} = await supabaseClient
          .from('events')
          .select('id,fecha,hora,lugar,encargado')
          .eq('fecha', payload.fecha);
        if (!sameForm()) return;
        if (scheduleError) throw scheduleError;
        const conflict = window.ReservasEventData.findSchedulingConflict(
          reservationsOnDate || [],
          payload.fecha,
          payload.hora,
          eventId
        );
        if (conflict) {
          const conflictTime = window.ReservasDateUtils.formatTimeForDisplay(conflict.hora);
          const conflictPlace = String(conflict.lugar || '').trim();
          throw new Error(
            `Ya existe una reserva a las ${conflictTime}${conflictPlace ? ` en ${conflictPlace}` : ''}. ` +
            'Debe haber al menos 30 minutos de diferencia.'
          );
        }

        // La función PostgreSQL ejecuta las dos escrituras en una sola transacción.
        // No se recurre al guardado independiente si la RPC falla o no está instalada.
        const {data: savedId, error} = await supabaseClient.rpc('write_reservation', {
          p_revision: eventId ? Number(form.dataset.revision) : null,
          p_event_id: eventId,
          p_event: payload,
          p_private: privatePayload
        });
        if (error) throw error;
        if (!savedId) throw new Error('Supabase no confirmó el identificador de la reserva.');
        if (!sameSession()) return;
        if (sameForm()) closeModal();
        try {
          await refreshAvailableMonths(false);
        } catch (refreshError) {
          console.error('Error actualizando la agenda:', refreshError);
          if (sameSession()) showBackendStatus('La reserva se guardó, pero no se pudo actualizar la agenda. Recarga la página.', 'warning');
          return;
        }
        if (!sameSession()) return;
        const [year, month] = payload.fecha.split('-').map(Number);
        const savedMonth = `${getMonthName(month - 1).toLowerCase()}-${year}`;
        if (SHEETS_CONFIG[savedMonth]) {
          currentMonth = savedMonth;
          filterMonthsByYear(year);
          switchMonth(savedMonth);
        }
      } catch (error) {
        if (sameForm() && error.code === 'PT409') {
          form.dataset.stale = 'true';
          showVersionConflict(form, eventId, true);
          return;
        }
        console.error('Error guardando evento:', error);
        if (sameForm()) errorBox.textContent = `No fue posible guardar el evento: ${error.message}`;
      } finally {
        submit.disabled = Boolean(form.dataset.stale);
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
      if (!window.confirm('¿Mover esta reserva a la papelera? Puedes restaurarla desde Mi perfil durante 30 días. Después se eliminará automáticamente.')) return;

      try {
        const body = document.getElementById('modalBody');
        const revision = modalRevision;
        const {error} = await supabaseClient.rpc('write_reservation', {
          p_event_id: id, p_revision: Number(body.dataset.revision),
          p_event: null, p_private: null, p_delete: true
        });
        if (error?.code === 'PT409' && revision === modalRevision) {
          showVersionConflict(body, id, false);
          return;
        }
        if (error) throw error;
        if (revision === modalRevision) closeModal();
        showBackendStatus('Enviada a Mi perfil → Papelera de reciclaje. Disponible durante 30 días.', 'info');
        await refreshAvailableMonths(false);
        if (SHEETS_CONFIG[currentMonth]) {
          await loadMonthData(currentMonth);
        } else {
          monthSelected = false;
          hideDataSections();
        }
      } catch (error) {
        console.error('Error eliminando evento:', error);
        showBackendStatus(`No fue posible completar la operación de papelera: ${error.message}`, 'error');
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

      const privateRows = window.ReservasEventData.canManageEvent(
        event,
        currentUser,
        isEventAdmin
      ) ? [
        `<div class="modal-row"><div class="modal-icon">📝</div><div class="modal-content-wrapper"><div class="modal-label">NOTAS PRIVADAS</div><div class="modal-value modal-notes">${event._safe.notas || 'Sin notas'}</div></div></div>`,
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
      // Mismos importes y criterios de inclusión que el análisis administrativo por encargado.
      const utility = currentUser && isEventAdmin && !mustChangePassword && String(event.encargado || '').trim()
        ? window.ReservasEventData.calculateEventUtilityForEvent(event)
        : null;
      const utilityRow = utility !== null
        ? `<div class="modal-row event-utility-row"><div class="modal-icon">📈</div><div class="modal-content-wrapper"><div class="modal-label">${event._isPast ? 'UTILIDAD DEL EVENTO' : 'UTILIDAD PROYECTADA DEL EVENTO'}</div><div class="modal-value${utility > 0 ? ' money-event' : ''}">${formatMoney(utility)}</div></div></div>`
        : '';

      const creationMetadataSection = isEventAdmin
        ? `<div class="modal-row admin-event-metadata"><div class="modal-icon">🛡️</div><div class="modal-content-wrapper"><div class="modal-label">DATOS DE CREACIÓN</div><div class="modal-value">${event.creationMetadataUnavailable ? 'No disponibles; actualiza el esquema de Supabase.' : `Cuenta creadora: ${event.creatorEmail ? escapeHtml(event.creatorEmail) : 'Sin cuenta registrada'}<br>Creada: ${formatAuditTimestamp(event.createdAt)}<br>Última actualización: ${formatAuditTimestamp(event.updatedAt)}`}</div></div></div>`
        : '';

      const modalBody = openModal('📅 Detalles del Evento');
      modalBody.dataset.revision = event.revision;
      const showHistory = window.ReservasEventData.canManageEvent(event, currentUser, isEventAdmin);
      modalBody.innerHTML =
        `<div class="modal-date-section"><div class="modal-date-main"><span style="background:#d32f2f;color:white;padding:2px 10px;border-radius:6px;font-size:0.85rem;font-weight:700;">${d.getDate()}</span> ${dn.charAt(0).toUpperCase() + dn.slice(1)}, ${fd}</div><div class="modal-date-time"><span>🕐</span><span>${event._safe.hora}</span></div></div>` +
        `<div class="modal-row"><div class="modal-icon">📍</div><div class="modal-content-wrapper"><div class="modal-label">LUGAR</div><div class="modal-value">${event._safe.lugar || 'Sin lugar'}</div></div></div>` +
        `<div class="modal-row"><div class="modal-icon">🎹</div><div class="modal-content-wrapper"><div class="modal-label">ENCARGADO</div><div class="modal-value">${event._safe.encargado || '-'} <span class="modal-badge modal-badge-purple">🎹 ${event._safe.encargado || '-'}</span></div></div></div>` +
        `<div class="modal-row"><div class="modal-icon">👥</div><div class="modal-content-wrapper"><div class="modal-label">MÚSICOS</div><div class="modal-value">${event.numMusicos || '0'} integrantes</div></div></div>` +
        `<div class="modal-row"><div class="modal-icon">🚗</div><div class="modal-content-wrapper"><div class="modal-label">TRANSPORTE</div><div class="modal-value money-transport">${formatMoney(event.transPago)}</div></div></div>` +
        `<div class="modal-row"><div class="modal-icon">💰</div><div class="modal-content-wrapper"><div class="modal-label">PAGO POR MÚSICO</div><div class="modal-value money-event">${formatMoney(individualMusicianPay(event))}</div></div></div>` +
        privateRows +
        expensesRow +
        utilityRow +
        creationMetadataSection +
        `<div class="modal-row"><div class="modal-icon">✅</div><div class="modal-content-wrapper"><div class="modal-label">ESTADO</div><div class="modal-value"><span class="modal-badge modal-badge-green">${event._isPast ? 'CONFIRMADO' : 'PENDIENTE'}</span></div></div></div>` +
        (showHistory ? '<section class="reservation-audit"><h4>Historial de modificaciones</h4><div data-history></div></section>' : '') +
                `<div class="form-actions event-detail-actions">${window.ReservasEventData.canManageEvent(event, currentUser, isEventAdmin) ? `<button type="button" class="modal-btn-secondary" data-action="delete-event">Mover a papelera</button><button type="button" class="modal-btn-primary" data-action="edit-event">Editar</button>` : ''}<button type="button" class="modal-btn-close" onclick="closeModal()">Cerrar</button></div>`;
      if (showHistory) loadReservationHistory(modalBody.querySelector('[data-history]'), event.id);
    }

    const historyLabels = {
      fecha: 'Fecha', hora: 'Hora', lugar: 'Lugar', encargado: 'Encargado',
      pago_musico: 'Pago por músico', num_musicos: 'Músicos', trans_pago: 'Transporte',
      cliente_contacto: 'Contacto', valor_evento: 'Valor del evento', abono_cliente: 'Abono',
      valor_cobrar_cliente: 'Saldo por cobrar', pago_sonido: 'Sonido', gasto_extra: 'Gasto extra', notas: 'Notas'
    };

    function historyValue(field, value) {
      if (value == null || value === '') return 'Sin dato';
      if (field === 'hora') return window.ReservasDateUtils.formatTimeForDisplay(value);
      if (field === 'fecha') return String(value).split('-').reverse().join('/');
      if (typeof value === 'number' && field !== 'num_musicos') return formatMoney(value);
      return String(value);
    }

    function historyCard(row) {
      const date = new Date(row.changed_at).toLocaleString('es-CO', {
        timeZone: 'America/Bogota', dateStyle: 'medium', timeStyle: 'short'
      });
      const title = row.action === 'trash' ? 'Envío a papelera' : row.action === 'restore' ? 'Restauración'
        : row.revision === 1 ? 'Creación' : 'Edición';
      const fields = Object.entries(row.changes).map(([key, pair]) => {
        if (!Object.hasOwn(historyLabels, key)) return '';
        const [before, after] = pair.map(v => escapeHtml(historyValue(key, v)));
        return `<div class="audit-field"><strong>${historyLabels[key]}</strong><div>Antes: ${before}</div><div>Ahora: ${after}</div></div>`;
      }).join('');
      return `<article class="audit-entry"><b>${title} · ${escapeHtml(date)}</b><div>${escapeHtml(row.actor)}</div>${fields}</article>`;
    }

    async function loadReservationHistory(host, id, before = null) {
      const user = currentUser?.id;
      const session = agendaSessionVersion;
      const revision = modalRevision;
      if (!user || mustChangePassword || !host) return;
      const valid = () => host.isConnected && revision === modalRevision &&
        isCurrentAgendaSession(user, session) && activeEventId === id;
      const status = document.createElement('div');
      status.setAttribute('role', 'status');
      status.textContent = 'Consultando historial…';
      host.append(status);
      const more = (label, cursor) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'modal-btn-secondary';
        button.textContent = label;
        button.onclick = () => {
          if (!valid()) return;
          status.remove();
          loadReservationHistory(host, id, cursor);
        };
        status.append(button);
      };
      try {
        let query = supabaseClient.from('reservation_history')
          .select('revision,changed_at,actor,changes,action').eq('event_id', id);
        if (before !== null) query = query.lt('revision', before);
        const {data, error} = await query.order('revision', {ascending:false}).limit(11);
        if (!valid()) return;
        if (error) throw error;
        status.innerHTML = data.slice(0,10).map(historyCard).join('');
        if (!data.length) status.textContent = 'Sin modificaciones registradas desde la activación del historial.';
        if (data.length > 10) more('Ver anteriores', data[9].revision);
      } catch {
        if (!valid()) return;
        status.textContent = 'No se pudo cargar el historial. ';
        more('Reintentar', before);
      }
    }

    function showVersionConflict(container, id, editing) {
      clearMonthlyReservations();
      const box = document.createElement('section');
      box.className = 'reservation-audit';
      box.innerHTML = `<p role="alert">La reserva cambió o ya no está disponible. ${editing
        ? 'Tu borrador sigue aquí. Copia lo que quieras conservar antes de cargar la versión actual.'
        : 'No se movió la reserva. Revisa los últimos cambios.'}</p>
        <button type="button" class="modal-btn-secondary">Cargar versión actual</button>
        <div class="modal-label">ÚLTIMOS CAMBIOS</div><div data-history></div>`;
      container.querySelector('.reservation-audit')?.remove();
      container.append(box);
      const button = box.querySelector('button');
      button.onclick = async () => {
        if (editing && !window.confirm('¿Descartar tu borrador y cargar la versión actual?')) return;
        const revision = modalRevision;
        const month = currentMonth;
        button.disabled = true;
        clearMonthlyReservations();
        try {
          await loadMonthData(month);
          if (!box.isConnected || revision !== modalRevision || activeEventId !== id) return;
          const latest = allEvents.find(item => item.id === id);
          if (latest && latest.revision !== container.dataset.revision &&
              window.ReservasEventData.canManageEvent(latest, currentUser, isEventAdmin)) {
            if (editing) openEventForm(latest);
            else renderEventDetails(latest);
          } else {
            box.querySelector('p').textContent = 'No se encontró una versión nueva en este mes. Comprueba la conexión o si la reserva fue movida o eliminada.';
          }
        } finally {
          button.disabled = false;
        }
      };
      loadReservationHistory(box.querySelector('[data-history]'), id);
      box.scrollIntoView({block:'nearest'});
    }
