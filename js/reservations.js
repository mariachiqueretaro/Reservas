// Formulario, persistencia y detalle de las reservas.
// Comparte la sesión de auth.js y el estado de la agenda de app.js.

    function openEventForm(event = null, postponed = event?.aplazado === true) {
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
      const today = window.ReservasDateUtils.currentDateInBogota();
      const config = SHEETS_CONFIG[currentMonth] || currentBogotaMonthParts();
      const monthStart = monthDateString(config.year, config.month, 1);
      const monthEnd = monthDateString(config.year, config.month + 1, 0);
      const fixedMonth = event && !event.aplazado;
      const minDate = fixedMonth ? monthStart : today;
      const maxDate = fixedMonth ? monthEnd : '';
      const eventDate = event?._dateObj
        ? monthDateString(event._dateObj.getFullYear(), event._dateObj.getMonth(), event._dateObj.getDate())
        : today;
      const defaultDate = event ? eventDate : today;
      const musicianPayValue = event ? individualMusicianPay(event) : 70000;
      const privateFieldsSection = !event ||
        window.ReservasEventData.canManageEvent(event, currentUser, isEventAdmin)
        ? `
          <div class="form-field-wide private-fields-heading">
            <strong>Datos financieros y del cliente (opcionales)</strong>
            <span>Solo el creador o el administrador puede verlos. La utilidad corresponde al encargado: valor del evento menos los gastos registrados.</span>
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
            <span>Saldo a cobrar al finalizar el evento (COP)</span>
            <input name="valorCobrarCliente" aria-describedby="balanceHint" type="number" inputmode="decimal" min="0" max="9999999999.99" step="0.01" value="${escapeHtml(event?.valorCobrarCliente ?? '')}">
            <small id="balanceHint" aria-live="polite"></small>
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
            <label class="postponed-toggle form-field-wide">
              <input type="checkbox" name="aplazado" ${postponed ? 'checked' : ''}>
              <span><strong>Evento aplazado</strong><small>Sin fecha ni hora. Conserva el abono hasta reprogramarlo.</small></span>
            </label>
            <label class="form-field">
              <span>Fecha *</span>
              <input name="fecha" type="date" min="${minDate}" ${maxDate ? `max="${maxDate}"` : ''} value="${defaultDate}" required aria-required="true">
            </label>
            <label class="form-field">
              <span>Hora *</span>
              <input name="hora" type="time" value="${escapeHtml(event ? timeToInput(event._timeValue ?? event.hora) || '19:00' : '19:00')}" required aria-required="true">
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
              <input name="transPago" type="number" inputmode="decimal" min="0" max="9999999999.99" step="0.01" value="${escapeHtml(event ? String(event.transPago ?? '') : '70000')}" required aria-required="true">
            </label>
            <label class="form-field">
              <span>Pago de sonido (COP) *</span>
              <input name="pagoSonido" type="number" inputmode="decimal" min="0" max="9999999999.99" step="0.01" value="${escapeHtml(event ? String(event.pagoSonido ?? '') : '20000')}" required aria-required="true">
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
      const fields = eventForm.elements;
      const balance = fields.valorCobrarCliente;
      const hint = eventForm.querySelector('#balanceHint');
      const initialBalance = window.ReservasEventData.formBalance(fields);
      let manualBalance = initialBalance.calculated === null || initialBalance.adjusted ? balance.value : '';
      const updateBalance = () => {
        const {calculated, adjusted} = window.ReservasEventData.formBalance(fields);
        balance.readOnly = calculated !== null && !adjusted;
        if (calculated === null) {
          balance.value = manualBalance;
          hint.textContent = 'Ingresa el valor y el abono para calcular el saldo. Si no hubo abono, escribe 0.';
        } else if (calculated < 0) {
          balance.value = adjusted ? balance.defaultValue : '';
          hint.textContent = 'El abono supera el valor del evento. Revisa los importes.';
        } else if (adjusted) {
          balance.value = balance.defaultValue;
          hint.textContent = 'Saldo anterior distinto. Valor menos abono: ' + formatMoney(calculated) + '. Revisa el saldo antes de guardar.';
        } else {
          balance.value = String(calculated);
          hint.textContent = calculated === 0 ? 'Sin saldo pendiente.' : 'Valor menos abono: ' + formatMoney(calculated);
        }
      };
      balance.addEventListener('input', () => { manualBalance = balance.value; });
      fields.valorEvento.addEventListener('input', updateBalance);
      fields.abonoCliente.addEventListener('input', updateBalance);
      updateBalance();
      const updatePostponed = () => {
        const checked = fields.aplazado.checked;
        for (const field of [fields.fecha, fields.hora]) {
          field.disabled = checked;
          field.required = !checked;
          field.setAttribute('aria-required', String(!checked));
          field.closest('label').hidden = checked;
        }
        fields.abonoCliente.required = checked;
        fields.abonoCliente.min = checked ? '0.01' : '0';
        fields.abonoCliente.setAttribute('aria-required', String(checked));
        fields.abonoCliente.closest('label').querySelector('span').textContent = 'Abono del cliente (COP)' + (checked ? ' *' : '');
      };
      fields.aplazado.addEventListener('change', updatePostponed);
      updatePostponed();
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
        ? getReservationById(activeEventId)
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
        if (!payload.aplazado) {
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
        const reopenPostponed = payload.aplazado && sameForm();
        managedReservations.delete(savedId);
        if (sameForm()) closeModal();
        try {
          await refreshAvailableMonths(false);
        } catch (refreshError) {
          console.error('Error actualizando la agenda:', refreshError);
          if (sameSession()) showBackendStatus('La reserva se guardó, pero no se pudo actualizar la agenda. Recarga la página.', 'warning');
          return;
        }
        if (!sameSession()) return;
        if (payload.aplazado) {
          if (SHEETS_CONFIG[currentMonth]) await loadMonthData(currentMonth);
          else if (Object.keys(SHEETS_CONFIG).length) {
            const next = Object.keys(SHEETS_CONFIG)[0];
            switchMonth(next);
          } else hideDataSections();
          if (reopenPostponed && sameSession() && modalRevision === revision + 1) openPostponedPanel();
          return;
        }
        const [year, month] = payload.fecha.split('-').map(Number);
        const savedMonth = `${getMonthName(month - 1).toLowerCase()}-${year}`;
        if (SHEETS_CONFIG[savedMonth]) {
          // Fuerza una nueva lectura incluso si se reprogramó en el mes seleccionado.
          monthSelected = false;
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

    async function setEventCompleted(id, completed, button) {
      const event = getReservationById(id);
      const userId = currentUser?.id, session = agendaSessionVersion, revision = modalRevision;
      if (!supabaseClient || !userId || mustChangePassword || !event ||
          !window.ReservasEventData.canManageEvent(event, currentUser, isEventAdmin) ||
          getEventPeriod(event) !== (completed ? 'unconfirmed' : 'past') || event.revision == null) return;
      const body = document.getElementById('modalBody');
      const status = body.querySelector('[data-completion-status]');
      if (!window.confirm(completed ? '¿Confirmar que la serenata se realizó?' : '¿Volver a dejar la serenata por confirmar?')) return;
      if (button) button.disabled = true;
      try {
        const {data, error} = await supabaseClient.rpc('set_reservation_completed', {
          p_id: id, p_revision: Number(event.revision), p_completed: completed
        });
        if (error) throw error;
        if (!data) throw new Error('No se confirmó el cambio de estado.');
        if (!isCurrentAgendaSession(userId, session)) return;
        managedReservations.delete(id);
        clearMonthlyReservations();
        if (revision === modalRevision) closeModal();
        if (SHEETS_CONFIG[currentMonth]) await loadMonthData(currentMonth);
      } catch (error) {
        if (isCurrentAgendaSession(userId, session) && revision === modalRevision && status) {
          status.textContent = error.code === 'PT409' ? 'La reserva cambió. Cierra y vuelve a abrir los detalles.' : 'No se pudo cambiar el estado: ' + error.message;
        }
      } finally {
        if (button) button.disabled = false;
      }
    }

    async function deleteEvent(id) {
      if (mustChangePassword) {
        showPasswordChangeForm();
        return;
      }
      if (!currentUser || !supabaseClient || !id) return;
      if (!window.ReservasEventData.canManageEvent(
        getReservationById(id),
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
        const wasPostponed = getReservationById(id)?.aplazado;
        managedReservations.delete(id);
        if (revision === modalRevision) closeModal();
        showBackendStatus('Enviada a Mi perfil → Papelera de reciclaje. Disponible durante 30 días.', 'info');
        await refreshAvailableMonths(false);
        if (SHEETS_CONFIG[currentMonth]) {
          await loadMonthData(currentMonth);
        } else {
          monthSelected = false;
          hideDataSections();
        }
        if (wasPostponed && currentUser && modalRevision === revision + 1) openPostponedPanel();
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
      const event = getReservationById(id);
      if (event) renderEventDetails(event);
    };

    function renderEventDetails(event) {
      activeEventId = event.id;
      const d = event._dateObj;
      const dn = d?.toLocaleDateString('es-CO', {weekday: 'long'}) || '';
      const fd = d?.toLocaleDateString('es-CO', {day: 'numeric', month: 'long', year: 'numeric'}) || '';

      const calculated = window.ReservasEventData.clientBalance(event.valorEvento, event.abonoCliente);
      const recorded = event.valorCobrarCliente;
      const hasRecorded = recorded != null && recorded !== '';
      const discrepancy = hasRecorded && calculated !== null && Number(recorded) !== calculated;
      const balance = hasRecorded ? recorded : calculated;
      const balanceMessage = calculated !== null && calculated < 0
        ? 'El abono supera el valor del evento. Revisa los importes.'
        : discrepancy ? 'Saldo registrado distinto. Valor menos abono: ' + formatMoney(calculated) : '';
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
          ? `<div class="modal-row"><div class="modal-icon">💳</div><div class="modal-content-wrapper"><div class="modal-label">ABONO DEL CLIENTE · ${escapeHtml(String(event.encargado || 'Sin encargado').trim())}</div><div class="modal-value">${formatMoney(event.abonoCliente)}</div></div></div>`
          : '',
        balance !== null
          ? `<div class="modal-row"><div class="modal-icon">🧾</div><div class="modal-content-wrapper"><div class="modal-label">SALDO A COBRAR AL FINALIZAR EL EVENTO</div><div class="modal-value">${balance < 0 ? '' : formatMoney(balance)}</div>${balanceMessage ? `<small>${balanceMessage}</small>` : ''}</div></div>`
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
      const utility = !event.aplazado && currentUser && isEventAdmin && !mustChangePassword && String(event.encargado || '').trim()
        ? window.ReservasEventData.calculateEventUtilityForEvent(event)
        : null;
      const utilityRow = utility !== null
        ? `<div class="modal-row event-utility-row"><div class="modal-icon">📈</div><div class="modal-content-wrapper"><div class="modal-label">${isCompletedEvent(event) ? 'UTILIDAD DEL ENCARGADO' : getEventPeriod(event) === 'unconfirmed' ? 'UTILIDAD POR CONFIRMAR DEL ENCARGADO' : 'UTILIDAD PROYECTADA DEL ENCARGADO'} · ${escapeHtml(String(event.encargado).trim())}</div><div class="modal-value${utility > 0 ? ' money-event' : ''}">${formatMoney(utility)}</div></div></div>`
        : '';

      const creationMetadataSection = isEventAdmin
        ? `<div class="modal-row admin-event-metadata"><div class="modal-icon">🛡️</div><div class="modal-content-wrapper"><div class="modal-label">DATOS DE CREACIÓN</div><div class="modal-value">${event.creationMetadataUnavailable ? 'No disponibles; actualiza el esquema de Supabase.' : `Cuenta creadora: ${event.creatorEmail ? escapeHtml(event.creatorEmail) : 'Sin cuenta registrada'}<br>Creada: ${formatAuditTimestamp(event.createdAt)}<br>Última actualización: ${formatAuditTimestamp(event.updatedAt)}`}</div></div></div>`
        : '';

      const modalBody = openModal('📅 Detalles del Evento');
      modalBody.dataset.revision = event.revision;
      const showHistory = window.ReservasEventData.canManageEvent(event, currentUser, isEventAdmin);
      modalBody.innerHTML =
        (event.aplazado ? '<div class="modal-date-section postponed-date"><span class="postponed-badge">APLAZADO</span><div class="modal-date-main">Sin fecha ni hora</div></div>' :
          `<div class="modal-date-section"><div class="modal-date-main"><span style="background:#d32f2f;color:white;padding:2px 10px;border-radius:6px;font-size:0.85rem;font-weight:700;">${d.getDate()}</span> ${dn.charAt(0).toUpperCase() + dn.slice(1)}, ${fd}</div><div class="modal-date-time"><span>🕐</span><span>${event._safe.hora}</span></div></div>`) +
        `<div class="modal-row"><div class="modal-icon">📍</div><div class="modal-content-wrapper"><div class="modal-label">LUGAR</div><div class="modal-value">${event._safe.lugar || 'Sin lugar'}</div></div></div>` +
        `<div class="modal-row"><div class="modal-icon">🎹</div><div class="modal-content-wrapper"><div class="modal-label">ENCARGADO</div><div class="modal-value">${event._safe.encargado || '-'} <span class="modal-badge modal-badge-purple">🎹 ${event._safe.encargado || '-'}</span></div></div></div>` +
        `<div class="modal-row"><div class="modal-icon">👥</div><div class="modal-content-wrapper"><div class="modal-label">MÚSICOS</div><div class="modal-value">${event.numMusicos || '0'} integrantes</div></div></div>` +
        `<div class="modal-row"><div class="modal-icon">🚗</div><div class="modal-content-wrapper"><div class="modal-label">TRANSPORTE</div><div class="modal-value money-transport">${formatMoney(event.transPago)}</div></div></div>` +
        `<div class="modal-row"><div class="modal-icon">💰</div><div class="modal-content-wrapper"><div class="modal-label">PAGO POR MÚSICO</div><div class="modal-value money-event">${formatMoney(individualMusicianPay(event))}</div></div></div>` +
        privateRows +
        expensesRow +
        utilityRow +
        creationMetadataSection +
        `<div class="modal-row"><div class="modal-icon">✅</div><div class="modal-content-wrapper"><div class="modal-label">ESTADO</div><div class="modal-value"><span class="modal-badge ${event.aplazado ? 'postponed-badge' : isCompletedEvent(event) ? 'modal-badge-green' : ''}">${eventStatusLabel(event)}</span></div></div></div>` +
        (showHistory && event.revision != null && (getEventPeriod(event) === 'unconfirmed' || isCompletedEvent(event)) ?
          `<div class="form-actions"><button type="button" class="modal-btn-primary" data-action="${isCompletedEvent(event) ? 'undo-completed' : 'confirm-completed'}">${isCompletedEvent(event) ? 'Revertir confirmación' : 'Marcar como realizado'}</button><p role="status" data-completion-status></p></div>` : '') +
        (showHistory ? '<section class="reservation-audit"><h4>Historial de modificaciones</h4><div data-history></div></section>' : '') +
                `<div class="form-actions event-detail-actions">${window.ReservasEventData.canManageEvent(event, currentUser, isEventAdmin) ? `<button type="button" class="modal-btn-secondary" data-action="delete-event">Mover a papelera</button><button type="button" class="modal-btn-primary" data-action="edit-event">Editar</button>${event.aplazado ? '<button type="button" class="modal-btn-primary" data-action="reschedule-event">Reprogramar</button>' : ''}` : ''}${event.aplazado ? '<button type="button" class="modal-btn-secondary" data-action="postponed-list">Volver a aplazados</button>' : ''}<button type="button" class="modal-btn-close" onclick="closeModal()">Cerrar</button></div>`;
      if (showHistory) loadReservationHistory(modalBody.querySelector('[data-history]'), event.id);
    }

    const historyLabels = {
      realizado: 'Realización', aplazado: 'Estado', fecha: 'Fecha', hora: 'Hora', lugar: 'Lugar', encargado: 'Encargado',
      pago_musico: 'Pago por músico', num_musicos: 'Músicos', trans_pago: 'Transporte',
      cliente_contacto: 'Contacto', valor_evento: 'Valor del evento', abono_cliente: 'Abono',
      valor_cobrar_cliente: 'Saldo por cobrar', pago_sonido: 'Sonido', gasto_extra: 'Gasto extra', notas: 'Notas'
    };

    function historyValue(field, value) {
      if (value == null || value === '') return 'Sin dato';
      if (field === 'realizado') return value ? 'Realizado' : 'Por confirmar';
      if (field === 'aplazado') return value ? 'Aplazado' : 'Programado';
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
        button.disabled = true;
        clearMonthlyReservations();
        try {
          const latest = await fetchManagedReservation(id);
          if (!box.isConnected || revision !== modalRevision || activeEventId !== id) return;
          if (latest) managedReservations.set(id, latest);
          if (latest && latest.revision !== container.dataset.revision &&
              window.ReservasEventData.canManageEvent(latest, currentUser, isEventAdmin)) {
            if (editing) openEventForm(latest);
            else renderEventDetails(latest);
          } else {
            box.querySelector('p').textContent = 'No se encontró una versión nueva accesible. Comprueba la conexión o si la reserva fue eliminada.';
          }
        } catch (error) {
          if (box.isConnected) box.querySelector('p').textContent = 'No fue posible consultar la versión actual. Reintenta.';
        } finally {
          button.disabled = false;
        }
      };
      loadReservationHistory(box.querySelector('[data-history]'), id);
      box.scrollIntoView({block:'nearest'});
    }

    function renderDepositsByManager(rows) {
      if (!rows.length) return '<p class="profile-empty">No hay abonos pendientes registrados.</p>';
      return `<h4>Abonos por encargado</h4><div class="admin-utility-managers">${rows.map(row => `
        <article class="profile-utility-manager deposit-manager">
          <div class="profile-utility-heading"><strong>${escapeHtml(row.encargado || 'Sin encargado')}</strong></div>
          <div class="profile-summary deposit-summary">
            <div class="profile-summary-card" data-deposit-kind="pending"><strong>${formatMoney(row.total_pendiente)}</strong><span>Abonos pendientes (total)</span></div>
            <div class="profile-summary-card" data-deposit-kind="postponed"><strong>${formatMoney(row.total_aplazado)}</strong><span>De eventos aplazados</span></div>
          </div>
        </article>`).join('')}</div><p class="form-help">Cada total corresponde a su encargado e incluye los abonos de eventos futuros y aplazados. El subtotal de aplazados ya está incluido.</p>`;
    }

    // Panel accesible aun cuando no haya meses con eventos programados.
    async function openPostponedPanel() {
      if (mustChangePassword) return showPasswordChangeForm();
      if (!currentUser || !supabaseClient) return showLoginForm();
      activeEventId = null;
      managedReservations.clear();
      const userId = currentUser.id;
      const sessionVersion = agendaSessionVersion;
      const admin = isEventAdmin;
      const body = openModal('Aplazados y abonos');
      const revision = modalRevision;
      const valid = () => revision === modalRevision && admin === isEventAdmin &&
        isCurrentAgendaSession(userId, sessionVersion);
      body.innerHTML = `<section class="profile-panel postponed-panel">
        <p class="form-help">${admin ? 'Todas las reservas del mariachi.' : 'Solo las reservas que creaste.'}</p>
        <div data-deposit-summary role="status">Consultando abonos…</div>
        <div class="form-actions"><button type="button" class="modal-btn-primary" data-action="postpone-new">＋ Registrar evento aplazado</button></div>
        <h4>Eventos sin fecha</h4>
        <div class="profile-event-list" data-postponed-list role="status">Consultando eventos…</div>
      </section>`;
      const summary = body.querySelector('[data-deposit-summary]');
      const list = body.querySelector('[data-postponed-list]');
      const retry = (host, message) => {
        host.textContent = message + ' ';
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'modal-btn-secondary';
        button.textContent = 'Reintentar';
        button.onclick = openPostponedPanel;
        host.append(button);
      };
      await Promise.all([
        (async () => {
          try {
            const data = await fetchPendingDepositsByManager(userId, sessionVersion, admin);
            if (!valid()) return;
            summary.innerHTML = renderDepositsByManager(data);
          } catch {
            if (valid()) retry(summary, 'No fue posible consultar los abonos.');
          }
        })(),
        (async () => {
          try {
            const rows = await fetchPostponedReservations(userId, sessionVersion);
            if (!valid()) return;
            if (!rows.length) {list.textContent = 'No hay eventos aplazados.'; return;}
            list.innerHTML = rows.map((row, index) => {
              const event = managedReservationFromRow(row);
              return `<article class="profile-event-card postponed-card">
                <div class="postponed-card-title"><span class="postponed-badge">APLAZADO</span><span>Sin fecha</span></div>
                <div class="profile-event-place">${event._safe.lugar}</div>
                <div class="profile-event-contact">Encargado: ${event._safe.encargado}</div>
                <div><strong>Abono: ${event.abonoCliente === '' ? 'Sin dato' : formatMoney(event.abonoCliente)}</strong></div>
                <button type="button" class="modal-btn-secondary" data-postponed-index="${index}">Ver detalles / reprogramar</button>
              </article>`;
            }).join('');
            list.querySelectorAll('[data-postponed-index]').forEach(button => {
              button.onclick = async () => {
                if (!valid() || button.disabled) return;
                button.disabled = true;
                try {
                  const event = await fetchManagedReservation(rows[Number(button.dataset.postponedIndex)].id);
                  if (!valid()) return;
                  if (!event) {openPostponedPanel(); return;}
                  managedReservations.set(event.id, event);
                  renderEventDetails(event);
                } catch {
                  if (valid()) retry(list, 'No fue posible consultar esta reserva.');
                } finally {button.disabled = false;}
              };
            });
          } catch {
            if (valid()) retry(list, 'No fue posible consultar los eventos aplazados.');
          }
        })()
      ]);
    }
