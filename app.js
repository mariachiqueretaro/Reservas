// ========================================
    // CONFIGURACIÓN
    // ========================================
    const SHEETS_CONFIG = {};
    const PERSON_COLORS = {
      'tatan': '#2c912c', 'cacho': '#ce843b',
      'andrés': '#44311b', 'andres': '#44311b',
      'alqui': '#2d4e56', 'alquibar': '#2d4e56',
      'ricardo': '#CDDC39', 'default': '#1976d2'
    };

    // ========================================
    // ESTADO GLOBAL
    // ========================================
    let currentMonth = getCurrentColombiaMonth();
    let allEvents = [];
    const managedReservations = new Map();
    function getReservationById(id) {
      return managedReservations.get(id) || allEvents.find(event => event.id === id);
    }
    let filteredEvents = [];
    let monthLoadRequestId = 0;
    let activeEventId = null;
    let agendaSessionVersion = 0;
    let modalRevision = 0;

    const dateCache = new Map();
    const badgeCache = new Map();
    const iconCache = new Map();
    const moneyFormatCache = new Map();
    let searchDebounceTimer = null;
    // Estado para controlar si hay un mes seleccionado
    let monthSelected = false;

    // ========================================
    // INTEGRACIÓN DE AUTENTICACIÓN CON LA AGENDA
    // ========================================
    // js/auth.js gestiona la sesión; app.js conserva el estado de las reservas.
    function isCurrentAgendaSession(userId, version) {
      return Boolean(userId && currentUser?.id === userId &&
        agendaSessionVersion === version && !mustChangePassword);
    }

    function resetAgendaAfterAuthUserChange() {
      agendaSessionVersion++;
      managedReservations.clear();
      window.clearMonthlyReservations?.();
      monthLoadRequestId++;
      allEvents.forEach(event => {
        event.notas = '';
        if (event._safe) event._safe.notas = '';
        event.createdBy = null;
        event.clienteContacto = '';
        event.valorEvento = '';
        event.abonoCliente = '';
        event.valorCobrarCliente = '';
        event.pagoSonido = '';
        event.gastoExtra = '';
        event.pagoMusico = '';
      });
      // Evitar que la siguiente cuenta vea notas ya renderizadas mientras carga la agenda.
      for (const id of ['tableBody', 'historicoView', 'calendarGrid', 'upcomingCards']) {
        const element = document.getElementById(id);
        if (element) element.innerHTML = '';
      }
      const search = document.getElementById('searchInput');
      if (search) search.value = '';
      closeModal(true);
      document.getElementById('modalBody')?.replaceChildren();
      if (SHEETS_CONFIG[currentMonth]) {
        setTimeout(() => loadMonthData(currentMonth), 0);
      }
    }

    function refreshAgendaAfterAdminCheck(roleChanged) {
      if (roleChanged) {
        managedReservations.clear();
        window.clearMonthlyReservations?.();
      }
      if (roleChanged && !isEventAdmin) {
        const privateModal = document.getElementById('modalBody');
        if (privateModal?.querySelector?.('.postponed-panel, [name=aplazado]:checked, .postponed-date')) {
          closeModal(true);
          privateModal.replaceChildren();
        }
        for (const event of allEvents) {
          if (!window.ReservasEventData.canManageEvent(event, currentUser, false)) {
            event.notas = '';
            if (event._safe) event._safe.notas = '';
          }
        }
        if (activeEventId && !window.ReservasEventData.canManageEvent(
          allEvents.find(event => event.id === activeEventId), currentUser, false)) {
          closeModal(true);
          document.getElementById('modalBody')?.replaceChildren();
        }
      }
      if (roleChanged && SHEETS_CONFIG[currentMonth]) {
        loadMonthData(currentMonth);
      }
      const profileBody = document.getElementById('modalBody');
      if (roleChanged && !isEventAdmin && profileBody?.querySelector?.('.profile-utility, .postponed-panel, .recycle-panel, .admin-users-panel, #resetUserForm, #lifecycleUserForm, #createUserForm')) {
        closeModal(true);
        profileBody.replaceChildren();
      }
      const event = allEvents.find(item => item.id === activeEventId);
      const modal = document.getElementById('eventModal');
      if (event && modal?.classList.contains('active') &&
          !modal.classList.contains('form-modal-active')) {
        renderEventDetails(event);
      }
    }

    async function reloadAgendaAfterPasswordChange() {
      await refreshAvailableMonths(false);
      if (SHEETS_CONFIG[currentMonth]) await loadMonthData(currentMonth);
    }

    function showBackendStatus(message, type = 'info') {
      const panel = document.getElementById('backendStatusPanel');
      if (!panel) return;
      panel.className = `backend-status-panel is-visible ${type}`;
      panel.textContent = message;
    }

    function clearBackendStatus() {
      const panel = document.getElementById('backendStatusPanel');
      if (!panel) return;
      panel.className = 'backend-status-panel';
      panel.textContent = '';
    }

    // ========================================
    // INICIALIZACIÓN
    // ========================================
    document.addEventListener('DOMContentLoaded', () => {
      updateDateTime();
      setInterval(updateDateTime, 60000);

      setupEventListeners();
      initializeSupabase();
    });

    function updateDateTime() {
      const now = new Date();
      document.getElementById('currentDateTime').textContent =
        now.toLocaleString('es-CO', {
          day: 'numeric', month: 'numeric', year: 'numeric',
          hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true,
          timeZone: 'America/Bogota'
        });
    }

    // ========================================
    // SELECTOR DE MESES - REDISEÑO ESCALABLE
    // ========================================
    let currentYearFilter = currentBogotaMonthParts().year; // Año visible por defecto

    function initMonthSelector() {
      const container = document.getElementById('monthSelector');
      container.innerHTML = '';
      const years = [...new Set(Object.values(SHEETS_CONFIG).map(config => config.year))].sort();
      const {year: currentYear, month: currentMonthNum} = currentBogotaMonthParts();

      // 📅 Agrupar meses por año
      const monthsByYear = {};
      Object.entries(SHEETS_CONFIG).forEach(([key, config]) => {
        if (!monthsByYear[config.year]) monthsByYear[config.year] = [];
        monthsByYear[config.year].push({key, config});
      });

      // Ordenar meses dentro de cada año
      Object.values(monthsByYear).forEach(months => {
        months.sort((a, b) => a.config.month - b.config.month);
      });

      // Asegurar que el año actual esté seleccionado si existe
      if (monthsByYear[currentYear]) {
        currentYearFilter = currentYear;
      } else {
        currentYearFilter = years[0] ?? null;
      }

      const selectedMonth = SHEETS_CONFIG[currentMonth];
      const initialLabel = selectedMonth?.label ||
        (currentYearFilter ? `Selecciona un mes de ${currentYearFilter}` : 'Sin meses disponibles');
      const picker = document.createElement('details');
      picker.className = 'month-picker';
      picker.id = 'monthPicker';
      picker.innerHTML = `
        <summary class="month-picker-summary" aria-controls="monthPickerPanel">
          <span class="month-picker-icon" aria-hidden="true">📅</span>
          <span class="month-picker-current" id="selectedMonthLabel">${initialLabel}</span>
          <span class="month-picker-hint">Cambiar mes</span>
          <span class="month-picker-chevron" aria-hidden="true"></span>
        </summary>
        <div class="month-picker-panel" id="monthPickerPanel"></div>
      `;
      container.appendChild(picker);
      const panel = picker.querySelector('.month-picker-panel');

      // 🔖 SELECTOR DE AÑOS (tabs)
      const yearSelector = document.createElement('div');
      yearSelector.className = 'year-selector';
      yearSelector.innerHTML = `
        <span class="year-selector-label">Año</span>
        ${years.map(year => {
        const count = monthsByYear[year].length;
        const monthLabel = count === 1 ? 'mes' : 'meses';
        const isActive = year === currentYearFilter;
        return `
                <button class="year-tab ${isActive ? 'active' : ''}"
                        data-year="${year}"
                        aria-pressed="${isActive}"
                        aria-label="${year}, ${count} ${monthLabel} con reservas"
                        title="${count} ${monthLabel} con reservas en ${year}"
                        onclick="filterMonthsByYear(${year})">
                    ${year}
                    <span class="month-count">${count}</span>
                </button>
            `;
      }).join('')}
    `;
      panel.appendChild(yearSelector);

      // 📆 GRID DE MESES del año seleccionado
      const monthsGrid = document.createElement('div');
      monthsGrid.className = 'months-grid';
      monthsGrid.id = 'monthsGrid';
      panel.appendChild(monthsGrid);

      // Renderizar meses del año activo
      renderMonthsGrid(monthsByYear[currentYearFilter], currentMonthNum, currentYear);
    }

    function updateMonthPickerSummary(label) {
      const labelElement = document.getElementById('selectedMonthLabel');
      if (!labelElement) return;
      labelElement.textContent = label;
      labelElement.closest('summary')?.setAttribute(
        'aria-label',
        `Mes seleccionado: ${label}. Abrir para cambiar mes y año.`
      );
    }

    function renderMonthsGrid(months, currentMonthNum, currentYear) {
      const grid = document.getElementById('monthsGrid');
      if (!grid) return;

      if (!months || months.length === 0) {
        grid.className = 'months-grid empty';
        grid.innerHTML = '📭 No hay meses registrados para este año';
        return;
      }

      grid.className = 'months-grid';
      const monthNames = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun',
        'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];

      grid.innerHTML = months.map(({key, config}) => {
        const isActive = key === currentMonth;
        const isCurrentMonth = config.year === currentYear && config.month === currentMonthNum;
        const shortName = monthNames[config.month];

        return `
            <button class="btn ${isActive ? 'active' : ''} ${isCurrentMonth ? 'current-month' : ''}"
                    data-month="${config.month}"
                    data-year="${config.year}"
                    aria-pressed="${isActive}"
                    onclick="switchMonth('${key}')"
                    title="${config.label}${isCurrentMonth ? ' (Mes actual)' : ''}">
                <span class="month-name">${shortName}</span>
            </button>
        `;
      }).join('');
    }

    function filterMonthsByYear(year) {
      currentYearFilter = year;
      monthSelected = false; // ✅ Resetear selección de mes
      updateMonthPickerSummary(`Selecciona un mes de ${year}`);

      // Actualizar tabs de años
      document.querySelectorAll('.year-tab').forEach(tab => {
        const isActive = Number(tab.dataset.year) === year;
        tab.classList.toggle('active', isActive);
        tab.setAttribute('aria-pressed', String(isActive));
      });

      // Re-agrupar y renderizar solo los meses
      const monthsByYear = {};
      Object.entries(SHEETS_CONFIG).forEach(([key, config]) => {
        if (!monthsByYear[config.year]) monthsByYear[config.year] = [];
        monthsByYear[config.year].push({key, config});
      });

      const now = currentBogotaMonthParts();
      renderMonthsGrid(
        monthsByYear[year]?.sort((a, b) => a.config.month - b.config.month) || [],
        now.month,
        now.year
      );

      // ✅ OCULTAR todas las secciones de datos
      hideDataSections();
    }

    // ✅ NUEVA FUNCIÓN: Ocultar secciones de datos
    function hideDataSections() {
      // Ocultar sección de próximos eventos
      const upcomingSection = document.getElementById('upcomingSection');
      if (upcomingSection) upcomingSection.classList.add('hidden');

      // Ocultar barra de estadísticas
      const statsDetails = document.getElementById('statsDetails');
      if (statsDetails) statsDetails.style.display = 'none';

      // Ocultar búsqueda
      const searchContainer = document.querySelector('.search-container');
      if (searchContainer) searchContainer.style.display = 'none';

      // Ocultar tabs de contenido
      const tabsNav = document.getElementById('tabsNav');
      if (tabsNav) tabsNav.style.display = 'none';

      // Ocultar todos los contenidos de tabs
      document.querySelectorAll('.tab-content').forEach(tab => {
        tab.style.display = 'none';
      });

      // Mostrar mensaje de selección
      showMonthSelectionMessage();
    }

    // ✅ NUEVA FUNCIÓN: Mostrar mensaje de selección de mes
    function showMonthSelectionMessage() {
      // Crear contenedor si no existe
      let messageContainer = document.getElementById('monthSelectionMessage');
      if (!messageContainer) {
        messageContainer = document.createElement('div');
        messageContainer.id = 'monthSelectionMessage';
        messageContainer.className = 'table-section';
        messageContainer.style.marginTop = '16px';
        document.querySelector('.container').appendChild(messageContainer);
      }

      messageContainer.innerHTML = `
        <div style="text-align: center; padding: 40px 20px;">
            <div style="font-size: 4rem; margin-bottom: 16px; opacity: 0.5;">📅</div>
            <h3 style="color: var(--text-primary); font-size: 1.3rem; margin-bottom: 12px;">
                Selecciona un mes para ver los datos
            </h3>
            <p style="color: var(--text-secondary); font-size: 0.95rem; line-height: 1.6; max-width: 500px; margin: 0 auto;">
                Haz clic en cualquiera de los meses disponibles arriba para cargar los eventos,
                estadísticas y toda la información del mes seleccionado.
            </p>
            <div style="margin-top: 24px; padding: 16px; background: var(--primary-light); border-radius: 8px; border-left: 4px solid var(--primary); display: inline-block;">
                <div style="font-size: 0.85rem; color: var(--text-secondary); margin-bottom: 4px;">
                    💡 <strong>Tip:</strong> Los meses con datos disponibles se mostrarán con el año correspondiente
                </div>
            </div>
        </div>
    `;
      messageContainer.style.display = 'block';
    }

    // ✅ NUEVA FUNCIÓN: Mostrar secciones de datos
    function showDataSections() {
      // Ocultar mensaje de selección
      const messageContainer = document.getElementById('monthSelectionMessage');
      if (messageContainer) messageContainer.style.display = 'none';

      // Mostrar barra de estadísticas
      const statsDetails = document.getElementById('statsDetails');
      if (statsDetails) statsDetails.style.display = '';

      // Mostrar búsqueda
      const searchContainer = document.querySelector('.search-container');
      if (searchContainer) searchContainer.style.display = 'flex';

      // Mostrar tabs de contenido
      const tabsNav = document.getElementById('tabsNav');
      if (tabsNav) tabsNav.style.display = '';

      // Restaurar display de tabs de contenido (se manejará en switchToDefaultTab)
      document.querySelectorAll('.tab-content').forEach(tab => {
        tab.style.display = '';
      });
    }

    function switchMonth(monthKey) {
      const config = SHEETS_CONFIG[monthKey];
      if (!config) return;
      currentYearFilter = config.year;
      updateMonthPickerSummary(config.label);
      const picker = document.getElementById('monthPicker');
      if (currentMonth === monthKey && monthSelected) {
        if (picker) picker.open = false;
        return;
      }

      currentMonth = monthKey;
      monthSelected = true; // ✅ Marcar que hay mes seleccionado
      const searchInput = document.getElementById('searchInput');
      if (searchInput) searchInput.value = '';
      // Actualizar botones de meses
      document.querySelectorAll('.months-grid .btn').forEach(btn => {
        const isActive =
          Number(btn.dataset.month) === config.month &&
          Number(btn.dataset.year) === config.year;
        btn.classList.toggle('active', isActive);
        btn.setAttribute('aria-pressed', String(isActive));
      });
      if (picker) picker.open = false;

      dateCache.clear();

      // ✅ MOSTRAR secciones de datos antes de cargar
      showDataSections();

      loadMonthData(monthKey);
    }

    const monthDateString = (...args) => window.ReservasDateUtils.monthDateString(...args);
    const databaseRowToEvent = row => window.ReservasEventData.databaseRowToEvent(row);
    const individualMusicianPay = event => window.ReservasEventData.individualMusicianPay(event);
    const formatTimeForDisplay = value => window.ReservasDateUtils.formatTimeForDisplay(value);

    // ========================================
    // FECHAS CON CACHE
    // ========================================
    function parseEventDateObjectCached(fechaStr, horaStr, cacheKey) {
      if (dateCache.has(cacheKey)) return dateCache.get(cacheKey);
      const result = parseEventDateObject(fechaStr, horaStr);
      dateCache.set(cacheKey, result);
      return result;
    }

    function parseEventDateObject(fechaStr, horaStr) {
      return window.ReservasDateUtils.parseEventDateObject(
        fechaStr,
        horaStr,
        SHEETS_CONFIG[currentMonth]?.year || 2026
      );
    }

    // ========================================
    // FILTROS Y UTILIDADES
    // ========================================
    function applyFilters() {
      const term = document.getElementById('searchInput')?.value?.toLowerCase().trim() || '';
      const config = SHEETS_CONFIG[currentMonth];
      filteredEvents = allEvents.filter(event => {
        const eventMes = parseEventMonth(event.fecha);
        if (eventMes !== config.month) return false;
        if (event._dateObj && event._dateObj.getFullYear() !== config.year) return false;
        if (term) {
          const searchStr = `${event.fecha} ${event.lugar} ${event.encargado} ${canShowNotesColumn() ? event.notas : ''}`.toLowerCase();
          return searchStr.includes(term);
        }
        return true;
      });
    }

    function parseEventMonth(fechaStr) {
      const meses = {'enero': 0, 'febrero': 1, 'marzo': 2, 'abril': 3, 'mayo': 4, 'junio': 5, 'julio': 6, 'agosto': 7, 'septiembre': 8, 'octubre': 9, 'noviembre': 10, 'diciembre': 11};
      const parts = fechaStr?.toLowerCase().split(' ') || [];
      return meses[parts[2]?.replace('de', '')] ?? -1;
    }

    function getMonthName(n) {return ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'][n] || '';}

    function getEventPeriod(event) {
      return window.ReservasEventData.reservationPeriod(event, typeof event?._isPast === 'boolean' ? null : window.ReservasDateUtils.currentDateTimeInBogota());
    }
    function isCompletedEvent(event) { return getEventPeriod(event) === 'past'; }
    function eventStatusLabel(event) {
      const period = getEventPeriod(event);
      return {past: 'REALIZADO', future: 'PENDIENTE', unconfirmed: 'POR CONFIRMAR', postponed: 'APLAZADO'}[period];
    }

    function isPastMonth(key) {const c = SHEETS_CONFIG[key], n = currentBogotaMonthParts(); return c.year < n.year || (c.year === n.year && c.month < n.month);}
    function isCurrentMonth(key) {const c = SHEETS_CONFIG[key], n = currentBogotaMonthParts(); return c.year === n.year && c.month === n.month;}
    function isFutureMonth(key) {const c = SHEETS_CONFIG[key], n = currentBogotaMonthParts(); return c.year > n.year || (c.year === n.year && c.month > n.month);}

    function getPersonBadgeClassCached(person) {
      if (!person) return 'badge-default';
      const key = person.toLowerCase().trim();
      if (badgeCache.has(key)) return badgeCache.get(key);
      const result = getPersonBadgeClass(key);
      badgeCache.set(key, result);
      return result;
    }
    function getPersonBadgeClass(p) {
      const m = {'tatan': 'badge-tatan', 'cacho': 'badge-cacho', 'andrés': 'badge-andres', 'andres': 'badge-andres', 'alqui': 'badge-alqui', 'alquibar': 'badge-alqui', 'maria': 'badge-maria', 'maría': 'badge-maria', 'carlos': 'badge-carlos', 'luis': 'badge-luis', 'ana': 'badge-ana', 'pedro': 'badge-pedro', 'sofia': 'badge-sofia', 'sofía': 'badge-sofia', 'diego': 'badge-diego', 'laura': 'badge-laura', 'miguel': 'badge-miguel', 'carmen': 'badge-carmen', 'javier': 'badge-javier', 'valentina': 'badge-valentina', 'ricardo': 'badge-ricardo', 'gabriela': 'badge-gabriela', 'fernando': 'badge-fernando', 'patricia': 'badge-patricia'};
      return m[p] || 'badge-default';
    }
    function getPersonIconCached(p) {
      if (!p) return '👤';
      const k = p.toLowerCase();
      if (iconCache.has(k)) return iconCache.get(k);
      const r = k.includes('tatan') ? '🎹' : k.includes('cacho') ? '🎺' : '👤';
      iconCache.set(k, r);
      return r;
    }
    function getPersonColor(p) {
      if (!p) return PERSON_COLORS.default;
      const k = p.toLowerCase().trim();
      return PERSON_COLORS[k] || PERSON_COLORS.default;
    }

    // ========================================
    // RENDERIZADO PRINCIPAL
    // ========================================
    function renderAll() {
      renderTabs();
      renderUpcomingCards();
      renderStats();
      renderDateRange();
    }

    function renderTabs() {
      const nav = document.getElementById('tabsNav');
      if (isPastMonth(currentMonth)) {
        nav.innerHTML = `<button class="tab-btn active" onclick="switchTab('historico')">Histórico</button>
                      <button class="tab-btn" onclick="switchTab('calendario')">Calendario</button>
                      <button class="tab-btn" onclick="switchTab('estadisticas')">Estadísticas</button>`;
      } else if (isFutureMonth(currentMonth)) {
        // ✅ AHORA INCLUYE ESTADÍSTICAS
        nav.innerHTML = `<button class="tab-btn active" onclick="switchTab('tabla')">Tabla</button>
                 <button class="tab-btn" onclick="switchTab('lista')">Lista</button>
                 <button class="tab-btn" onclick="switchTab('calendario')">Calendario</button>
                 <button class="tab-btn" onclick="switchTab('estadisticas')">Estadísticas</button>`;

      } else {
        nav.innerHTML = `<button class="tab-btn active" onclick="switchTab('tabla')">Tabla</button>
                 <button class="tab-btn" onclick="switchTab('lista')">Lista</button>
                 <button class="tab-btn" onclick="switchTab('calendario')">Calendario</button>
                 <button class="tab-btn" onclick="switchTab('estadisticas')">Estadísticas</button>
                 <button class="tab-btn" onclick="switchTab('historico')">Histórico</button>`;
      }
    }

    function switchTab(tabName) {
      document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
      document.querySelectorAll('.tab-btn').forEach(b => {
        const selected = b.getAttribute('onclick')?.includes(`'${tabName}'`) === true;
        b.classList.toggle('active', selected);
        b.setAttribute('aria-pressed', String(selected));
      });
      const tabElement = document.getElementById(`tab-${tabName}`);
      if (!tabElement) {
        switchTab('tabla');
        return;
      }
      tabElement.classList.add('active');

      renderActiveTab();
    }

    const pendingViews = new Map();
    let viewRevision = 0;

    // Mantener los scripts clásicos para los controles HTML del calendario.
    function loadViewScript(file, entry) {
      if (typeof window[entry] === 'function') return Promise.resolve();
      if (pendingViews.has(file)) return pendingViews.get(file);
      const task = new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = 'js/' + file + '.js?v=' + (file === 'statistics-view' ? '20270101-musicians-by-manager-1' : '20261231-completion-1');
        const fail = () => {
          script.remove();
          reject(new Error('No se pudo cargar la vista. Vuelve a abrirla para reintentar.'));
        };
        script.onload = () => typeof window[entry] === 'function' ? resolve() : fail();
        script.onerror = fail;
        document.head.appendChild(script);
      }).finally(() => pendingViews.delete(file));
      pendingViews.set(file, task);
      return task;
    }

    async function openProfileOnDemand() {
      const session = agendaSessionVersion;
      const revision = modalRevision;
      const button = document.getElementById('profileButton');
      if (button.hasAttribute('aria-busy')) return;
      button.setAttribute('aria-busy', 'true');
      try {
        await loadViewScript('profile', 'openProfilePanel');
        if (session === agendaSessionVersion && revision === modalRevision) return window.openProfilePanel();
      } catch (error) {
        if (session === agendaSessionVersion) showBackendStatus(error.message, 'error');
      } finally {
        button.removeAttribute('aria-busy');
      }
    }

    async function renderActiveTab() {
      const revision = ++viewRevision;
      const tab = document.querySelector('.tab-content.active');
      const tabName = tab?.id.slice(4);
      if (tabName === 'tabla') return renderTable();
      if (tabName === 'lista') return renderLista();
      if (tabName === 'historico') return renderHistoricoCompleto();
      if (tabName !== 'calendario' && tabName !== 'estadisticas') return;

      const calendar = tabName === 'calendario';
      const entry = calendar ? 'renderCalendario' : 'renderEstadisticas';
      const target = document.getElementById(calendar ? 'calendarGrid' : 'estadisticasView');
      const request = monthLoadRequestId;
      const isCurrent = () => revision === viewRevision && request === monthLoadRequestId &&
        tab.classList.contains('active');
      try {
        if (!window[entry]) {
          target.textContent = 'Cargando…';
          await loadViewScript(calendar ? 'calendar' : 'statistics-view', entry);
          if (!isCurrent()) return;
        }
        if (calendar) window.renderCalendarLegend();
        window[entry]();
      } catch (error) {
        if (isCurrent()) target.textContent = 'No se pudo mostrar esta vista. Pulsa la pestaña para reintentar.';
        console.error(error);
      }
    }

    function switchToDefaultTab(key) {
      // allEvents contiene el mes completo, sin depender del filtro de búsqueda.
      const monthFinished = isPastMonth(key) ||
        (isCurrentMonth(key) && !allEvents.some(event => !event._isPast));
      switchTab(monthFinished ? 'estadisticas' : 'tabla');
    }

    // ========================================
    // EVENT LISTENERS
    // ========================================
    function setupEventListeners() {
      document.getElementById('searchInput')?.addEventListener('input', (e) => {
        clearTimeout(searchDebounceTimer);
        searchDebounceTimer = setTimeout(() => {
          applyFilters();
          requestAnimationFrame(() => {
            renderStats();
            renderActiveTab();
          });
        }, 300);
      });

      const upcomingCards = document.getElementById('upcomingCards');
      upcomingCards?.addEventListener('click', (event) => {
        const eventElement = event.target.closest('[data-event-id]');
        if (eventElement && upcomingCards.contains(eventElement)) {
            showModalEventById(eventElement.dataset.eventId);
        }
      });
      upcomingCards?.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        const eventElement = event.target.closest('[data-event-id]');
        if (eventElement && upcomingCards.contains(eventElement)) {
          event.preventDefault();
          showModalEventById(eventElement.dataset.eventId);
        }
      });

      const modal = document.getElementById('eventModal'), closeBtn = document.getElementById('modalClose');
      closeBtn?.addEventListener('click', closeModal);
      modal?.addEventListener('click', (e) => {if (e.target === modal) closeModal();});
      document.getElementById('shareAgendaButton')?.addEventListener('click', prepareAgendaShare);
      document.getElementById('loginButton')?.addEventListener('click', showLoginForm);
      const accountMenu = document.getElementById('accountMenu');
      if (accountMenu) {
        const dismiss = () => {
          accountMenu.open = false;
          accountMenu.querySelector('summary').focus({preventScroll: true});
        };
        document.addEventListener('keydown', event => {
          if (event.key !== 'Escape' || !accountMenu.open) return;
          event.stopImmediatePropagation();
          dismiss();
        });
        accountMenu.addEventListener('click', event => {
          if (event.target.closest('button')) dismiss();
        }, true);
        const closeOutside = event => {
          if (accountMenu.open && !accountMenu.contains(event.target)) accountMenu.open = false;
        };
        document.addEventListener('click', closeOutside, true);
        document.addEventListener('focusin', closeOutside);
      }
      document.getElementById('profileButton')?.addEventListener('click', openProfileOnDemand);
      document.getElementById('logoutButton')?.addEventListener('click', logout);
      document.getElementById('inviteUserButton')?.addEventListener('click', () => openAdminUsersPanel());
      document.getElementById('postponedButton')?.addEventListener('click', openPostponedPanel);
      document.getElementById('addEventButton')?.addEventListener('click', () => openEventForm());
      document.getElementById('modalBody')?.addEventListener('submit', (event) => {
        if (event.target.id === 'loginForm') {
          event.preventDefault();
          login(event.target);
        } else if (event.target.id === 'eventForm') {
          event.preventDefault();
          saveEvent(event.target);
        } else if (event.target.id === 'createUserForm') {
          event.preventDefault();
          createUser(event.target);
        } else if (event.target.id === 'resetUserForm') {
          event.preventDefault();
          resetUserPassword(event.target);
        } else if (event.target.id === 'lifecycleUserForm') {
          event.preventDefault();
          changeUserLifecycle(event.target);
        } else if (event.target.id === 'passwordChangeForm') {
          event.preventDefault();
          changePassword(event.target);
        }
      });
      document.getElementById('modalBody')?.addEventListener('click', (event) => {
        const action = event.target.closest('[data-action]')?.dataset.action;
        if (action === 'edit-event') openEventForm(getReservationById(activeEventId));
        if (action === 'postpone-new') openEventForm(null, true);
        if (action === 'postponed-list') openPostponedPanel();
        if (action === 'reschedule-event') {
          const reservation = getReservationById(activeEventId);
          if (reservation) openEventForm(reservation, false);
        }
        if (action === 'confirm-completed' || action === 'undo-completed') setEventCompleted(activeEventId, action === 'confirm-completed', event.target.closest('button'));
        if (action === 'delete-event') deleteEvent(activeEventId);
        if (action === 'copy-agenda-text') copyPreparedAgenda();
        if (action === 'native-share-agenda') sharePreparedAgenda();
      });
      document.addEventListener('keydown', (e) => {if (e.key === 'Escape') closeModal();});
      modal?.addEventListener('touchmove', (e) => {
        if (e.target.closest('.modal-body')) e.stopPropagation();
        else e.preventDefault();
      }, {passive: false});

      document.getElementById('closeDayPanel')?.addEventListener('click', () => window.closeDayPanel?.());
      document.getElementById('dayPanel')?.addEventListener('click', (e) => {
        if (e.target.id === 'dayPanel') window.closeDayPanel?.();
      });

      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && document.getElementById('dayPanel')?.classList.contains('active')) {
          window.closeDayPanel?.();
        }
      });
    }

    function closeModal(forceOrEvent = false) {
      const force = forceOrEvent === true;
      if (mustChangePassword && !force) return;
      modalRevision++;
      document.getElementById('eventModal')?.classList.remove(
        'active', 'form-modal-active', 'reservation-form-modal', 'share-preview-modal', 'profile-modal'
      );
      const modalBody = document.getElementById('modalBody');
      if (modalBody?.querySelector?.('.admin-users-panel, #resetUserForm, #lifecycleUserForm, #createUserForm')) modalBody.replaceChildren();
      document.body.style.overflow = '';
      activeEventId = null;
      preparedAgendaText = '';
    }

    function openModal(title, isForm = title !== '📅 Detalles del Evento') {
      modalRevision++;
      const modal = document.getElementById('eventModal'), modalBody = document.getElementById('modalBody');
      modal.querySelector('.modal-header h3').textContent = title;
      modal.querySelector('.modal-content').classList.toggle('form-modal', isForm);
      modal.classList.toggle('form-modal-active', isForm);
      modal.classList.toggle('reservation-form-modal', title === 'Agregar evento' || title === 'Editar evento');
      modal.classList.toggle('share-preview-modal', title === 'Compartir agenda futura');
      modal.classList.toggle('profile-modal', title === 'Mi perfil');
      modal.classList.add('active');
      document.body.style.overflow = 'hidden';
      modalBody.scrollTop = 0;
      requestAnimationFrame(() => modalBody.focus({preventScroll: true}));
      return modalBody;
    }

    // ========================================
    // UTILIDADES
    // ========================================
    function formatDate(s) {return s ? s.charAt(0).toUpperCase() + s.slice(1) : '-';}

    function formatAuditTimestamp(value) {
      const date = value ? new Date(value) : null;
      if (!date || Number.isNaN(date.getTime())) return 'No disponible';
      return new Intl.DateTimeFormat('es-CO', {
        dateStyle: 'medium',
        timeStyle: 'short',
        timeZone: 'America/Bogota'
      }).format(date);
    }

    function formatMoney(amount) {
      if (!amount || isNaN(parseFloat(amount))) return '$0';
      const n = parseFloat(amount);
      if (moneyFormatCache.has(n)) return moneyFormatCache.get(n);
      const f = new Intl.NumberFormat('es-CO', {style: 'currency', currency: 'COP', minimumFractionDigits: 0}).format(n);
      moneyFormatCache.set(n, f);
      return f;
    }

    function escapeHtml(t) {
      if (!t) return '';
      const d = document.createElement('div');
      d.textContent = t;
      return d.innerHTML.replace(/'/g, "&#39;").replace(/"/g, "&quot;");
    }

    // ========================================
    // DETECCIÓN AUTOMÁTICA DE MES
    // ========================================
    function currentBogotaMonthParts() {
      const [year, month] = window.ReservasDateUtils.currentDateTimeInBogota().date.split('-').map(Number);
      return {year, month: month - 1};
    }

    function getCurrentColombiaMonth() {
      const monthNames = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
      const {year: currentYear, month: currentMonthNum} = currentBogotaMonthParts();
      const monthKey = `${monthNames[currentMonthNum]}-${currentYear}`.toLowerCase();

      if (SHEETS_CONFIG[monthKey]) {
        console.log(`✅ Mes detectado: ${monthKey.toUpperCase()}`);
        return monthKey;
      }
      const availableMonths = Object.keys(SHEETS_CONFIG);
      return availableMonths.length > 0 ? availableMonths[0] : '';
    }
