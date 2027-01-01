// Estadísticas detalladas de la pestaña activa.
    // Un importe ausente (incluidos los datos privados no visibles) no equivale a cero.
    function summarizeRecordedSound(events) {
      let total = 0, available = 0;
      for (const event of events) {
        const raw = event.pagoSonido;
        if (raw == null || String(raw).trim() === '') continue;
        const value = Number(raw);
        if (!Number.isFinite(value) || value < 0) continue;
        total += value;
        available++;
      }
      return {total, available, count: events.length};
    }

    function summarizeManagersByPeriod(events) {
      const managers = new Map();
      for (const event of events) {
        const kind = getEventPeriod(event);
        if (kind !== 'past' && kind !== 'future') continue;
        const name = String(event.encargado || '').trim() || 'Sin asignar';
        if (!managers.has(name)) managers.set(name, {name, past: {count: 0, pago: 0}, future: {count: 0, pago: 0}});
        const period = managers.get(name)[kind];
        period.count++;
        period.pago += individualMusicianPay(event);
      }
      return [...managers.values()].sort((a, b) =>
        (b.past.pago + b.future.pago) - (a.past.pago + a.future.pago));
    }

    // Cada porcentaje se calcula sobre las serenatas del encargado en el período correspondiente.
    function summarizeManagerMusicianCounts(events) {
      const managers = new Map();
      for (const event of events) {
        const name = String(event.encargado || '').trim() || 'Sin asignar';
        const value = Number(event.numMusicos);
        const musicians = Number.isInteger(value) && value > 0 ? value : null;
        if (!managers.has(name)) managers.set(name, {name, total: 0, counts: new Map()});
        const manager = managers.get(name);
        manager.total++;
        manager.counts.set(musicians, (manager.counts.get(musicians) || 0) + 1);
      }
      return [...managers.values()]
        .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name, 'es'))
        .map(({name, total, counts}) => ({
          name, total,
          groups: [...counts.entries()]
            .sort(([a], [b]) => (a ?? Infinity) - (b ?? Infinity))
            .map(([musicians, count]) => ({musicians, count, percent: count / total * 100}))
        }));
    }

    function renderManagerMusicianDistribution(events, label, color) {
      const managers = summarizeManagerMusicianCounts(events);
      if (!managers.length) return '';
      return `<div style="margin-bottom:12px;">
        <h4 style="font-size:0.85rem; color:var(--text-secondary); margin:0 0 10px;">${label}</h4>
        ${managers.map(manager => `<div style="margin-bottom:12px; padding-bottom:10px; border-bottom:1px solid var(--border);">
          <div class="stats-manager-row" style="font-weight:600;">
            <span>${escapeHtml(manager.name)}</span>
            <span>${manager.total} serenata${manager.total === 1 ? '' : 's'}</span>
          </div>
          ${manager.groups.map(group => `<div style="margin-top:6px;">
            <div class="stats-distribution-row">
              <span>${group.musicians === null ? 'Sin cantidad registrada' : group.musicians + (group.musicians === 1 ? ' músico' : ' músicos')}</span>
              <span style="font-weight:600;">${group.count} ${group.count === 1 ? 'serenata' : 'serenatas'} · ${group.percent.toFixed(1)}%</span>
            </div>
            <div style="background:var(--border); height:6px; border-radius:4px; overflow:hidden;" aria-hidden="true">
              <div style="background:${color}; height:100%; width:${group.percent}%;"></div>
            </div>
          </div>`).join('')}
        </div>`).join('')}
      </div>`;
    }

    function renderSoundMetric(events, label) {
      const {total, available, count} = summarizeRecordedSound(events);
      return `<div style="background:var(--bg-body); padding:10px; border-radius:8px; text-align:center;">
        <div style="font-size:1.2rem; font-weight:700; color:var(--teal);">${available ? formatMoney(total) : 'Sin datos'}</div>
        <div style="font-size:0.75rem; color:var(--text-secondary);">🔊 ${label}</div>
        ${available < count ? `<div style="font-size:0.75rem; color:var(--text-secondary);">${available} de ${count} importes disponibles</div>` : ''}
      </div>`;
    }

    function renderManagerPeriod(period, label, total, color) {
      const pct = total ? Math.min(100, (period.pago / total) * 100) : 0;
      return `<div style="margin-top:6px;">
        <div class="stats-manager-row">
          <span style="color:var(--text-secondary); font-size:0.8rem;">${label}</span>
          <span>${period.count} evt. | ${formatMoney(period.pago)}</span>
        </div>
        <div style="background:var(--bg-body); border-radius:4px; height:8px; overflow:hidden;">
          <div style="background:${color}; height:100%; width:${pct}%;"></div>
        </div>
      </div>`;
    }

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
      const past = events.filter(isCompletedEvent);
      const future = events.filter(e => getEventPeriod(e) === 'future');
      const unconfirmed = events.filter(e => getEventPeriod(e) === 'unconfirmed');
      const isFutureOnly = future.length > 0 && past.length === 0;

      // --- MÉTRICAS PRINCIPALES ---
      const totalGanancias = past.reduce((s, e) => s + individualMusicianPay(e), 0);
      const totalTransporte = past.reduce((s, e) => s + (parseFloat(e.transPago) || 0), 0);
      const ingresoProyectado = future.reduce((s, e) => s + individualMusicianPay(e), 0);
      const transporteProyectado = future.reduce((s, e) => s + (parseFloat(e.transPago) || 0), 0);
      const eventosPendientes = future.length;
      const eventosRealizados = past.length;

      // --- POR ENCARGADO: cada período conserva sus propios totales ---
      const porPersona = summarizeManagersByPeriod(events);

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

      if (unconfirmed.length) html += `<p class="form-help" role="status">${unconfirmed.length} evento(s) por confirmar. No se incluyen en los pagos realizados ni en las proyecciones futuras. Confirma su estado en Histórico.</p>`;

      // 📊 ANÁLISIS OPERATIVO
      html += `
  <div class="stats-analysis-grid">

    <!-- 👤 POR ENCARGADO -->
    <div class="table-section" style="padding:14px;">
      <h3 style="margin-bottom:12px; font-size:1rem; color:var(--text-primary);">${analisisLabel}</h3>
      ${porPersona.length ? '' : '<p class="no-results">Sin datos realizados o futuros</p>'}
      ${porPersona.map(manager => `<div style="margin-bottom:12px;"><div style="font-weight:600;">${escapeHtml(manager.name)}</div>
        ${past.length ? renderManagerPeriod(manager.past, 'Realizado', totalGanancias, getPersonColor(manager.name)) : ''}
        ${future.length ? renderManagerPeriod(manager.future, 'Proyectado', ingresoProyectado, 'var(--primary)') : ''}
      </div>`).join('')}
    </div>

    <!-- 👥 SERENATAS POR ENCARGADO Y CANTIDAD DE MÚSICOS -->
    <div class="table-section" style="padding:14px;" id="managerMusicianDistribution">
      <h3 style="margin-bottom:6px; font-size:1rem; color:var(--text-primary);">👥 Serenatas por encargado y músicos</h3>
      <p style="font-size:0.8rem; color:var(--text-secondary); margin-bottom:12px;">Porcentaje del total de cada encargado, por estado.</p>
      ${renderManagerMusicianDistribution(past, 'Realizadas', 'var(--success)')}
      ${renderManagerMusicianDistribution(future, 'Proyectadas', 'var(--primary)')}
      ${!past.length && !future.length ? '<p class="no-results">Sin serenatas realizadas o futuras</p>' : ''}
    </div>
  </div>

  <!-- 📌 INDICADORES CLAVE Y DISTRIBUCIÓN -->
  <div class="stats-analysis-grid">

    <!-- 📌 INDICADORES DEL MES -->
    <div class="table-section" style="padding:14px;">
      <h3 style="margin-bottom:12px; font-size:1rem; color:var(--text-primary);">📌 Indicadores del Mes</h3>
      <div class="stats-indicators-grid">

        <!-- 🔊 Sonido: importes efectivamente registrados, separados por período -->
        ${past.length ? renderSoundMetric(past, 'Sonido (realizado)') : ''}
        ${future.length ? renderSoundMetric(future, 'Sonido (proyectado)') : ''}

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
