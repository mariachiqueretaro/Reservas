// Perfil personal y resumen administrativo de utilidad.
// Consultas en agenda-data.js; sesión y permiso en auth.js.

    function renderProfileUtilityPeriods(report, selectedYear = report.currentYear) {
      const money = (value, count) => count ? escapeHtml(formatMoney(value)) : '—';
      const missingReasons = summary => {
        const reasons = summary.missingReasons || {};
        const labels = [
          [reasons.valorEvento, 'sin valor del evento válido ni abono y saldo completos'],
          [reasons.musicos, 'sin cantidad o tarifa de músicos válida'],
          [reasons.gastos, 'con gastos inválidos'],
          [reasons.encargado, 'sin encargado']
        ];
        return labels.filter(([count]) => count > 0)
          .map(([count, label]) => `${count} ${label}`).join('; ');
      };
      const cards = summary => `
        <div class="profile-utility-grid">
          <div class="profile-summary-card"><strong>${money(summary.pastTotal, summary.pastCount)}</strong><span>Realizados · ${summary.pastCount} evento(s)</span></div>
          <div class="profile-summary-card"><strong>${money(summary.futureTotal, summary.futureCount)}</strong><span>Proyección · ${summary.futureCount} evento(s)</span></div>
          <div class="profile-summary-card"><strong>${money(summary.total, summary.pastCount)}</strong><span>Total realizado · ${summary.pastCount} evento(s)</span></div>
        </div>`;

      const breakdown = summary => `
        ${cards(summary)}
        ${summary.missingCount ? `<p class="form-help">${summary.missingCount} evento(s) excluidos por falta de datos o encargado.${missingReasons(summary) ? ` Motivos: ${missingReasons(summary)}.` : ''}</p>` : ''}
        ${summary.eventCount ? '' : '<p class="profile-empty">No hay reservas con datos suficientes para calcular la utilidad.</p>'}
        ${summary.byEncargado.length ? `
          <div class="admin-utility-managers">
            ${summary.byEncargado.map(manager => `
              <article class="profile-utility-manager">
                <div class="profile-utility-heading">
                  <strong>${escapeHtml(manager.encargado)}</strong>
                  <small>${manager.eventCount} evento(s) con utilidad calculada</small>
                </div>
                ${cards(manager)}
              </article>
            `).join('')}
          </div>` : ''}`;

      const monthLabel = month => {
        if (!month) return 'Sin fecha válida';
        const label = new Date(`${month}-01T12:00:00Z`).toLocaleDateString('es-CO', {
          month: 'long', year: 'numeric', timeZone: 'UTC'
        });
        return label.charAt(0).toLocaleUpperCase('es-CO') + label.slice(1);
      };
      const period = (summary, label, key, opened = false) => `
        <details class="profile-utility-period" data-utility-period="${escapeHtml(key)}"${opened ? ' open' : ''}>
          <summary>
            <span class="profile-utility-period-label">
              <strong>${escapeHtml(label)}</strong>
              <small>${summary.pastCount} realizados · ${summary.futureCount} futuros con utilidad calculable</small>
              ${summary.missingCount ? `<small>${summary.missingCount} sin datos suficientes</small>` : ''}
            </span>
            <span class="profile-utility-period-amounts">
              <small>Total realizado</small>
              <strong class="profile-utility-period-total" aria-label="Total realizado: ${money(summary.total, summary.pastCount)}">${money(summary.total, summary.pastCount)}</strong>
              ${summary.futureCount ? `
                <small>Proyección</small>
                <strong class="profile-utility-period-projection" aria-label="Proyección: ${money(summary.futureTotal, summary.futureCount)}">${money(summary.futureTotal, summary.futureCount)}</strong>` : ''}
            </span>
          </summary>
          <div class="profile-utility-period-body">${breakdown(summary)}</div>
        </details>`;

      const annualReport = report.byYear.find(item => item.year === selectedYear);
      const months = annualReport
        ? report.byMonth.filter(item => item.month?.slice(0, 4) === annualReport.year)
        : report.byMonth;
      const openMonth = months.some(item => item.month === report.currentMonth)
        ? report.currentMonth
        : months[0]?.month;
      return `
        ${months.map(month => period(month, monthLabel(month.month), month.month || 'undated',
          month.month === openMonth)).join('')}
        ${annualReport
          ? period(annualReport, `Acumulado ${annualReport.year}`, `year-${annualReport.year}`)
          : period(report, 'Acumulado general', 'all')}`;
    }

    function renderProfileUtility(report, error = null) {
      return `
        <section class="profile-utility admin-utility-summary" aria-label="Utilidad estimada por encargado">
          <h4>Utilidad estimada por encargado</h4>
          <p class="form-help">Por mes de realización. Solo reservas con utilidad calculable, sin importar quién las creó. El total solo suma los eventos realizados; los futuros se muestran como proyección separada. Se usa el valor del evento o, si está vacío, el abono más el saldo pendiente cuando ambos están registrados. Se restan los gastos de músicos, transporte, sonido y extras; no confirma el cobro efectivo al cliente.</p>
          ${error
            ? `<p class="backend-status-panel is-visible error" role="alert">No fue posible cargar las utilidades: ${escapeHtml(error)}</p>`
            : report
              ? `
                <div class="profile-utility-year-filter">
                  <label for="profileUtilityYear">Año</label>
                  <select id="profileUtilityYear" aria-controls="profileUtilityPeriods">
                    ${report.byYear.map(({year}) => `<option value="${escapeHtml(year)}"${year === report.currentYear ? ' selected' : ''}>${escapeHtml(year)}</option>`).join('')}
                    <option value="all">Todos los años</option>
                  </select>
                </div>
                <div id="profileUtilityPeriods" class="profile-utility-periods">
                  ${renderProfileUtilityPeriods(report)}
                </div>
              `
              : '<p class="loading">Cargando utilidades del grupo...</p>'}
        </section>
      `;
    }

    function bindProfileUtilityYear(body, report, isCurrentProfile) {
      const selector = body.querySelector('#profileUtilityYear');
      const periods = body.querySelector('#profileUtilityPeriods');
      if (!selector || !periods) return;
      selector.addEventListener('change', () => {
        if (!isCurrentProfile() || !isEventAdmin || mustChangePassword) return;
        const year = selector.value;
        if (year !== 'all' && !report.byYear.some(item => item.year === year)) return;
        periods.innerHTML = renderProfileUtilityPeriods(report, year);
      });
    }

    function renderProfileEvents(events, now, utilityReport = null, utilityError = null) {
      const upcoming = window.ReservasEventData.filterFutureReservations(events, now);
      const upcomingIds = new Set(upcoming.map(event => event.id));
      const postponed = events.filter(event => event.fecha === null);
      const past = events.filter(event => event.fecha !== null && !upcomingIds.has(event.id));
      const renderEventCard = event => {
        const eventDate = new Date(`${event.fecha}T12:00:00Z`);
        const dateLabel = eventDate.toLocaleDateString('es-CO', {
          weekday: 'long',
          day: 'numeric',
          month: 'long',
          year: 'numeric',
          timeZone: 'UTC'
        });
        return `
          <article class="profile-event-card">
            <div class="profile-event-date">${escapeHtml(dateLabel)} · ${escapeHtml(
              window.ReservasDateUtils.formatTimeForDisplay(event._timeValue ?? event.hora)
            )}</div>
            <div class="profile-event-place">${escapeHtml(event.lugar || 'Sin lugar')}</div>
            <div class="profile-event-contact">Encargado: ${escapeHtml(event.encargado || 'Sin asignar')}</div>
          </article>
        `;
      };
      const userEmail = escapeHtml(currentUser?.email || '');

      return `
        <section class="profile-panel">
          <div class="profile-recovery">
            <button type="button" class="modal-btn-secondary" onclick="openReservationTrash()">Papelera de reciclaje</button>
            ${isEventAdmin ? '<div class="form-help" data-backup-status role="status">Consultando última copia…</div>' : ''}
          </div>
          <p class="form-help">Reservas que agendaste: <strong>${userEmail}</strong>. La agenda general del grupo no cambia.</p>
          <div class="profile-summary" aria-label="Resumen de tus reservas">
            <div class="profile-summary-card"><strong>${events.length}</strong><span>Total agendado</span></div>
            <div class="profile-summary-card"><strong>${past.length}</strong><span>Pasados</span></div>
            ${postponed.length ? `<button type="button" class="modal-btn-secondary" data-action="postponed-list">Aplazados (${postponed.length})</button>` : ''}
          </div>
          ${isEventAdmin ? renderProfileUtility(utilityReport, utilityError) : ''}
          <details class="profile-history">
            <summary>Eventos pasados (${past.length})</summary>
            ${past.length
              ? `<div class="profile-event-list">${past.map(renderEventCard).join('')}</div>`
              : '<p class="profile-empty">Todavía no tienes eventos pasados.</p>'}
          </details>
        </section>
      `;
    }

    async function openProfilePanel() {
      if (!currentUser || !supabaseClient) return;
      if (mustChangePassword) {
        showPasswordChangeForm();
        return;
      }

      const userId = currentUser.id;
      const sessionVersion = agendaSessionVersion;
      const body = openModal('Mi perfil');
      const revision = modalRevision;
      const isCurrentProfile = () => modalRevision === revision &&
        isCurrentAgendaSession(userId, sessionVersion);
      body.innerHTML = '<div class="loading">Cargando tus reservas...</div>';

      let events;
      const now = window.ReservasDateUtils.currentDateTimeInBogota();
      try {
        const eventRows = await fetchEventsCreatedBy(userId);
        if (!isCurrentProfile()) return;
        events = eventRows.map(row => {
          const event = databaseRowToEvent(row);
          // El perfil necesita la fecha ISO para separar eventos pasados.
          event.fecha = row.fecha;
          return event;
        });
        body.innerHTML = renderProfileEvents(events, now);
      } catch (error) {
        if (!isCurrentProfile()) return;
        console.error('Error cargando las reservas del perfil:', error);
        body.innerHTML = `<div class="backend-status-panel is-visible error" role="alert">No fue posible cargar tus reservas: ${escapeHtml(error.message)}</div>`;
        return;
      }

      if (!isEventAdmin) return;
      try {
        const rows = await fetchAdminUtilityEvents(userId, sessionVersion);
        if (!isCurrentProfile()) return;
        if (!isEventAdmin) {
          body.innerHTML = renderProfileEvents(events, now);
          return;
        }
        const utilityEvents = rows.map(row => ({...databaseRowToEvent(row), fecha: row.fecha}));
        const report = window.ReservasEventData.summarizeProfileUtilities(utilityEvents, now);
        body.innerHTML = renderProfileEvents(events, now, report);
        bindProfileUtilityYear(body, report, isCurrentProfile);
        displayBackupStatus(body, isCurrentProfile);
      } catch (error) {
        if (!isCurrentProfile()) return;
        if (isEventAdmin) console.error('Error cargando utilidades por encargado:', error);
        body.innerHTML = renderProfileEvents(events, now, null, error.message || String(error));
        displayBackupStatus(body, isCurrentProfile);
      }
    }

    function reservationStamp(value) {
      return new Date(value).toLocaleString('es-CO', {
        timeZone: 'America/Bogota', dateStyle: 'medium', timeStyle: 'short'
      });
    }

    async function displayBackupStatus(body, valid) {
      if (!isEventAdmin || !valid()) return;
      const host = body.querySelector('[data-backup-status]');
      if (!host) return;
      try {
        const {data, error} = await supabaseClient.rpc('reservation_backup_status');
        if (error) throw error;
        if (!valid() || !isEventAdmin || !host.isConnected) return;
        const copy = data?.[0];
        if (!copy) throw new Error('Sin copia');
        const delayed = Date.now() - Date.parse(copy.taken_at) > 26 * 3600000;
        host.textContent = (delayed ? 'Revisar programación. ' : '') +
          'Última copia: ' + reservationStamp(copy.taken_at) + ' · ' + copy.total +
          ' reservas (incluye papelera) · ' + copy.copies + (copy.copies === 1 ? ' copia' : ' copias');
        if (delayed) host.classList.add('form-error');
      } catch {
        if (valid() && host.isConnected) host.textContent = 'No se pudo comprobar la última copia.';
      }
    }

    function recycleCard(row, index) {
      const expiry = new Date(Date.parse(row.removed) + 30 * 86400000);
      const when = row.fecha ? row.fecha.split('-').reverse().join('/') + ' · ' +
        window.ReservasDateUtils.formatTimeForDisplay(row.hora) : 'Aplazado · Sin fecha';
      return `<article class="profile-event-card">
        <div class="profile-event-date">${escapeHtml(when)}</div>
        <div class="profile-event-place">${escapeHtml(row.lugar)}</div>
        <div>Encargado: ${escapeHtml(row.encargado)}</div>
        <p class="form-help">Enviada por ${escapeHtml(row.actor)} · ${reservationStamp(row.removed)}<br>
          Eliminación automática a partir de ${reservationStamp(expiry)}</p>
        <button type="button" class="modal-btn-primary" data-restore="${index}">Restaurar</button>
        <div class="form-error" role="alert"></div>
      </article>`;
    }

    async function openReservationTrash() {
      if (!currentUser || !supabaseClient || mustChangePassword) return;
      const uid = currentUser.id;
      const session = agendaSessionVersion;
      const admin = isEventAdmin;
      const body = openModal('Papelera de reciclaje');
      const view = modalRevision;
      const valid = () => isCurrentAgendaSession(uid, session) && modalRevision === view && admin === isEventAdmin;
      body.innerHTML = `<section class="profile-panel recycle-panel">
        <div><button type="button" class="modal-btn-secondary" onclick="openProfilePanel()">← Mi perfil</button></div>
        <p class="form-help">Las reservas permanecen aquí 30 días. Al restaurarlas, se recuperan los datos y el historial, y se comprueba la disponibilidad del horario.</p>
        <div role="status">Consultando papelera…</div>
        <div data-bin-list></div>
        <button type="button" class="modal-btn-secondary" data-more hidden>Ver más</button>
      </section>`;
      const list = body.querySelector('[data-bin-list]');
      const status = body.querySelector('[role="status"]');
      const more = body.querySelector('[data-more]');
      let rows = [];
      let page = 0;
      let busy = false;
      async function load() {
        if (!valid() || busy) return;
        busy = true;
        more.disabled = true;
        try {
          const {data,error} = await supabaseClient.rpc('reservation_trash')
            .order('removed',{ascending:false}).order('event_id').range(page*20,page*20+20);
          if (!valid()) return;
          if (error) throw error;
          const offset = rows.length;
          const items = data.slice(0,20);
          rows = rows.concat(items);
          list.insertAdjacentHTML('beforeend',items.map((r,i)=>recycleCard(r,offset+i)).join(''));
          page++;
          more.hidden = data.length <= 20;
          more.textContent = 'Ver más';
          status.textContent = rows.length ? '' : 'La papelera está vacía.';
        } catch {
          if (!valid()) return;
          status.textContent = 'No se pudo consultar la papelera.';
          more.hidden = false;
          more.textContent = 'Reintentar';
        } finally {
          busy = false;
          more.disabled = false;
        }
      }
      more.onclick = load;
      list.onclick = async event => {
        const button = event.target.closest('[data-restore]');
        if (!button || !valid() || busy) return;
        const row = rows[Number(button.dataset.restore)];
        if (!row || !window.confirm('¿Restaurar la reserva de ' + row.lugar + (row.fecha ? ' del ' + row.fecha : ' (aplazada, sin fecha)') + '?')) return;
        const message = button.parentElement.querySelector('[role="alert"]');
        message.textContent = '';
        busy = true;
        button.disabled = true;
        let restored = false;
        try {
          const {data,error} = await supabaseClient.rpc('restore_reservation',{p_id:row.event_id,p_revision:row.revision});
          if (error) throw error;
          if (data !== row.event_id) throw new Error('Sin confirmación');
          restored = true;
          if (!isCurrentAgendaSession(uid,session)) return;
          clearMonthlyReservations();
          if (valid()) {
            button.textContent = 'Restaurada';
            message.className = 'form-help';
            message.textContent = 'La reserva volvió a la agenda con su historial.';
          }
          await refreshAvailableMonths(false);
          if (!isCurrentAgendaSession(uid,session)) return;
          if (SHEETS_CONFIG[currentMonth] && monthSelected) await loadMonthData(currentMonth);
          else if (!monthSelected) await refreshAvailableMonths();
        } catch (error) {
          if (!valid()) return;
          message.textContent = restored ? 'Restaurada. Recarga la agenda para actualizar los datos.'
            : error.code === 'PT409' ? 'Esta reserva cambió o ya salió de la papelera. Vuelve a abrir la papelera.'
            : error.code === 'P0001' ? 'El horario está ocupado. Deja al menos 30 minutos entre reservas. La reserva sigue en la papelera.'
            : 'No se pudo confirmar la restauración. Vuelve a consultar la papelera.';
        } finally {
          busy = false;
          button.disabled = restored;
        }
      };
      await load();
    }
