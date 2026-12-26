// Estadísticas detalladas de la pestaña activa.
    function renderEstadisticas() {
      const container = document.getElementById('estadisticasView');
      container.classList.remove('loading');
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
            <div class="stats-distribution-row">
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
    <div class="stats-metrics-grid">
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
    <div class="stats-metrics-grid">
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
  <div class="stats-analysis-grid">

    <!-- 👤 POR ENCARGADO -->
    <div class="table-section" style="padding:14px;">
      <h3 style="margin-bottom:12px; font-size:1rem; color:var(--text-primary);">${analisisLabel}</h3>
      ${Object.keys(porPersona).length === 0 ? '<p style="color:var(--text-muted);font-size:0.85rem;text-align:center;">Sin datos</p>' :
          Object.entries(porPersona).sort((a, b) => b[1].pago - a[1].pago).map(([p, d]) => {
            const pct = totalAnalisis ? ((d.pago / totalAnalisis) * 100).toFixed(1) : 0;
            return `<div style="margin-bottom:10px;">
            <div class="stats-manager-row">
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
  <div class="stats-analysis-grid">

    <!-- 📌 INDICADORES DEL MES -->
    <div class="table-section" style="padding:14px;">
      <h3 style="margin-bottom:12px; font-size:1rem; color:var(--text-primary);">📌 Indicadores del Mes</h3>
      <div class="stats-indicators-grid">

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
