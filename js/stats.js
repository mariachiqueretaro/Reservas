// Resúmenes mensuales y estadísticas operativas.
// Usa los datos y filtros compartidos de app.js; no consulta Supabase.

    // ✅ NUEVA FUNCIÓN: Mostrar estadísticas cuando el mes está finalizando
    function renderMonthEndingStats(container, config) {
      const past = allEvents.filter(e => isCompletedEvent(e) && e._dateObj && e._dateObj.getMonth() === config.month && e._dateObj.getFullYear() === config.year);

      if (!past.length) {
        container.innerHTML = allEvents.some(e => getEventPeriod(e) === 'unconfirmed')
          ? '<div class="no-results">Hay reservas por confirmar en Histórico.</div>'
          : '<div class="loading">No hay eventos realizados este mes</div>';
        return;
      }

      // Calcular métricas del mes
      const totalGanancias = past.reduce((s, e) => s + individualMusicianPay(e), 0);
      const totalTransporte = past.reduce((s, e) => s + (parseFloat(e.transPago) || 0), 0);
      const totalEventos = past.length;
      const promedioMusicos = totalEventos ? (past.reduce((s, e) => s + (parseInt(e.numMusicos) || 0), 0) / totalEventos).toFixed(1) : 0;

      // Contar por encargado
      const porPersona = {};
      past.forEach(e => {
        const p = e.encargado || 'Sin asignar';
        if (!porPersona[p]) porPersona[p] = {count: 0, pago: 0};
        porPersona[p].count++;
        porPersona[p].pago += individualMusicianPay(e);
      });

      const topEncargado = Object.entries(porPersona).sort((a, b) => b[1].pago - a[1].pago)[0];

      // Calcular días con eventos
      const diasConEventos = new Set(past.map(e => e._dateObj?.toDateString()).filter(Boolean)).size;

      // Renderizar resumen del mes finalizado
      let html = `
    <div class="upcoming-card" style="border: 2px solid var(--success);">
      <div class="upcoming-card-header" style="background: linear-gradient(135deg, var(--success) 0%, #1b5e20 100%);">
        <span>🎉 Mes en Curso - Resumen Parcial</span>
        <span>${totalEventos} evento${totalEventos > 1 ? 's' : ''} realizado${totalEventos > 1 ? 's' : ''}</span>
      </div>
      <div class="upcoming-card-body" style="padding: 16px;">

        <!-- Métricas Principales -->
        <div class="stats-metrics-grid stats-compact-grid">
          <div style="background: var(--success-light); padding: 12px; border-radius: 8px; text-align: center; border-left: 3px solid var(--success);">
            <div style="font-size: 1.3rem; font-weight: 700; color: var(--success);">${formatMoney(totalGanancias)}</div>
            <div style="font-size: 0.75rem; color: var(--text-secondary); margin-top: 4px;">💰 Pago por músico</div>
          </div>
          <div style="background: var(--orange-light); padding: 12px; border-radius: 8px; text-align: center; border-left: 3px solid var(--orange);">
            <div style="font-size: 1.3rem; font-weight: 700; color: var(--orange);">${formatMoney(totalTransporte)}</div>
            <div style="font-size: 0.75rem; color: var(--text-secondary); margin-top: 4px;">🚗 Transporte</div>
          </div>
        </div>
        <!-- Información Adicional -->
        <div class="stats-metrics-grid stats-compact-grid">
          <div style="background: var(--bg-body); padding: 10px; border-radius: 6px; text-align: center;">
            <div style="font-size: 1.1rem; font-weight: 700; color: var(--primary);">${diasConEventos}</div>
            <div style="font-size: 0.7rem; color: var(--text-secondary);">📅 Días Activos</div>
          </div>
          ${topEncargado ? `
          <div style="background: var(--bg-body); padding: 10px; border-radius: 6px; text-align: center;">
            <div style="font-size: 0.9rem; font-weight: 700; color: var(--text-primary);">${topEncargado[0]}</div>
            <div style="font-size: 0.7rem; color: var(--text-secondary);">🏆 Top Encargado</div>
          </div>
          ` : ''}
        </div>
        <!-- Botón para ver estadísticas completas -->
        <div style="text-align: center; padding-top: 12px; border-top: 1px solid var(--border);">
          <button type="button" class="btn-primary" onclick="switchTab('estadisticas')">
            📊 Ver Estadísticas Completas
          </button>
        </div>
      </div>
    </div>
  `;

      container.innerHTML = html;
    }

    function renderStats() {
      const past = filteredEvents.filter(isCompletedEvent), fut = filteredEvents.filter(e => getEventPeriod(e) === 'future');
      const unconfirmed = filteredEvents.filter(e => getEventPeriod(e) === 'unconfirmed');
      const total = past.reduce((s, e) => s + individualMusicianPay(e), 0);

      document.getElementById('statsIcons').innerHTML =
        `<span><span class="icon">✅</span><div><div class="value">${past.length}</div><div class="label">Realizados</div></div></span>` +
        `<span><span class="icon">⏳</span><div><div class="value">${fut.length}</div><div class="label">Pendientes</div></div></span>` +
        (unconfirmed.length ? `<span><span class="icon">⏳</span><div><div class="value">${unconfirmed.length}</div><div class="label">Por confirmar</div></div></span>` : '') +
        `<span><span class="icon">💰</span><div><div class="value">${formatMoney(total)}</div><div class="label">Total pago por músico</div></div></span>`;
    }

    function renderMonthResume() {
      const container = document.getElementById('monthResumeContainer'), c = SHEETS_CONFIG[currentMonth];
      const past = filteredEvents.filter(isCompletedEvent);
      if (!past.length) {container.innerHTML = ''; return;}
      const tTrans = past.reduce((s, e) => s + (parseFloat(e.transPago) || 0), 0), tGan = past.reduce((s, e) => s + individualMusicianPay(e), 0);
      const uniq = new Set(past.map(e => e.encargado).filter(Boolean)).size;
      container.innerHTML = `<div class="month-resume"><div class="month-resume-header">📊 Resumen de ${getMonthName(c.month)} ${c.year}</div><div class="resume-cards">` +
        `<div class="resume-card"><span class="resume-card-value">${past.length}</span><span class="resume-card-label">Serenatas Realizadas</span></div>` +
        `<div class="resume-card"><span class="resume-card-value">${formatMoney(tTrans)}</span><span class="resume-card-label">Total Transporte</span></div>` +
        `<div class="resume-card"><span class="resume-card-value">${formatMoney(tGan)}</span><span class="resume-card-label">Total pago por músico</span></div>` +
        `<div class="resume-card"><span class="resume-card-value">${uniq}</span><span class="resume-card-label">Músicos Encargados</span></div></div></div>`;
    }
