// Vista mensual, detalle por día y resumen semanal.
// Utiliza el estado compartido de app.js y los detalles de reservations.js.

    // ========================================
    // 🎨 CALENDARIO
    // ========================================
    function renderCalendarLegend() {
      const container = document.getElementById('calendarLegend');
      const personas = [...new Set(allEvents.map(e => e.encargado?.toLowerCase().trim()).filter(Boolean))];
      if (personas.length === 0) {
        container.innerHTML = '<span class="legend-item"><span class="legend-dot" style="background:var(--primary)"></span>Sin eventos</span>';
        return;
      }
      container.innerHTML = personas.map(p => {
        const color = PERSON_COLORS[p] || PERSON_COLORS.default;
        const name = p.charAt(0).toUpperCase() + p.slice(1);
        return `<span class="legend-item"><span class="legend-dot" style="background:${color}"></span>${escapeHtml(name)}</span>`;
      }).join('');
    }

    function renderCalendario() {
      const grid = document.getElementById('calendarGrid');
      const empty = document.getElementById('calendarEmpty');
      const config = SHEETS_CONFIG[currentMonth];
      const calendarTitle = document.querySelector('.calendar-title');
      if (calendarTitle) calendarTitle.textContent = `📅 Calendario - ${config.label}`;

      const events = filteredEvents.filter(e =>
        e._dateObj &&
        e._dateObj.getMonth() === config.month &&
        e._dateObj.getFullYear() === config.year
      );

      if (events.length === 0) {
        grid.style.display = 'none';
        empty.style.display = 'block';
        return;
      }
      grid.style.display = 'grid';
      empty.style.display = 'none';

      const eventsByDay = {};
      events.forEach(e => {
        const day = e._dateObj.getDate();
        if (!eventsByDay[day]) eventsByDay[day] = [];
        eventsByDay[day].push(e);
      });

      const daysInMonth = new Date(config.year, config.month + 1, 0).getDate();
      const firstDay = new Date(config.year, config.month, 1).getDay();
      const today = new Date();
      const isCurrentMonthView = isCurrentMonth(currentMonth);

      const dayNames = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];

      let html = '';
      dayNames.forEach(name => {html += `<div class="calendar-weekday">${name}</div>`;});

      for (let i = 0; i < firstDay; i++) {html += `<div class="calendar-day empty"></div>`;}

      for (let day = 1; day <= daysInMonth; day++) {
        const dayEvents = eventsByDay[day] || [];
        const eventDate = new Date(config.year, config.month, day);
        const isToday = isCurrentMonthView && eventDate.toDateString() === today.toDateString();
        const isPast = eventDate < today && !isToday;
        const hasEvents = dayEvents.length > 0;

        const eventDots = hasEvents ? dayEvents.slice(0, 4).map(e => {
          const hasAvisoClass = e._hasAviso ? 'has-aviso' : '';
          return `<span class="event-dot ${hasAvisoClass}" style="background:${e._personColor}" title="${e._safe.encargado}: ${e._safe.hora} - ${e._safe.lugar}${e._hasAviso ? ' ⚠️ ' + e._safe.avisos : ''}"></span>`;
        }).join('') : '';

        const moreBadge = dayEvents.length > 4 ? `<span class="event-count-badge">+${dayEvents.length - 4}</span>` : '';

        // 🆕 CAMBIO: Ahora abre un modal en lugar del dayPanel
        html += `
          <div class="calendar-day ${isToday ? 'today' : ''} ${isPast ? 'past' : ''} ${hasEvents ? 'has-events' : ''}"
               data-day="${day}"
               onclick="${hasEvents ? `showModalDayEvents(${day})` : ''}"
               tabindex="${hasEvents ? 0 : -1}"
               ${hasEvents ? 'role="button"' : ''}>
            <span class="calendar-day-number">${day}</span>
            ${moreBadge}
            <div class="day-events-indicator">${eventDots}</div>
          </div>
        `;
      }

      grid.innerHTML = html;

      // Renderizar resumen de ganancias semanales debajo del calendario
      renderWeeklyEarningsSummary(config, events);
    }


    // 🆕 NUEVA FUNCIÓN: Mostrar modal con todos los eventos de un día
    window.showModalDayEvents = function (day) {
      const config = SHEETS_CONFIG[currentMonth];

      const dayEvents = filteredEvents.filter(e =>
        e._dateObj &&
        e._dateObj.getDate() === day &&
        e._dateObj.getMonth() === config.month &&
        e._dateObj.getFullYear() === config.year
      ).sort((a, b) => a._dateObj - b._dateObj);

      if (dayEvents.length === 0) return;

      const modal = document.getElementById('eventModal');
      const modalBody = document.getElementById('modalBody');
      const modalHeader = modal.querySelector('.modal-header h3');

      // Cambiar el título del modal
      const dateObj = new Date(config.year, config.month, day);
      const dayName = dateObj.toLocaleDateString('es-CO', {weekday: 'long'});
      const monthName = dateObj.toLocaleDateString('es-CO', {month: 'long'});

      modalHeader.innerHTML = `📅 ${dayName.charAt(0).toUpperCase() + dayName.slice(1)} ${day} de ${monthName}`;

      // Calcular totales del día
      const totalPago = dayEvents.reduce((sum, e) => sum + individualMusicianPay(e), 0);
      const totalTransporte = dayEvents.reduce((sum, e) => sum + (parseFloat(e.transPago) || 0), 0);
      const totalMusicos = dayEvents.reduce((sum, e) => sum + (parseInt(e.numMusicos) || 0), 0);

      let html = `
        <div style="background: var(--primary-light); border-left: 4px solid var(--primary); padding: 14px 16px; border-radius: var(--radius-sm); margin-bottom: 20px;">
          <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 12px;">
            <div>
              <div style="font-size: 0.85rem; color: var(--text-secondary); font-weight: 600; margin-bottom: 4px;">RESUMEN DEL DÍA</div>
              <div style="font-size: 1.1rem; font-weight: 700; color: var(--text-primary);">
                ${dayEvents.length} evento${dayEvents.length > 1 ? 's' : ''} programado${dayEvents.length > 1 ? 's' : ''}
              </div>
            </div>
            <div style="display: flex; gap: 16px; flex-wrap: wrap;">
              <div style="text-align: center;">
                <div style="font-size: 0.75rem; color: var(--text-secondary);">💰 Total pago por músico</div>
                <div style="font-size: 1rem; font-weight: 700; color: var(--success);">${formatMoney(totalPago)}</div>
              </div>
              <div style="text-align: center;">
                <div style="font-size: 0.75rem; color: var(--text-secondary);">🚗 Transporte</div>
                <div style="font-size: 1rem; font-weight: 700; color: var(--orange);">${formatMoney(totalTransporte)}</div>
              </div>
            </div>
          </div>
        </div>

        <div style="display: flex; flex-direction: column; gap: 12px;">
      `;

      dayEvents.forEach(event => {
        const badgeClass = getPersonBadgeClassCached(event.encargado);
        const personColor = event._personColor;
        const avisoBadge = event._hasAviso ? `<span class="badge-aviso" title="${escapeHtml(event.avisos)}">⚠️ Aviso</span>` : '';

        html += `
          <div style="background: white; border: 1px solid var(--border); border-left: 4px solid ${personColor}; border-radius: var(--radius-sm); padding: 14px; cursor: pointer; transition: var(--transition);"
               onclick="showModalEventById('${escapeHtml(event.id)}')"
               onmouseover="this.style.transform='translateX(4px)'; this.style.boxShadow='var(--shadow-hover)';"
               onmouseout="this.style.transform=''; this.style.boxShadow='';">

            <div style="display: flex; justify-content: space-between; align-items: start; margin-bottom: 10px; flex-wrap: wrap; gap: 8px;">
              <div style="display: flex; align-items: center; gap: 10px; flex: 1;">
                <span style="font-size: 1.3rem; font-weight: 700; color: var(--text-primary); min-width: 60px;">🕐 ${event._safe.hora}</span>
                <span class="badge-person ${badgeClass}" style="font-size: 0.8rem;">
                  ${event._personIcon} ${event._safe.encargado || '-'}
                </span>
                ${avisoBadge}
              </div>
              <span style="font-size: 0.75rem; color: var(--text-muted); font-weight: 600;">
                ${event._isPast ? '✅ Realizado' : '⏳ Pendiente'}
              </span>
            </div>

            <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 8px; font-size: 0.85rem;">
              <div style="display: flex; align-items: center; gap: 6px; color: var(--text-secondary);">
                <span>📍</span>
                <span style="overflow: hidden; text-overflow: ellipsis; white-space: nowrap;" title="${escapeHtml(event.lugar)}">
                  ${event._safe.lugar || 'Sin lugar'}
                </span>
              </div>
              <div style="display: flex; align-items: center; gap: 6px; color: var(--success); font-weight: 600;">
                <span>💰</span>
                <span>${formatMoney(individualMusicianPay(event))}</span>
              </div>
              <div style="display: flex; align-items: center; gap: 6px; color: var(--orange); font-weight: 600;">
                <span>🚗</span>
                <span>${formatMoney(event.transPago)}</span>
              </div>
              <div style="display: flex; align-items: center; gap: 6px; color: var(--text-secondary);">
                <span>👥</span>
                <span>${event.numMusicos || '0'} músicos</span>
              </div>
            </div>

            ${event._safe.notas ? `
              <div style="margin-top: 8px; padding-top: 8px; border-top: 1px solid var(--border-light); font-size: 0.8rem; color: var(--text-secondary);">
                <strong>Notas:</strong> ${event._safe.notas}
              </div>
            ` : ''}

            <div style="margin-top: 10px; text-align: right;">
              <span style="font-size: 0.75rem; color: var(--primary); font-weight: 600;">
                Ver detalles completos →
              </span>
            </div>
          </div>
        `;
      });

      html += `</div>`;

      modalBody.innerHTML = html;
      modal.classList.add('active');
      document.body.style.overflow = 'hidden';
    };

    // 🆕 NUEVA FUNCIÓN: Resumen de ganancias semanales para el calendario
    function renderWeeklyEarningsSummary(config, events) {
      // Crear o actualizar el contenedor de ganancias semanales
      let weeklySummaryContainer = document.getElementById('weeklyEarningsSummary');
      if (!weeklySummaryContainer) {
        weeklySummaryContainer = document.createElement('div');
        weeklySummaryContainer.id = 'weeklyEarningsSummary';
        weeklySummaryContainer.style.marginTop = '20px';
        document.querySelector('.calendar-container').appendChild(weeklySummaryContainer);
      }

      // Filtrar solo eventos pasados (realizados)
      const pastEvents = events.filter(e => e._isPast);

      if (pastEvents.length === 0) {
        weeklySummaryContainer.innerHTML = '';
        return;
      }

      // Calcular ganancias por semana
      const gananciasPorSemana = {1: 0, 2: 0, 3: 0, 4: 0, 5: 0};
      const eventosPorSemana = {1: 0, 2: 0, 3: 0, 4: 0, 5: 0};

      pastEvents.forEach(e => {
        if (e._dateObj) {
          const dayOfMonth = e._dateObj.getDate();
          const weekNum = Math.ceil(dayOfMonth / 7);
          gananciasPorSemana[weekNum] += individualMusicianPay(e);
          eventosPorSemana[weekNum] += 1;
        }
      });

      const totalGananciasSemanal = Object.values(gananciasPorSemana).reduce((a, b) => a + b, 0);

      // Renderizar el resumen
      let html = `
        <div class="table-section" style="padding:16px; border-left: 4px solid var(--success);">
          <h3 style="margin-bottom:16px; font-size:1.05rem; color:var(--text-primary); display:flex; align-items:center; gap:8px; flex-wrap: wrap;">
            ✅ Pago por músico por semana (solo eventos realizados)
            <span style="font-size:0.85rem; font-weight:600; color:var(--success); background:var(--success-light); padding:4px 10px; border-radius:12px; border: 1px solid var(--success);">
              Total por músico: ${formatMoney(totalGananciasSemanal)}
            </span>
          </h3>
          <div style="display:flex; flex-direction:column; gap:14px;">
      `;

      [1, 2, 3, 4, 5].forEach(w => {
        const monto = gananciasPorSemana[w];
        const cantidadEvt = eventosPorSemana[w];
        const pct = totalGananciasSemanal > 0 ? (monto / totalGananciasSemanal) * 100 : 0;
        const diasRango = w === 1 ? '1-7' : w === 2 ? '8-14' : w === 3 ? '15-21' : w === 4 ? '22-28' : '29-31';
        const barColor = monto > 0 ? 'linear-gradient(90deg, var(--success) 0%, #2e7d32 100%)' : 'var(--border)';

        html += `
          <div style="display:flex; align-items:center; gap:12px;">
            <div style="min-width:110px; display:flex; flex-direction:column;">
              <span style="font-size:0.95rem; color:var(--text-primary); font-weight:700;">Semana ${w}</span>
              <span style="font-size:0.75rem; color:var(--text-muted);">Días ${diasRango}</span>
            </div>

            <div style="flex:1; background:var(--bg-body); border-radius:8px; height:18px; overflow:hidden; position:relative; border: 1px solid var(--border-light);">
              <div style="background:${barColor}; height:100%; width:${pct}%; transition:width 0.5s ease-out; border-radius:8px; display:flex; align-items:center; justify-content:flex-end; padding-right:8px;">
                ${pct > 15 ? `<span style="font-size:0.75rem; color:white; font-weight:700; text-shadow: 0 1px 2px rgba(0,0,0,0.3);">${pct.toFixed(0)}%</span>` : ''}
              </div>
            </div>

            <div style="min-width:130px; text-align:right; display:flex; flex-direction:column; align-items:flex-end;">
              <span style="font-size:1.05rem; font-weight:800; color:${monto > 0 ? 'var(--success)' : 'var(--text-muted)'};">
                ${monto > 0 ? formatMoney(monto) : '$0'}
              </span>
              <span style="font-size:0.75rem; color:var(--text-secondary); font-weight:600;">
                ${cantidadEvt} evento${cantidadEvt !== 1 ? 's' : ''} realizado${cantidadEvt !== 1 ? 's' : ''}
              </span>
            </div>
          </div>
        `;
      });

      html += `
          </div>
        </div>
      `;

      weeklySummaryContainer.innerHTML = html;
    }

    window.showDayPanel = function (day) {
      const config = SHEETS_CONFIG[currentMonth];
      const events = filteredEvents.filter(e =>
        e._dateObj &&
        e._dateObj.getDate() === day &&
        e._dateObj.getMonth() === config.month &&
        e._dateObj.getFullYear() === config.year
      ).sort((a, b) => a._dateObj - b._dateObj);

      const panel = document.getElementById('dayPanel');
      const list = document.getElementById('dayEventsList');
      const title = document.getElementById('dayPanelTitle');

      title.textContent = `📅 ${day} de ${getMonthName(config.month)}`;

      if (!events.length) {
        list.innerHTML = '<p class="no-results" style="padding:12px;text-align:center">Sin eventos</p>';
      } else {
        list.innerHTML = events.map(e => {
          const badgeClass = getPersonBadgeClassCached(e.encargado);
          const personColor = e._personColor;
          const borderClass = e.encargado?.toLowerCase().includes('tatan') ? 'tatan' :
            e.encargado?.toLowerCase().includes('cacho') ? 'cacho' :
              e.encargado?.toLowerCase().includes('andres') ? 'andres' :
                e.encargado?.toLowerCase().includes('alqui') ? 'alqui' :
                  e.encargado?.toLowerCase().includes('ricardo') ? 'ricardo' : 'default';
          const avisoClass = e._hasAviso ? 'has-aviso' : '';
          const avisoBadge = e._hasAviso ? `<span class="badge-aviso" style="margin-left:auto;font-size:0.65rem" title="${escapeHtml(e.avisos)}">⚠️</span>` : '';

          return `
            <div class="day-event-item ${borderClass} ${avisoClass}" onclick="showModalEventById('${escapeHtml(e.id)}');closeDayPanel();" role="button" tabindex="0">
              <span class="day-event-time">🕐 ${e._safe.hora}</span>
              <span class="day-event-place" title="${e._safe.lugar}">${e._safe.lugar || 'Sin lugar'}</span>
              <span class="day-event-badge" style="background:${personColor}">${e._safe.encargado || '-'}</span>
              ${avisoBadge}
            </div>
          `;
        }).join('');
      }

      panel.classList.add('active');
      panel.scrollIntoView({behavior: 'smooth', block: 'nearest'});
    };

    function closeDayPanel() {
      document.getElementById('dayPanel').classList.remove('active');
    }
