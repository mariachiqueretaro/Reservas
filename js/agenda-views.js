// Vistas de tabla, lista, histórico y próximas reservas.
// Consume el estado y los filtros compartidos de app.js.

    function renderDateRange() {
      const c = SHEETS_CONFIG[currentMonth];
      const f = new Date(c.year, c.month, 1), l = new Date(c.year, c.month + 1, 0);
      const o = {day: 'numeric', month: 'long', year: 'numeric'};
      document.getElementById('dateRange').textContent = `${f.toLocaleDateString('es-CO', o)} al ${l.toLocaleDateString('es-CO', o)}`;
    }

    function renderUpcomingCards() {
      const container = document.getElementById('upcomingCards'), section = document.getElementById('upcomingSection');
      const config = SHEETS_CONFIG[currentMonth], today = window.ReservasDateUtils.currentDateInBogota();

      if (!isCurrentMonth(currentMonth)) {
        section.classList.add('hidden');
        return;
      }
      section.classList.remove('hidden');

      const future = allEvents.filter(e => !e._isPast && e._dateObj && e._dateObj.getMonth() === config.month && e._dateObj.getFullYear() === config.year).sort((a, b) => a._dateObj - b._dateObj);
      const past = allEvents.some(e => e._isPast && e._dateObj &&
        e._dateObj.getMonth() === config.month && e._dateObj.getFullYear() === config.year);

      if (!future.length) {
        document.getElementById('upcomingTitle').textContent = past
          ? 'Resumen de reservas realizadas'
          : 'Próximas fechas con eventos';
        renderMonthEndingStats(container, config);
        return;
      }
      document.getElementById('upcomingTitle').textContent = 'Próximas fechas con eventos';

      const byDate = {};
      for (const e of future) {
        const dk = `${e._dateObj.getFullYear()}-${String(e._dateObj.getMonth() + 1).padStart(2, '0')}-${String(e._dateObj.getDate()).padStart(2, '0')}`;
        if (!byDate[dk]) byDate[dk] = {displayDate: e.fecha, events: [], dateObj: e._dateObj};
        byDate[dk].events.push(e);
      }
      const dates = Object.keys(byDate).sort().slice(0, 3);
      if (!dates.length) {
        renderMonthEndingStats(container, config);
        return;
      }

      let html = '';
      dates.forEach(dk => {
        const g = byDate[dk], isToday = dk === today;
        const dow = g.dateObj.getDay();
        const cls = isToday ? 'today' : dow === 6 ? 'saturday' : dow === 5 ? 'friday' : '';
        const dn = g.dateObj.toLocaleDateString('es-CO', {weekday: 'long'}), dd = g.dateObj.getDate(), mn = g.dateObj.toLocaleDateString('es-CO', {month: 'long'});
        html += `<div class="upcoming-card ${cls}"><div class="upcoming-card-header"><span>📅 ${dn.charAt(0).toUpperCase() + dn.slice(1)} ${dd} de ${mn}</span><span>${g.events.length} evento${g.events.length > 1 ? 's' : ''}</span></div><div class="upcoming-card-body">` +
          g.events.map(ev => {
            const avisoBadge = ev._hasAviso ? `<span class="badge-aviso" role="img" aria-label="Aviso: ${ev._safe.avisos}" title="${ev._safe.avisos}">⚠️</span>` : '';
            return `<div class="upcoming-event" data-event-id="${escapeHtml(ev.id)}" role="button" tabindex="0" style="cursor:pointer">` +
              `<span class="upcoming-time">🕐 ${ev._safe.hora}</span>` +
              `<span class="upcoming-place" title="${ev._safe.lugar}">${ev._safe.lugar || 'Sin lugar'}</span>` +
              `<div class="upcoming-person">` +
              `<span class="badge-person ${ev._badgeClass}" title="${ev._safe.encargado || 'Sin encargado'}">${ev._personIcon} ${ev._safe.encargado || '-'}</span>` +
              `${avisoBadge}` +
              `</div>` +
              `</div>`;
          }).join('') +
          `</div></div>`;
      });
      container.innerHTML = html;
    }

    function renderTable() {
      const tbody = document.getElementById('tableBody');
      if (isPastMonth(currentMonth)) {
        tbody.innerHTML = `<tr><td colspan="11" class="no-results">📜 Mes histórico. Ve a <strong>"Histórico"</strong>.</td></tr>`;
        return;
      }
      const future = filteredEvents.filter(e => !e._isPast);
      if (!future.length) {tbody.innerHTML = '<tr><td colspan="11" class="no-results">✨ No hay eventos futuros</td></tr>'; return;}
      const sorted = [...future].sort((a, b) => a._dateObj - b._dateObj);
      tbody.innerHTML = sorted.map(e => {
        const avisoCell = e._hasAviso
          ? `<td title="${e._safe.avisos}"><span class="badge-aviso" title="${e._safe.avisos}">⚠️ ${e._safe.avisos}</span></td>`
          : `<td>-</td>`;
        const shortDate = e._dateObj && !Number.isNaN(e._dateObj.getTime())
          ? `${String(e._dateObj.getDate()).padStart(2, '0')}/${String(e._dateObj.getMonth() + 1).padStart(2, '0')}`
          : formatDate(e._safe.fecha);
        const transport = formatMoney(e.transPago);
        const pay = formatMoney(individualMusicianPay(e));

        return `<tr onclick="showModalEventById('${escapeHtml(e.id)}')" style="cursor:pointer">` +
          `<td title="${e._safe.fecha}"><span class="table-date">${shortDate}</span></td><td title="${e._safe.dia}"><span class="table-day">${e._safe.dia}</span></td><td title="${e._safe.hora}">${e._safe.hora}</td>` +
          `<td title="${e._safe.lugar}">${e._safe.lugar || '-'}</td><td title="${e._safe.encargado}"><span class="badge-person ${e._badgeClass}">${e._personIcon} ${e._safe.encargado || '-'}</span></td>` +
          `<td title="${e._safe.notas}">${e._safe.notas || '-'}</td>` +
          avisoCell +
          `<td class="table-money" title="${escapeHtml(transport)}">${transport}</td>` +
          `<td class="table-money ${e._isPast ? 'paid' : ''}" title="${escapeHtml(pay)}">${pay}</td>` +
          `<td><span class="badge-status ${e._isPast ? 'badge-confirmed' : 'badge-pending'}">${e._isPast ? '✓ CONFIRMADO' : '⏳ PENDIENTE'}</span></td>` +
          `<td><span class="musicians-count">👥 ${e.numMusicos || '0'}</span></td></tr>`;
      }).join('');
    }

    function renderHistoricoCompleto() {
      const container = document.getElementById('historicoView');
      renderMonthResume();
      const c = SHEETS_CONFIG[currentMonth];
      const past = filteredEvents.filter(e => e._isPast);

      if (!past.length) {
        const searchTerm = document.getElementById('searchInput')?.value?.trim() || '';
        container.innerHTML = searchTerm
          ? `<div class="no-results">🔍 No hay coincidencias para "${escapeHtml(searchTerm)}"</div>`
          : '<div class="no-results">📭 No hay eventos realizados</div>';
        return;
      }

      const sorted = [...past].sort((a, b) => b._dateObj - a._dateObj);

      // ✅ Renderizar como TABLA completa
      let html = `
    <div class="table-section">
      <div class="table-header">
        <h2>📋 Eventos Realizados - ${getMonthName(c.month)} ${c.year}</h2>
      </div>
      <p class="mobile-table-hint" id="historyScrollHint">Desliza la tabla hacia los lados para ver todas las columnas.</p>
      <div class="table-responsive" tabindex="0" role="region" aria-label="Tabla de eventos realizados" aria-describedby="historyScrollHint">
        <table class="historico-table">
          <thead>
            <tr>
              <th>FECHA</th>
              <th>DÍA</th>
              <th>HORA</th>
              <th>LUGAR</th>
              <th>ENCARGADO</th>
              <th>NOTAS</th>
              <th>🚨 AVISOS</th>
              <th>TRANSP.</th>
              <th>PAGO POR MÚSICO</th>
              <th>ESTADO</th>
              <th>👥 MÚSICOS</th>
            </tr>
          </thead>
          <tbody>
  `;

      sorted.forEach(e => {
        const avisoCell = e._hasAviso
          ? `<td><span class="badge-aviso" title="${e._safe.avisos}">⚠️ ${e._safe.avisos.substring(0, 15)}${e.avisos.length > 15 ? '...' : ''}</span></td>`
          : `<td>-</td>`;

        html += `
      <tr onclick="showModalEventById('${escapeHtml(e.id)}')" style="cursor:pointer">
        <td><span class="table-date">${formatDate(e._safe.fecha)}</span></td>
        <td><span class="table-day">${e._safe.dia}</span></td>
        <td>${e._safe.hora}</td>
        <td title="${e._safe.lugar}">${e._safe.lugar || '-'}</td>
        <td><span class="badge-person ${e._badgeClass}">${e._personIcon} ${e._safe.encargado || '-'}</span></td>
        <td title="${e._safe.notas}" style="max-width:150px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${e._safe.notas || '-'}</td>
        ${avisoCell}
        <td class="table-money">${formatMoney(e.transPago)}</td>
        <td class="table-money paid">${formatMoney(individualMusicianPay(e))}</td>
        <td><span class="badge-status badge-confirmed">✓ CONFIRMADO</span></td>
        <td><span class="musicians-count">👥 ${e.numMusicos || '0'}</span></td>
      </tr>
    `;
      });

      html += `
          </tbody>
        </table>
      </div>
    </div>
  `;

      container.innerHTML = html;
    }

    function renderLista() {
      const container = document.getElementById('listaView');
      container.classList.remove('loading');
      if (isPastMonth(currentMonth)) {
        container.innerHTML = `<div class="historical-month-notice">📜 ${getMonthName(SHEETS_CONFIG[currentMonth].month)} ${SHEETS_CONFIG[currentMonth].year} es histórico</div><div class="no-results">Ve a <strong>"Histórico"</strong>.</div>`;
        return;
      }
      const future = filteredEvents.filter(e => !e._isPast);
      if (!future.length) {container.innerHTML = '<div class="no-results">No hay eventos futuros</div>'; return;}
      const sorted = [...future].sort((a, b) => a._dateObj - b._dateObj);
      const byDate = {};
      for (const e of sorted) {
        const dk = `${e._dateObj.getFullYear()}-${String(e._dateObj.getMonth() + 1).padStart(2, '0')}-${String(e._dateObj.getDate()).padStart(2, '0')}`;
        if (!byDate[dk]) byDate[dk] = {displayDate: e.fecha, dayName: e.dia, events: [], dateObj: e._dateObj};
        byDate[dk].events.push(e);
      }
      let html = '';
      Object.keys(byDate).sort().forEach(dk => {
        const g = byDate[dk];
        const dayName = g.dayName || g.dateObj.toLocaleDateString('es-CO', {weekday: 'long'});
        const dayNum = g.dateObj.getDate(), monthName = g.dateObj.toLocaleDateString('es-CO', {month: 'long'});
        const eventCount = g.events.length;
        html += `<div class="weekly-section"><div class="weekly-header"><span class="calendar-icon">📅</span>${dayName.charAt(0).toUpperCase() + dayName.slice(1)}, ${dayNum} de ${monthName} (${eventCount} evento${eventCount > 1 ? 's' : ''})</div>`;
        g.events.forEach(e => {
          const avisoBadge = e._hasAviso ? `<span class="badge-aviso" style="margin-left:auto" title="${escapeHtml(e.avisos)}">⚠️</span>` : '';
          html += `<div class="event-row ${e._hasAviso ? 'has-aviso' : ''}" onclick="showModalEventById('${escapeHtml(e.id)}')">` +
            `<div class="event-row-header"><div class="event-time"><span class="clock-icon">🕐</span>${e._safe.hora}</div><span class="badge-person ${e._badgeClass}">${e._personIcon} ${e._safe.encargado || '-'}</span>${avisoBadge}</div>` +
            `<div class="event-row-body"><div class="event-detail"><span class="icon">📍</span><span title="${e._safe.lugar}">${e._safe.lugar || 'Sin lugar'}</span></div>` +
            `<div class="event-detail money payment"><span class="icon">💰</span>Pago por músico: ${formatMoney(individualMusicianPay(e))}</div>` +
            `<div class="event-detail money transport"><span class="icon">🚗</span>Transporte: ${formatMoney(e.transPago)}</div></div></div>`;
        });
        html += `</div>`;
      });
      container.innerHTML = html;
    }

    function renderAgenda() {
      document.getElementById('agendaView').innerHTML = '<div class="loading">Vista de agenda en desarrollo...</div>';
    }
