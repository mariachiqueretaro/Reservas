// Perfil personal y resumen administrativo de utilidad.
// Consultas en agenda-data.js; sesión y permiso en auth.js.

    function renderProfileEvents(events, now) {
      const upcoming = window.ReservasEventData.filterFutureReservations(events, now);
      const upcomingIds = new Set(upcoming.map(event => event.id));
      const past = events.filter(event => !upcomingIds.has(event.id));
      const utilitySummary = isEventAdmin
        ? window.ReservasEventData.summarizeEventUtilities(events)
        : null;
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
              window.ReservasDateUtils.formatTimeForDisplay(event.hora)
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
          ${utilitySummary ? `
            <section class="profile-utility" aria-label="Utilidad estimada del administrador">
              <h4>Utilidad estimada</h4>
              <p class="form-help">Valor del evento menos músicos, transporte, sonido y gastos extras.</p>
              ${utilitySummary.eventCount
                ? `<div class="profile-summary-card"><strong>${escapeHtml(formatMoney(utilitySummary.total))}</strong><span>Utilidad de ${utilitySummary.eventCount} evento${utilitySummary.eventCount === 1 ? '' : 's'}</span></div>`
                : '<p class="profile-empty">No hay reservas con datos suficientes para calcular la utilidad.</p>'}
            </section>
          ` : ''}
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
      body.innerHTML = '<div class="loading">Cargando tus reservas...</div>';
      try {
        const eventRows = await fetchEventsCreatedBy(userId);
        const events = eventRows.map(row => {
          const event = databaseRowToEvent(row);
          // El perfil necesita la fecha ISO para separar eventos pasados.
          event.fecha = row.fecha;
          return event;
        });
        if (!isCurrentAgendaSession(userId, sessionVersion)) return;
        const now = window.ReservasDateUtils.currentDateTimeInBogota();
        body.innerHTML = renderProfileEvents(events, now);
      } catch (error) {
        if (!isCurrentAgendaSession(userId, sessionVersion)) return;
        console.error('Error cargando las reservas del perfil:', error);
        body.innerHTML = `<div class="backend-status-panel is-visible error" role="alert">No fue posible cargar tus reservas: ${escapeHtml(error.message)}</div>`;
      }
    }
