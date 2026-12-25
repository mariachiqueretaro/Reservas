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
      const past = events.filter(event => !upcomingIds.has(event.id));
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
          <p class="form-help">Reservas que agendaste: <strong>${userEmail}</strong>. La agenda general del grupo no cambia.</p>
          <div class="profile-summary" aria-label="Resumen de tus reservas">
            <div class="profile-summary-card"><strong>${events.length}</strong><span>Total agendado</span></div>
            <div class="profile-summary-card"><strong>${past.length}</strong><span>Pasados</span></div>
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
      } catch (error) {
        if (!isCurrentProfile()) return;
        if (isEventAdmin) console.error('Error cargando utilidades por encargado:', error);
        body.innerHTML = renderProfileEvents(events, now, null, error.message || String(error));
      }
    }
