// Resúmenes mensuales y estadísticas operativas.
// Usa los datos y filtros compartidos de app.js; no consulta Supabase.

    // ✅ NUEVA FUNCIÓN: Mostrar estadísticas cuando el mes está finalizando
    function renderMonthEndingStats(container, config) {
      const past = allEvents.filter(e => e._isPast && e._dateObj && e._dateObj.getMonth() === config.month && e._dateObj.getFullYear() === config.year);

      if (!past.length) {
        container.innerHTML = '<div class="loading">No hay eventos este mes</div>';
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
        <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(120px, 1fr)); gap: 10px; margin-bottom: 16px;">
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
        <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 10px; margin-bottom: 16px;">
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
          <button onclick="switchTab('estadisticas')" style="background: var(--purple); color: white; border: none; padding: 10px 20px; border-radius: 6px; font-weight: 600; cursor: pointer; font-size: 0.85rem; transition: var(--transition);">
            📊 Ver Estadísticas Completas
          </button>
        </div>
      </div>
    </div>
  `;

      container.innerHTML = html;
    }

    function renderStats() {
      const past = filteredEvents.filter(e => e._isPast), fut = filteredEvents.filter(e => !e._isPast);
      const total = past.reduce((s, e) => s + individualMusicianPay(e), 0);
      const eventosConAvisos = filteredEvents.filter(e => e._hasAviso).length;

      document.getElementById('statsIcons').innerHTML =
        `<span><span class="icon">✅</span><div><div class="value">${past.length}</div><div class="label">Realizados</div></div></span>` +
        `<span><span class="icon">⏳</span><div><div class="value">${fut.length}</div><div class="label">Pendientes</div></div></span>` +
        `<span><span class="icon">💰</span><div><div class="value">${formatMoney(total)}</div><div class="label">Total pago por músico</div></div></span>`;
    }

    function renderMonthResume() {
      const container = document.getElementById('monthResumeContainer'), c = SHEETS_CONFIG[currentMonth];
      const past = filteredEvents.filter(e => e._isPast);
      if (!past.length) {container.innerHTML = ''; return;}
      const tTrans = past.reduce((s, e) => s + (parseFloat(e.transPago) || 0), 0), tGan = past.reduce((s, e) => s + individualMusicianPay(e), 0);
      const uniq = new Set(past.map(e => e.encargado).filter(Boolean)).size;
      container.innerHTML = `<div class="month-resume"><div class="month-resume-header">📊 Resumen de ${getMonthName(c.month)} ${c.year}</div><div class="resume-cards">` +
        `<div class="resume-card"><span class="resume-card-value">${past.length}</span><span class="resume-card-label">Serenatas Realizadas</span></div>` +
        `<div class="resume-card"><span class="resume-card-value">${formatMoney(tTrans)}</span><span class="resume-card-label">Total Transporte</span></div>` +
        `<div class="resume-card"><span class="resume-card-value">${formatMoney(tGan)}</span><span class="resume-card-label">Total pago por músico</span></div>` +
        `<div class="resume-card"><span class="resume-card-value">${uniq}</span><span class="resume-card-label">Músicos Encargados</span></div></div></div>`;
    }

    function renderEstadisticas() {
      const container = document.getElementById('estadisticasView');
      const searchTerm = document.getElementById('searchInput')?.value?.trim() || '';
      const events = filteredEvents;

      if (!events.length) {
        container.innerHTML = searchTerm
          ? `<div class="no-results">🔍 No hay coincidencias para "${escapeHtml(searchTerm)}"</div>`
          : '<div class="no-results">📭 No hay datos para mostrar estadísticas</div>';
        return;
      }

      // --- FILTROS POR ESTADO ---
      const past = events.filter(e => e._isPast);
      const future = events.filter(e => !e._isPast);
      const isFutureOnly = future.length > 0 && past.length === 0;

      // --- MÉTRICAS PRINCIPALES ---
      const totalGanancias = past.reduce((s, e) => s + individualMusicianPay(e), 0);
      const totalTransporte = past.reduce((s, e) => s + (parseFloat(e.transPago) || 0), 0);
      const ingresoProyectado = future.reduce((s, e) => s + individualMusicianPay(e), 0);
      const transporteProyectado = future.reduce((s, e) => s + (parseFloat(e.transPago) || 0), 0);
      const eventosPendientes = future.length;
      const eventosRealizados = past.length;

      // --- POR ENCARGADO (adaptativo) ---
      const porPersona = {};
      const eventosParaAnalisis = isFutureOnly ? future : past;
      eventosParaAnalisis.forEach(e => {
        const p = e.encargado || 'Sin asignar';
        if (!porPersona[p]) porPersona[p] = {count: 0, pago: 0, transporte: 0};
        porPersona[p].count++;
        porPersona[p].pago += individualMusicianPay(e);
        porPersona[p].transporte += parseFloat(e.transPago) || 0;
      });

      // --- POR DÍA DE SEMANA (adaptativo) ---
      const diasSemana = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
      const porDia = new Array(7).fill(0);
      eventosParaAnalisis.forEach(e => {if (e._dateObj) porDia[e._dateObj.getDay()]++;});
      const maxDia = Math.max(...porDia, 1);

      // --- KPIs ---
      const totalEventos = events.length;
      const conAvisos = events.filter(e => e._hasAviso).length;
      const pctAvisos = totalEventos ? ((conAvisos / totalEventos) * 100).toFixed(1) : 0;
      const pctCompletados = totalEventos ? ((past.length / totalEventos) * 100).toFixed(1) : 0;

      // --- DISTRIBUCIÓN DE MÚSICOS ---
      const musicosDist = {};
      events.forEach(e => {
        const num = parseInt(e.numMusicos) || 0;
        musicosDist[num] = (musicosDist[num] || 0) + 1;
      });

      let musicosDistHTML = '';
      const sortedMusicos = Object.keys(musicosDist).sort((a, b) => parseInt(a) - parseInt(b));
      sortedMusicos.forEach(num => {
        const count = musicosDist[num];
        const pct = ((count / totalEventos) * 100).toFixed(1);
        musicosDistHTML += `
          <div style="margin-bottom:6px;">
            <div style="display:flex; justify-content:space-between; align-items:center; font-size:0.8rem; margin-bottom:2px;">
              <span style="font-weight:600; color:var(--text-primary);">👥 ${num} Músicos</span>
              <span style="color:var(--text-secondary); font-weight:600;">${pct}% (${count})</span>
            </div>
            <div style="background:var(--border); border-radius:4px; height:6px; overflow:hidden;">
              <div style="background:var(--success); height:100%; width:${pct}%; transition:width 0.3s;"></div>
            </div>
          </div>
        `;
      });

      // --- ETIQUETA ADAPTATIVA ---
      const analisisLabel = isFutureOnly ? '🔮 Proyección por Encargado' : '👤 Por Encargado';
      const analisisDiaLabel = isFutureOnly ? '📅 Eventos Proyectados por Día' : '📅 Eventos por Día';
      const totalAnalisis = isFutureOnly ? ingresoProyectado : totalGanancias;

      // --- RENDER ---
      let html = '';

      // 💰 BLOQUE SUPERIOR - Adaptativo
      if (isFutureOnly) {
        // 📅 SOLO MES FUTURO: Mostrar proyecciones
        html += `
    <div style="display:grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap:12px; margin-bottom:20px;">
      <div class="resume-card" style="background:var(--primary); color:white;">
        <span class="resume-card-value">${formatMoney(ingresoProyectado)}</span>
        <span class="resume-card-label">💵 Ingreso Proyectado Por Musico</span>
      </div>
      <div class="resume-card" style="background:var(--orange); color:white;">
        <span class="resume-card-value">${formatMoney(transporteProyectado)}</span>
        <span class="resume-card-label">🚗 Transporte Proyectado</span>
      </div>
      <div class="resume-card" style="background:var(--purple); color:white;">
        <span class="resume-card-value">${eventosPendientes}</span>
        <span class="resume-card-label">📅 Eventos Programados</span>
      </div>
    </div>`;
      } else {
        // ✅ MES PASADO O MIXTO: Mostrar resultados reales + proyección
        html += `
    <div style="display:grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap:12px; margin-bottom:20px;">
      <div class="resume-card" style="background:var(--success); color:white;">
        <span class="resume-card-value">${formatMoney(totalGanancias)}</span>
        <span class="resume-card-label">✅ Total pago por músico</span>
      </div>
      <div class="resume-card" style="background:var(--orange); color:white;">
        <span class="resume-card-value">${formatMoney(totalTransporte)}</span>
        <span class="resume-card-label">🚗 Transporte Gastado</span>
      </div>
      <div class="resume-card" style="background:var(--primary); color:white;">
        <span class="resume-card-value">${formatMoney(ingresoProyectado)}</span>
        <span class="resume-card-label">💵 Ingreso Proyectado</span>
      </div>
      <div class="resume-card" style="background:var(--purple); color:white;">
        <span class="resume-card-value">${eventosPendientes}</span>
        <span class="resume-card-label">📅 Eventos Pendientes</span>
      </div>
    </div>`;
      }

      // 📊 ANÁLISIS OPERATIVO
      html += `
  <div style="display:grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap:16px; margin-bottom:20px;">

    <!-- 👤 POR ENCARGADO -->
    <div class="table-section" style="padding:14px;">
      <h3 style="margin-bottom:12px; font-size:1rem; color:var(--text-primary);">${analisisLabel}</h3>
      ${Object.keys(porPersona).length === 0 ? '<p style="color:var(--text-muted);font-size:0.85rem;text-align:center;">Sin datos</p>' :
          Object.entries(porPersona).sort((a, b) => b[1].pago - a[1].pago).map(([p, d]) => {
            const pct = totalAnalisis ? ((d.pago / totalAnalisis) * 100).toFixed(1) : 0;
            return `<div style="margin-bottom:10px;">
            <div style="display:flex; justify-content:space-between; font-size:0.85rem; margin-bottom:4px;">
              <span style="font-weight:600;">${escapeHtml(p)}</span>
              <span style="color:var(--text-secondary);">${d.count} evt. | ${formatMoney(d.pago)}</span>
            </div>
            <div style="background:var(--bg-body); border-radius:4px; height:8px; overflow:hidden;">
              <div style="background:${getPersonColor(p)}; height:100%; width:${pct}%; transition:width 0.3s;"></div>
            </div>
          </div>`;
          }).join('')}
    </div>

    <!-- 📅 POR DÍA DE SEMANA -->
    <div class="table-section" style="padding:14px;">
      <h3 style="margin-bottom:12px; font-size:1rem; color:var(--text-primary);">${analisisDiaLabel}</h3>
      <div style="display:flex; flex-direction:column; gap:8px;">
        ${diasSemana.map((d, i) => {
            const w = maxDia ? (porDia[i] / maxDia) * 100 : 0;
            return `<div style="display:flex; align-items:center; gap:8px;">
              <span style="min-width:80px; font-size:0.85rem; color:var(--text-secondary);">${d}</span>
              <div style="flex:1; background:var(--bg-body); border-radius:4px; height:10px; overflow:hidden;">
                <div style="background:${porDia[i] === 0 ? 'transparent' : 'var(--primary)'}; height:100%; width:${w}%; transition:width 0.3s;"></div>
              </div>
              <span style="min-width:24px; text-align:right; font-size:0.8rem; font-weight:600;">${porDia[i]}</span>
            </div>`;
          }).join('')}
      </div>
    </div>
  </div>

  <!-- 📌 INDICADORES CLAVE Y DISTRIBUCIÓN -->
  <div style="display:grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap:16px; margin-bottom:20px;">

    <!-- 📌 INDICADORES DEL MES -->
    <div class="table-section" style="padding:14px;">
      <h3 style="margin-bottom:12px; font-size:1rem; color:var(--text-primary);">📌 Indicadores del Mes</h3>
      <div style="display:grid; grid-template-columns: 1fr 1fr; gap:10px;">

        <!-- 🔊 Pago Mensual de Sonido -->
        <div style="background:var(--bg-body); padding:10px; border-radius:8px; text-align:center;">
          <div style="font-size:1.2rem; font-weight:700; color:var(--teal);">
            ${formatMoney(eventosParaAnalisis.length * 20000)}
          </div>
          <div style="font-size:0.75rem; color:var(--text-secondary);">🔊 Sonido (${isFutureOnly ? 'Proy.' : 'Real'})</div>
        </div>

        <!-- 📅 Días con Eventos -->
        <div style="background:var(--bg-body); padding:10px; border-radius:8px; text-align:center;">
          <div style="font-size:1.2rem; font-weight:700; color:var(--primary);">
            ${new Set(events.map(e => e._dateObj?.toDateString()).filter(Boolean)).size}
          </div>
          <div style="font-size:0.75rem; color:var(--text-secondary);">📅 Días Activos</div>
        </div>

        <!-- 🚨 Eventos con Avisos -->
        <div style="background:var(--bg-body); padding:10px; border-radius:8px; text-align:center;">
          <div style="font-size:1.2rem; font-weight:700; color:var(--warning);">${conAvisos}</div>
          <div style="font-size:0.75rem; color:var(--text-secondary);">🚨 Con Avisos</div>
        </div>

        <!-- ✅ % Completados -->
        <div style="background:var(--bg-body); padding:10px; border-radius:8px; text-align:center;">
          <div style="font-size:1.2rem; font-weight:700; color:var(--success);">${pctCompletados}%</div>
          <div style="font-size:0.75rem; color:var(--text-secondary);">✅ Completados</div>
        </div>

      </div>
    </div>

    <!-- 👥 DISTRIBUCIÓN DE MÚSICOS -->
    <div class="table-section" style="padding:14px;">
      <h3 style="margin-bottom:12px; font-size:1rem; color:var(--text-primary);">👥 Distribución de Músicos</h3>
      ${musicosDistHTML || '<div style="font-size:0.85rem; color:var(--text-secondary); text-align:center; padding:12px;">Sin datos de músicos</div>'}
    </div>

  </div>
</div>
`;

      container.innerHTML = html;
    }
