// ========================================
    // CONFIGURACIÓN
    // ========================================
    const SHEETS_CONFIG = {};
const PUBLIC_EVENT_COLUMNS = 'id,fecha,dia,hora,notas,lugar,encargado,pago,pago_musico,num_musicos,trans_pago,avisos';
    const PRIVATE_EVENT_COLUMNS = 'created_by,event_private_details(cliente_contacto,valor_evento,abono_cliente,valor_cobrar_cliente,pago_sonido,gasto_extra)';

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
    let filteredEvents = [];
    let monthLoadRequestId = 0;
    let supabaseClient = null;
    let currentUser = null;
    let isEventAdmin = false;
    let mustChangePassword = false;
    let activeEventId = null;
    let preparedAgendaText = '';

    // Variables para el banner andante
    let avisoSlides = [];
    let currentAvisoIndex = 0;
    let avisoInterval = null;
    const AVISO_ROTATION_TIME = 5000; // 5 segundos por aviso

    const dateCache = new Map();
    const badgeCache = new Map();
    const iconCache = new Map();
    const moneyFormatCache = new Map();
    let searchDebounceTimer = null;
    // Estado para controlar si hay un mes seleccionado
    let monthSelected = false;

    async function initializeSupabase() {
      const {url, anonKey} = window.SUPABASE_CONFIG || {};
      if (!url || !anonKey || url.includes('YOUR_PROJECT') || anonKey.includes('YOUR_')) {
        updateAuthControls();
        showBackendStatus('Configura la URL del proyecto y la clave pública en supabase-config.js para conectar la agenda.', 'warning');
        document.getElementById('tableBody').innerHTML =
          '<tr><td colspan="11" class="no-results">Configura Supabase para cargar la agenda.</td></tr>';
        return;
      }

      try {
        const {createClient} = await import('https://esm.sh/@supabase/supabase-js@2');
        supabaseClient = createClient(url, anonKey);
        const {data, error} = await supabaseClient.auth.getSession();
        if (error) throw error;

        currentUser = data.session?.user || null;
        mustChangePassword = window.ReservasEventData.requiresPasswordChange(currentUser);
        if (currentUser) {
          try {
            await refreshEventAdminStatus(currentUser);
          } catch (adminError) {
            reportEventAdminStatusError(adminError);
          }
        }
        supabaseClient.auth.onAuthStateChange((_event, session) => {
          const previousUserId = currentUser?.id;
          currentUser = session?.user || null;
          mustChangePassword = window.ReservasEventData.requiresPasswordChange(currentUser);
          if (previousUserId === currentUser?.id) {
            updateAuthControls();
            if (mustChangePassword) showPasswordChangeForm();
            else if (document.getElementById('passwordChangeForm')) closeModal(true);
            return;
          }
          isEventAdmin = false;
          updateAuthControls();

          monthLoadRequestId++;
          allEvents.forEach(event => {
            event.createdBy = null;
            event.clienteContacto = '';
            event.valorEvento = '';
            event.abonoCliente = '';
            event.valorCobrarCliente = '';
            event.pagoSonido = '';
            event.gastoExtra = '';
            event.pagoMusico = '';
          });
          closeModal(true);
          document.getElementById('modalBody')?.replaceChildren();
          if (SHEETS_CONFIG[currentMonth]) {
            setTimeout(() => loadMonthData(currentMonth), 0);
          }
          if (currentUser) {
            const user = currentUser;
            setTimeout(() => {
              refreshEventAdminStatus(user).catch(reportEventAdminStatusError);
            }, 0);
          }
          if (mustChangePassword) {
            setTimeout(showPasswordChangeForm, 0);
          }
        });

        updateAuthControls();
        if (mustChangePassword) showPasswordChangeForm();
        await refreshAvailableMonths();
      } catch (error) {
        console.error('Error inicializando Supabase:', error);
        updateAuthControls();
        showBackendStatus(`No fue posible conectar con Supabase: ${error.message}`, 'error');
      }
    }

    async function refreshEventAdminStatus(user) {
      if (!user || !supabaseClient) return;
      const {data, error} = await supabaseClient
        .from('event_admins')
        .select('user_id')
        .eq('user_id', user.id)
        .maybeSingle();
      if (error) throw error;
      if (currentUser?.id === user.id) {
        const roleChanged = isEventAdmin !== Boolean(data);
        isEventAdmin = Boolean(data);
        updateAuthControls();
        if (roleChanged && SHEETS_CONFIG[currentMonth]) {
          loadMonthData(currentMonth);
        }
        const event = allEvents.find(item => item.id === activeEventId);
        const modal = document.getElementById('eventModal');
        if (event && modal?.classList.contains('active') &&
            !modal.classList.contains('form-modal-active')) {
          renderEventDetails(event);
        }
      }
    }

    function reportEventAdminStatusError(error) {
      console.error('Error verificando el rol de administrador:', error);
      showBackendStatus(`No fue posible verificar el rol de administrador: ${error.message}`, 'error');
    }

    async function refreshAvailableMonths(loadSelected = true) {
      if (!supabaseClient) return;

      const {data, error} = await supabaseClient
        .from('events')
        .select('fecha')
        .order('fecha')
        .limit(10000);
      if (error) throw error;

      Object.keys(SHEETS_CONFIG).forEach(key => delete SHEETS_CONFIG[key]);
      const monthNames = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
        'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

      (data || []).forEach(row => {
        const match = /^(\d{4})-(\d{2})-\d{2}$/.exec(row.fecha || '');
        if (!match) return;
        const year = Number(match[1]);
        const month = Number(match[2]) - 1;
        const key = `${monthNames[month]}-${year}`;
        SHEETS_CONFIG[key] = {
          label: `${monthNames[month].charAt(0).toUpperCase()}${monthNames[month].slice(1)} ${year}`,
          month,
          year
        };
      });

      initMonthSelector();

      const availableKeys = Object.keys(SHEETS_CONFIG);
      if (availableKeys.length === 0) {
        monthSelected = false;
        hideDataSections();
        showBackendStatus('No hay reservas registradas.', 'info');
        return;
      }

      if (!loadSelected) return;

      const currentKey = getCurrentColombiaMonth();
      monthSelected = false;
      currentMonth = SHEETS_CONFIG[currentKey] ? currentKey : availableKeys[0];
      switchMonth(currentMonth);
    }

    function updateAuthControls() {
      const authStatus = document.getElementById('authStatus');
      const loginButton = document.getElementById('loginButton');
      const profileButton = document.getElementById('profileButton');
      const logoutButton = document.getElementById('logoutButton');
      const inviteUserButton = document.getElementById('inviteUserButton');
      const addEventButton = document.getElementById('addEventButton');
      const shareAgendaButton = document.getElementById('shareAgendaButton');
      if (!authStatus) return;

      authStatus.textContent = currentUser
        ? `${currentUser.email}${mustChangePassword
          ? ' · Cambio de contraseña requerido'
          : isEventAdmin
            ? ' · Administrador'
            : ''}`
        : 'Solo lectura';
      loginButton.hidden = Boolean(currentUser);
      profileButton.hidden = !currentUser || mustChangePassword;
      profileButton.disabled = !currentUser || !supabaseClient || mustChangePassword;
      logoutButton.hidden = !currentUser;
      inviteUserButton.hidden = !isEventAdmin || mustChangePassword;
      inviteUserButton.disabled = !isEventAdmin || !supabaseClient || mustChangePassword;
      inviteUserButton.title = isEventAdmin
        ? 'Crear una cuenta de usuario'
        : 'Solo el administrador puede crear usuarios';
      addEventButton.disabled = !currentUser || !supabaseClient || mustChangePassword;
      addEventButton.title = mustChangePassword
        ? 'Cambia tu contraseña para continuar'
        : currentUser
          ? 'Agregar un evento'
          : 'Inicia sesión para agregar eventos';
      if (shareAgendaButton) {
        const canShareAgenda = Boolean(currentUser && supabaseClient && !mustChangePassword);
        shareAgendaButton.disabled = !canShareAgenda;
        shareAgendaButton.title = canShareAgenda
          ? 'Compartir la agenda futura'
          : mustChangePassword
            ? 'Cambia tu contraseña para continuar'
            : supabaseClient
              ? 'Inicia sesión para compartir la agenda'
              : 'Conecta Supabase para compartir la agenda';
        shareAgendaButton.setAttribute('aria-label', shareAgendaButton.title);

        const shareStatus = document.getElementById('shareStatus');
        if (!canShareAgenda && supabaseClient) {
          setShareStatus(
            mustChangePassword
              ? 'Cambia tu contraseña para continuar.'
              : 'Inicia sesión para compartir la agenda.',
            'info'
          );
          if (shareStatus) shareStatus.dataset.authPrompt = 'true';
        } else if (shareStatus?.dataset.authPrompt) {
          delete shareStatus.dataset.authPrompt;
          setShareStatus('');
        }

        if (!canShareAgenda &&
            document.getElementById('eventModal')?.classList.contains('share-preview-modal')) {
          closeModal();
        }
      }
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

    function setShareStatus(message, type = 'info') {
      const status = document.getElementById('shareStatus');
      if (!status) return;
      status.className = `share-status ${type}`;
      status.textContent = message;
    }

    async function fetchReservationsForSharing(now) {
      if (!supabaseClient || !currentUser) {
        throw new Error('Inicia sesión para consultar la agenda que vas a compartir.');
      }

      const pageSize = 1000;
      const reservations = [];
      for (let offset = 0; ; offset += pageSize) {
        if (!currentUser) {
          throw new Error('La sesión terminó antes de completar la consulta.');
        }
        const {data, error} = await supabaseClient
          .from('events')
          .select('fecha,hora,lugar,encargado')
          .gte('fecha', now.date)
          .order('fecha', {ascending: true})
          .order('hora', {ascending: true})
          .order('lugar', {ascending: true})
          .order('encargado', {ascending: true})
          .range(offset, offset + pageSize - 1);
        if (error) throw error;
        if (!Array.isArray(data)) throw new Error('Supabase devolvió una respuesta de agenda inválida.');
        reservations.push(...data);
        if (data.length < pageSize) break;
      }

      return window.ReservasEventData.filterFutureReservations(reservations, now);
    }

    async function fetchEventsCreatedBy(userId) {
      if (!supabaseClient || !userId) {
        throw new Error('Inicia sesión para consultar tus reservas.');
      }

      const pageSize = 1000;
      const events = [];
      for (let offset = 0; ; offset += pageSize) {
        if (currentUser?.id !== userId) {
          throw new Error('La sesión cambió antes de completar la consulta.');
        }
        const {data, error} = await supabaseClient
          .from('events')
          .select(PUBLIC_EVENT_COLUMNS)
          .eq('created_by', userId)
          .order('fecha', {ascending: true})
          .order('hora', {ascending: true})
          .range(offset, offset + pageSize - 1);
        if (error) throw error;
        if (!Array.isArray(data)) {
          throw new Error('Supabase devolvió una respuesta de perfil inválida.');
        }
        events.push(...data);
        if (data.length < pageSize) break;
      }

      return events;
    }

    function renderProfileEvents(events, now) {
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
          <p class="form-help">Reservas que agendaste: <strong>${userEmail}</strong>. El encargado es la persona asignada y su utilidad se estima aparte. La agenda general del grupo no cambia.</p>
          <div class="profile-summary" aria-label="Resumen de tus reservas">
            <div class="profile-summary-card"><strong>${events.length}</strong><span>Total agendado</span></div>
            <div class="profile-summary-card"><strong>${upcoming.length}</strong><span>Próximos</span></div>
            <div class="profile-summary-card"><strong>${past.length}</strong><span>Pasados</span></div>
          </div>
          <section class="profile-event-section">
            <h4>Próximos eventos</h4>
            ${upcoming.length
              ? `<div class="profile-event-list">${upcoming.map(renderEventCard).join('')}</div>`
              : '<p class="profile-empty">No tienes eventos próximos agendados.</p>'}
          </section>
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
      const body = openModal('Mi perfil');
      body.innerHTML = '<div class="loading">Cargando tus reservas...</div>';
      try {
        const events = await fetchEventsCreatedBy(userId);
        if (currentUser?.id !== userId) return;
        const now = window.ReservasDateUtils.currentDateTimeInBogota();
        body.innerHTML = renderProfileEvents(events, now);
      } catch (error) {
        if (currentUser?.id !== userId) return;
        console.error('Error cargando las reservas del perfil:', error);
        body.innerHTML = `<div class="backend-status-panel is-visible error" role="alert">No fue posible cargar tus reservas: ${escapeHtml(error.message)}</div>`;
      }
    }

    async function prepareAgendaShare() {
      const button = document.getElementById('shareAgendaButton');
      if (mustChangePassword) {
        showPasswordChangeForm();
        return;
      }
      if (!supabaseClient) {
        setShareStatus('No se puede compartir: Supabase no está conectado.', 'error');
        return;
      }
      if (!currentUser) {
        setShareStatus('Inicia sesión para compartir la agenda.', 'info');
        return;
      }

      button.disabled = true;
      setShareStatus('Preparando la agenda futura…');
      try {
        const now = window.ReservasDateUtils.currentDateTimeInBogota();
        const reservations = await fetchReservationsForSharing(now);
        if (!currentUser) {
          setShareStatus('La sesión terminó. Inicia sesión para volver a compartir la agenda.', 'info');
          return;
        }
        if (!reservations.length) {
          setShareStatus('No hay reservas futuras para compartir.', 'info');
          return;
        }

        preparedAgendaText = window.ReservasEventData.formatAgendaText(reservations);
        renderSharePreview(preparedAgendaText);
        setShareStatus(`${reservations.length} reservas preparadas para compartir.`, 'success');
      } catch (error) {
        if (!currentUser) {
          setShareStatus('La sesión terminó. Inicia sesión para volver a compartir la agenda.', 'info');
          return;
        }
        console.error('Error preparando agenda para compartir:', error);
        setShareStatus(`No fue posible preparar la agenda: ${error.message}`, 'error');
      } finally {
        button.disabled = !supabaseClient || !currentUser;
      }
    }

    function renderSharePreview(message) {
      const body = openModal('Compartir agenda futura');
      const whatsappUrl = `https://wa.me/?text=${encodeURIComponent(message)}`;
      const nativeShareButton = typeof navigator.share === 'function'
        ? '<button type="button" class="modal-btn-primary" data-action="native-share-agenda">Compartir…</button>'
        : '';
      body.innerHTML = `
        <div class="share-preview">
          <p class="form-help">Reservas agrupadas por mes y día, ordenadas por hora, lugar y encargado.</p>
          <label class="form-field">
            <span>Vista previa del mensaje</span>
            <textarea id="shareMessage" rows="14" readonly>${escapeHtml(message)}</textarea>
          </label>
          <div id="sharePreviewStatus" class="share-preview-status" role="status" aria-live="polite"></div>
          <div class="form-actions share-actions">
            <button type="button" class="modal-btn-secondary" data-action="copy-agenda-text">Copiar texto</button>
            ${nativeShareButton}
            <a class="modal-btn-primary share-whatsapp-link" href="${escapeHtml(whatsappUrl)}" target="_blank" rel="noopener noreferrer">Abrir WhatsApp</a>
          </div>
        </div>
      `;
    }

    async function copyPreparedAgenda() {
      if (!currentUser) {
        closeModal();
        setShareStatus('Inicia sesión para compartir la agenda.', 'info');
        return;
      }
      try {
        if (!navigator.clipboard?.writeText) {
          throw new Error('El navegador no permite copiar al portapapeles en esta página.');
        }
        await navigator.clipboard.writeText(preparedAgendaText);
        const status = document.getElementById('sharePreviewStatus');
        if (status) {
          status.textContent = 'Texto copiado. Ya puedes pegarlo en WhatsApp u otra aplicación.';
        }
      } catch (error) {
        console.error('Error copiando agenda:', error);
        const status = document.getElementById('sharePreviewStatus');
        if (status) status.textContent = `No se pudo copiar el texto: ${error.message}`;
      }
    }

    async function sharePreparedAgenda() {
      if (!currentUser) {
        closeModal();
        setShareStatus('Inicia sesión para compartir la agenda.', 'info');
        return;
      }
      if (!preparedAgendaText || typeof navigator.share !== 'function') return;
      try {
        await navigator.share({
          title: 'Agenda de reservas futuras',
          text: preparedAgendaText
        });
        const status = document.getElementById('sharePreviewStatus');
        if (status) status.textContent = 'Agenda compartida.';
      } catch (error) {
        if (error.name === 'AbortError') return;
        console.error('Error compartiendo agenda:', error);
        const status = document.getElementById('sharePreviewStatus');
        if (status) {
          status.textContent =
            `No se pudo abrir el menú para compartir: ${error.message}. Puedes abrir WhatsApp o copiar el texto.`;
        }
      }
    }

    // ========================================
    // INICIALIZACIÓN
    // ========================================
    document.addEventListener('DOMContentLoaded', () => {
      updateDateTime();
      setInterval(updateDateTime, 60000);

      if (localStorage.getItem('avisoBannerClosed') === 'true') {
        document.getElementById('avisoBanner').style.display = 'none';
      }

      setupEventListeners();
      initializeSupabase();
    });

    function updateDateTime() {
      const now = new Date();
      document.getElementById('currentDateTime').textContent =
        now.toLocaleString('es-CO', {
          day: 'numeric', month: 'numeric', year: 'numeric',
          hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true
        });
    }

    // ========================================
    // SELECTOR DE MESES - REDISEÑO ESCALABLE
    // ========================================
    let currentYearFilter = new Date().getFullYear(); // Año visible por defecto

    function initMonthSelector() {
      const container = document.getElementById('monthSelector');
      container.innerHTML = '';
      const years = [...new Set(Object.values(SHEETS_CONFIG).map(config => config.year))].sort();
      const now = new Date();
      const currentYear = now.getFullYear();
      const currentMonthNum = now.getMonth();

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

      const now = new Date();
      renderMonthsGrid(
        monthsByYear[year]?.sort((a, b) => a.config.month - b.config.month) || [],
        now.getMonth(),
        now.getFullYear()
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
      if (tabsNav) tabsNav.style.display = 'flex';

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
      localStorage.removeItem('avisoBannerClosed');
      document.getElementById('avisoBanner').style.display = 'none';

      // Detener el carrusel de avisos al cambiar de mes
      if (avisoInterval) {
        clearInterval(avisoInterval);
        avisoInterval = null;
      }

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

    // ========================================
    // CARGA DE DATOS
    // ========================================
    async function loadMonthData(monthKey) {
      const keepCalendarOpen = document.getElementById('tab-calendario')?.classList.contains('active') || false;
      const requestId = ++monthLoadRequestId;
      const config = SHEETS_CONFIG[monthKey];
      const tbody = document.getElementById('tableBody');
      tbody.innerHTML = `<tr><td colspan="11" class="loading">Cargando ${config.label}...</td></tr>`;
      document.getElementById('upcomingCards').innerHTML = '<div class="loading">Cargando...</div>';
      document.getElementById('historicoView').innerHTML = '<div class="loading">Cargando histórico...</div>';
      document.getElementById('calendarGrid').innerHTML = '<div class="loading" style="grid-column:1/-1;text-align:center;padding:20px;">Cargando calendario...</div>';

      try {
        if (!supabaseClient) throw new Error('Supabase no está configurado.');
        const startDate = monthDateString(config.year, config.month, 1);
        const endDate = monthDateString(config.year, config.month + 1, 1);
        const eventColumns = currentUser
          ? `${PUBLIC_EVENT_COLUMNS},${PRIVATE_EVENT_COLUMNS}`
          : PUBLIC_EVENT_COLUMNS;
        const {data, error} = await supabaseClient
          .from('events')
          .select(eventColumns)
          .gte('fecha', startDate)
          .lt('fecha', endDate)
          .order('fecha')
          .order('hora');
        if (error) throw error;
        if (requestId !== monthLoadRequestId || monthKey !== currentMonth) return;

        const creationMetadataByEventId = new Map();
        let creationMetadataError = null;
        if (isEventAdmin && data.length) {
          const {data: metadataRows, error: metadataError} = await supabaseClient.rpc(
            'get_event_creation_metadata',
            {p_event_ids: data.map(row => row.id)}
          );
          if (metadataError) {
            creationMetadataError = metadataError;
            console.error('Error cargando los datos de creación:', metadataError);
          } else {
            metadataRows.forEach(row => creationMetadataByEventId.set(row.event_id, row));
          }
        }
        if (requestId !== monthLoadRequestId || monthKey !== currentMonth) return;

        allEvents = data.map(row => {
          const creationMetadata = creationMetadataByEventId.get(row.id);
          const event = databaseRowToEvent(creationMetadata
            ? {
                ...row,
                created_at: creationMetadata.created_at,
                updated_at: creationMetadata.updated_at,
                creator_email: creationMetadata.creator_email
              }
            : row);
          event.creationMetadataUnavailable = Boolean(creationMetadataError);
          return event;
        }).map(event => {
          const cacheKey = `${event.id}|${event.fecha}|${event.hora}`;
          event._dateObj = parseEventDateObjectCached(event.fecha, event.hora, cacheKey);
          event._isPast = event._dateObj ? event._dateObj < new Date() : false;
          event._badgeClass = getPersonBadgeClassCached(event.encargado);
          event._personIcon = getPersonIconCached(event.encargado);
          event._personColor = getPersonColor(event.encargado);
          event._hasAviso = event.avisos && event.avisos.trim() !== '';
          event._safe = {
            fecha: escapeHtml(event.fecha),
            dia: escapeHtml(event.dia),
            hora: escapeHtml(event.hora),
            notas: escapeHtml(event.notas),
            lugar: escapeHtml(event.lugar),
            encargado: escapeHtml(event.encargado),
            avisos: escapeHtml(event.avisos)
          };
          return event;
        });

        applyFilters();
        clearBackendStatus();
        requestAnimationFrame(() => {
          renderAll();
          if (keepCalendarOpen) {
            switchTab('calendario');
          } else {
            switchToDefaultTab(monthKey);
          }
          if (creationMetadataError) {
            showBackendStatus(
              `No se pudieron cargar los datos de creación; ejecuta el schema.sql actualizado en Supabase: ${creationMetadataError.message}`,
              'warning'
            );
          }
        });

      } catch (error) {
        console.error('Error cargando datos:', error);
        document.getElementById('tableBody').innerHTML =
          `<tr><td colspan="11" class="error">⚠️ Error: ${escapeHtml(error.message)}</td></tr>`;
        showBackendStatus(`No fue posible cargar los eventos: ${error.message}`, 'error');
      }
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
          const searchStr = `${event.fecha} ${event.lugar} ${event.encargado} ${event.notas} ${event.avisos}`.toLowerCase();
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
    function getShortDayName(d) {return ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'][d.getDay()];}
    function getShortMonthName(d) {return ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'][d.getMonth()];}

    function isPastMonth(key) {const c = SHEETS_CONFIG[key], n = new Date(); return c.year < n.getFullYear() || (c.year === n.getFullYear() && c.month < n.getMonth());}
    function isCurrentMonth(key) {const c = SHEETS_CONFIG[key], n = new Date(); return c.year === n.getFullYear() && c.month === n.getMonth();}
    function isFutureMonth(key) {const c = SHEETS_CONFIG[key], n = new Date(); return c.year > n.getFullYear() || (c.year === n.getFullYear() && c.month > n.getMonth());}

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
      renderTable();
      renderDateRange();
      renderCalendarLegend();
      renderAvisoBanner();

      if (document.getElementById('tab-calendario')?.classList.contains('active')) {
        renderCalendario();
      }
    }

    function renderDateRange() {
      const c = SHEETS_CONFIG[currentMonth];
      const f = new Date(c.year, c.month, 1), l = new Date(c.year, c.month + 1, 0);
      const o = {day: 'numeric', month: 'long', year: 'numeric'};
      document.getElementById('dateRange').textContent = `${f.toLocaleDateString('es-CO', o)} al ${l.toLocaleDateString('es-CO', o)}`;
    }

    function renderUpcomingCards() {
      const container = document.getElementById('upcomingCards'), section = document.getElementById('upcomingSection');
      const config = SHEETS_CONFIG[currentMonth], now = new Date();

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
        const g = byDate[dk], isToday = g.dateObj.toDateString() === now.toDateString();
        const dow = g.dateObj.getDay();
        const cls = isToday ? 'today' : dow === 6 ? 'saturday' : dow === 5 ? 'friday' : '';
        const dn = g.dateObj.toLocaleDateString('es-CO', {weekday: 'long'}), dd = g.dateObj.getDate(), mn = g.dateObj.toLocaleDateString('es-CO', {month: 'long'});
        html += `<div class="upcoming-card ${cls}"><div class="upcoming-card-header"><span>📅 ${dn.charAt(0).toUpperCase() + dn.slice(1)} ${dd} de ${mn}</span><span>${g.events.length} evento${g.events.length > 1 ? 's' : ''}</span></div><div class="upcoming-card-body">` +
          g.events.map(ev => {
            const avisoBadge = ev._hasAviso ? `<span class="badge-aviso" title="${ev._safe.avisos}">⚠️ Aviso</span>` : '';
            return `<div class="upcoming-event" data-event-id="${escapeHtml(ev.id)}" role="button" tabindex="0" style="cursor:pointer">` +
              `<span class="upcoming-time">🕐 ${ev._safe.hora}</span>` +
              `<span class="upcoming-place" title="${ev._safe.lugar}">${ev._safe.lugar || 'Sin lugar'}</span>` +
              `<div class="upcoming-person" style="display:flex;gap:6px;align-items:center">` +
              `<span class="badge-person ${ev._badgeClass}">${ev._personIcon} ${ev._safe.encargado || '-'}</span>` +
              `${avisoBadge}` +
              `</div>` +
              `</div>`;
          }).join('') +
          `</div></div>`;
      });
      container.innerHTML = html;
    }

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
          ? `<td><span class="badge-aviso" title="${e._safe.avisos}">⚠️ ${e._safe.avisos.substring(0, 20)}${e.avisos.length > 20 ? '...' : ''}</span></td>`
          : `<td>-</td>`;

        return `<tr onclick="showModalEventById('${escapeHtml(e.id)}')" style="cursor:pointer">` +
          `<td><span class="table-date">${formatDate(e._safe.fecha)}</span></td><td><span class="table-day">${e._safe.dia}</span></td><td>${e._safe.hora}</td>` +
          `<td title="${e._safe.lugar}">${e._safe.lugar || '-'}</td><td><span class="badge-person ${e._badgeClass}">${e._personIcon} ${e._safe.encargado || '-'}</span></td>` +
          `<td title="${e._safe.notas}">${e._safe.notas || '-'}</td>` +
          avisoCell +
          `<td class="table-money">${formatMoney(e.transPago)}</td>` +
          `<td class="table-money ${e._isPast ? 'paid' : ''}">${formatMoney(individualMusicianPay(e))}</td>` +
          `<td><span class="badge-status ${e._isPast ? 'badge-confirmed' : 'badge-pending'}">${e._isPast ? '✓ CONFIRMADO' : '⏳ PENDIENTE'}</span></td>` +
          `<td><span class="musicians-count">👥 ${e.numMusicos || '0'}</span></td></tr>`;
      }).join('');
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
      <div class="table-responsive">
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

    function renderAdminMonthlyUtilitySummary() {
      if (!isEventAdmin) return '';
      const summary = window.ReservasEventData.summarizeEventUtilities(allEvents);
      const monthLabel = SHEETS_CONFIG[currentMonth]?.label || 'mes seleccionado';
      const managerBreakdown = summary.byEncargado.length
        ? `<div class="admin-utility-managers">${summary.byEncargado.map(manager => `
            <div class="admin-utility-manager">
              <span>${escapeHtml(manager.encargado)} <small>(${manager.eventCount} eventos)</small></span>
              <strong>${escapeHtml(formatMoney(manager.total))}</strong>
            </div>
          `).join('')}</div>`
        : '';
      const summaryContent = summary.eventCount
        ? `
          <div class="admin-utility-total">
            <strong>${escapeHtml(formatMoney(summary.total))}</strong>
            <span>Calculada en ${summary.eventCount} de ${allEvents.length} reservas del mes</span>
          </div>
          ${managerBreakdown}
        `
        : '<p class="admin-utility-empty">No hay reservas con valor del evento y gastos suficientes para calcular utilidades.</p>';

      return `
        <section class="table-section admin-utility-summary" aria-label="Utilidad estimada del mes, solo administrador">
          <div>
            <h3>Utilidad estimada del encargado · ${escapeHtml(monthLabel)}</h3>
            <p>Valor del evento menos los gastos del evento (pago por músico × cantidad, transporte, sonido y extras).</p>
          </div>
          ${summaryContent}
        </section>
      `;
    }

    function renderEstadisticas() {
      const container = document.getElementById('estadisticasView');
      const searchTerm = document.getElementById('searchInput')?.value?.trim() || '';
      const events = filteredEvents;
      const monthlyUtilitySummary = renderAdminMonthlyUtilitySummary();

      if (!events.length) {
        container.innerHTML = monthlyUtilitySummary + (searchTerm
          ? `<div class="no-results">🔍 No hay coincidencias para "${escapeHtml(searchTerm)}"</div>`
          : '<div class="no-results">📭 No hay datos para mostrar estadísticas</div>');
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
      let html = monthlyUtilitySummary;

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

    function renderAgenda() {
      document.getElementById('agendaView').innerHTML = '<div class="loading">Vista de agenda en desarrollo...</div>';
    }

    function renderTabs() {
      const nav = document.getElementById('tabsNav');
      if (isPastMonth(currentMonth)) {
        nav.innerHTML = `<button class="tab-btn primary active" onclick="switchTab('historico')">📜 Histórico</button>
                      <button class="tab-btn" onclick="switchTab('calendario')">📅 Calendario</button>
                      <button class="tab-btn" onclick="switchTab('estadisticas')">📈 Estadísticas</button>`;
      } else if (isFutureMonth(currentMonth)) {
        // ✅ AHORA INCLUYE ESTADÍSTICAS
        nav.innerHTML = `<button class="tab-btn primary active" onclick="switchTab('tabla')">📊 Tabla</button>
                 <button class="tab-btn" onclick="switchTab('lista')">📝 Lista</button>
                 <button class="tab-btn" onclick="switchTab('calendario')">📅 Calendario</button>
                 <button class="tab-btn" onclick="switchTab('estadisticas')">📈 Estadísticas</button>`;

      } else {
        nav.innerHTML = `<button class="tab-btn primary active" onclick="switchTab('tabla')">📊 Tabla</button>
                 <button class="tab-btn" onclick="switchTab('lista')">📝 Lista</button>
                 <button class="tab-btn" onclick="switchTab('calendario')">📅 Calendario</button>
                 <button class="tab-btn" onclick="switchTab('estadisticas')">📈 Estadísticas</button>
                 <button class="tab-btn" onclick="switchTab('historico')">📜 Histórico</button>`;
      }
    }

    function switchTab(tabName) {
      document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
      document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
      document.querySelectorAll('.tab-btn').forEach(b => {
        if (b.getAttribute('onclick')?.includes(`'${tabName}'`)) b.classList.add('active');
      });
      const tabElement = document.getElementById(`tab-${tabName}`);
      if (!tabElement) {
        switchTab('tabla');
        return;
      }
      tabElement.classList.add('active');

      const map = {
        tabla: renderTable,
        lista: renderLista,
        calendario: renderCalendario,
        estadisticas: renderEstadisticas,
        historico: renderHistoricoCompleto
      };

      if (map[tabName]) {
        requestAnimationFrame(map[tabName]);
      }
    }

    function switchToDefaultTab(key) {
      document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
      document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
      const tab = isPastMonth(key) ? 'historico' : 'tabla';
      document.getElementById(`tab-${tab}`).classList.add('active');
      document.querySelectorAll('.tab-btn').forEach(b => {
        if (b.getAttribute('onclick')?.includes(`'${tab}'`)) b.classList.add('active');
      });
      requestAnimationFrame(tab === 'historico' ? renderHistoricoCompleto : renderTable);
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
            const activeTab = document.querySelector('.tab-content.active')?.id;
            const renderers = {
              'tab-tabla': renderTable,
              'tab-lista': renderLista,
              'tab-calendario': renderCalendario,
              'tab-estadisticas': renderEstadisticas,
              'tab-historico': renderHistoricoCompleto
            };
            renderers[activeTab]?.();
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
      document.getElementById('profileButton')?.addEventListener('click', openProfilePanel);
      document.getElementById('logoutButton')?.addEventListener('click', logout);
      document.getElementById('inviteUserButton')?.addEventListener('click', showCreateUserForm);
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
        } else if (event.target.id === 'passwordChangeForm') {
          event.preventDefault();
          changePassword(event.target);
        }
      });
      document.getElementById('modalBody')?.addEventListener('click', (event) => {
        const action = event.target.closest('[data-action]')?.dataset.action;
        if (action === 'edit-event') openEventForm(allEvents.find(item => item.id === activeEventId));
        if (action === 'delete-event') deleteEvent(activeEventId);
        if (action === 'copy-agenda-text') copyPreparedAgenda();
        if (action === 'native-share-agenda') sharePreparedAgenda();
      });
      document.addEventListener('keydown', (e) => {if (e.key === 'Escape') closeModal();});
      modal?.addEventListener('touchmove', (e) => {
        if (e.target.closest('.modal-body')) e.stopPropagation();
        else e.preventDefault();
      }, {passive: false});

      document.getElementById('closeDayPanel')?.addEventListener('click', closeDayPanel);
      document.getElementById('dayPanel')?.addEventListener('click', (e) => {
        if (e.target.id === 'dayPanel') closeDayPanel();
      });

      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && document.getElementById('dayPanel')?.classList.contains('active')) {
          closeDayPanel();
        }
      });
    }

    function closeModal(forceOrEvent = false) {
      const force = forceOrEvent === true;
      if (mustChangePassword && !force) return;
      document.getElementById('eventModal')?.classList.remove(
        'active', 'form-modal-active', 'reservation-form-modal', 'share-preview-modal'
      );
      document.body.style.overflow = '';
      activeEventId = null;
      preparedAgendaText = '';
    }

    function openModal(title) {
      const modal = document.getElementById('eventModal'), modalBody = document.getElementById('modalBody');
      modal.querySelector('.modal-header h3').textContent = title;
      const isForm = title !== '📅 Detalles del Evento';
      modal.querySelector('.modal-content').classList.toggle('form-modal', isForm);
      modal.classList.toggle('form-modal-active', isForm);
      modal.classList.toggle('reservation-form-modal', title === 'Agregar evento' || title === 'Editar evento');
      modal.classList.toggle('share-preview-modal', title === 'Compartir agenda futura');
      modal.classList.add('active');
      document.body.style.overflow = 'hidden';
      requestAnimationFrame(() => modal.querySelector('.modal-body')?.focus());
      return modalBody;
    }

    function showLoginForm() {
      if (mustChangePassword) {
        showPasswordChangeForm();
        return;
      }
      if (!supabaseClient) {
        showBackendStatus('Configura primero las credenciales públicas de Supabase.', 'warning');
        return;
      }
      const body = openModal('Iniciar sesión');
      body.innerHTML = `
        <form id="loginForm" class="event-form">
          <p class="form-help">Usa la cuenta autorizada en Supabase para administrar la agenda.</p>
          <label class="form-field">
            <span>Correo electrónico</span>
            <input name="email" type="email" autocomplete="username" required>
          </label>
          <label class="form-field">
            <span>Contraseña</span>
            <input name="password" type="password" autocomplete="current-password" required>
          </label>
          <div class="form-error" id="formError" role="alert"></div>
          <div class="form-actions">
            <button type="button" class="modal-btn-secondary" onclick="closeModal()">Cancelar</button>
            <button type="submit" class="modal-btn-primary">Iniciar sesión</button>
          </div>
        </form>
      `;
      body.querySelector('input')?.focus();
    }

    function showCreateUserForm() {
      if (!currentUser || !isEventAdmin) {
        showBackendStatus('Solo el administrador puede crear usuarios.', 'warning');
        return;
      }

      const body = openModal('Crear usuario');
      body.innerHTML = `
        <form id="createUserForm" class="event-form">
          <p class="form-help">Asigna una contraseña temporal. La persona deberá cambiarla al iniciar sesión por primera vez. Comparte la contraseña por un canal seguro; no se enviará por correo.</p>
          <label class="form-field">
            <span>Correo electrónico</span>
            <input name="email" type="email" maxlength="254" autocomplete="email" required>
          </label>
          <label class="form-field">
            <span>Contraseña temporal (mínimo 12 caracteres)</span>
            <input name="temporaryPassword" type="password" minlength="12" maxlength="128" autocomplete="new-password" required>
          </label>
          <label class="form-field">
            <span>Confirmar contraseña temporal</span>
            <input name="confirmTemporaryPassword" type="password" minlength="12" maxlength="128" autocomplete="new-password" required>
          </label>
          <div class="form-error" id="createUserError" role="alert" aria-live="polite"></div>
          <div class="form-help" id="createUserSuccess" role="status" aria-live="polite"></div>
          <div class="form-actions">
            <button type="button" class="modal-btn-secondary" onclick="closeModal()">Cancelar</button>
            <button type="submit" class="modal-btn-primary">Crear cuenta</button>
          </div>
        </form>
      `;
      body.querySelector('input')?.focus();
    }

    async function getFunctionInvocationError(error) {
      if (error.context instanceof Response) {
        const responseBody = await error.context.clone().json();
        if (responseBody && typeof responseBody.error === 'string') {
          return new Error(responseBody.error);
        }
      }
      return error;
    }

    async function createUser(form) {
      if (!currentUser || !isEventAdmin || !supabaseClient) {
        showBackendStatus('Solo el administrador puede crear usuarios.', 'warning');
        return;
      }

      const email = form.elements.email.value.trim().toLowerCase();
      const temporaryPassword = form.elements.temporaryPassword.value;
      const confirmTemporaryPassword = form.elements.confirmTemporaryPassword.value;
      const errorBox = form.querySelector('#createUserError');
      const successBox = form.querySelector('#createUserSuccess');
      const submit = form.querySelector('[type="submit"]');
      errorBox.textContent = '';
      successBox.textContent = '';
      if (!form.reportValidity()) return;
      if (temporaryPassword !== confirmTemporaryPassword) {
        errorBox.textContent = 'Las contraseñas temporales no coinciden.';
        return;
      }

      submit.disabled = true;
      try {
        const {data, error} = await supabaseClient.functions.invoke('admin-create-user', {
          body: {email, temporaryPassword}
        });
        if (error) throw await getFunctionInvocationError(error);

        successBox.textContent = `Cuenta creada para ${data?.email || email}. Comparte la contraseña temporal por un canal seguro.`;
        form.reset();
      } catch (error) {
        console.error('Error creando usuario:', error);
        errorBox.textContent = `No fue posible crear la cuenta: ${error.message}`;
      } finally {
        submit.disabled = false;
      }
    }

    function showPasswordChangeForm() {
      if (!currentUser || !mustChangePassword || !supabaseClient) return;
      const modal = document.getElementById('eventModal');
      if (modal?.classList.contains('active') && document.getElementById('passwordChangeForm')) return;

      const body = openModal('Cambia tu contraseña');
      body.innerHTML = `
        <form id="passwordChangeForm" class="event-form">
          <p class="form-help">Antes de usar la agenda, confirma tu contraseña temporal y define una contraseña nueva. Debe tener al menos 12 caracteres.</p>
          <label class="form-field">
            <span>Contraseña temporal actual</span>
            <input name="currentPassword" type="password" minlength="12" maxlength="128" autocomplete="current-password" required>
          </label>
          <label class="form-field">
            <span>Nueva contraseña</span>
            <input name="newPassword" type="password" minlength="12" maxlength="128" autocomplete="new-password" required>
          </label>
          <label class="form-field">
            <span>Confirmar nueva contraseña</span>
            <input name="confirmNewPassword" type="password" minlength="12" maxlength="128" autocomplete="new-password" required>
          </label>
          <div class="form-error" id="passwordChangeError" role="alert" aria-live="polite"></div>
          <div class="form-actions">
            <button type="button" class="modal-btn-secondary" onclick="logout()">Cerrar sesión</button>
            <button type="submit" class="modal-btn-primary">Cambiar y continuar</button>
          </div>
        </form>
      `;
      body.querySelector('input')?.focus();
    }

    async function changePassword(form) {
      if (!currentUser || !mustChangePassword || !supabaseClient) return;
      const errorBox = form.querySelector('#passwordChangeError');
      const submit = form.querySelector('[type="submit"]');
      const currentPassword = form.elements.currentPassword.value;
      const newPassword = form.elements.newPassword.value;
      const confirmNewPassword = form.elements.confirmNewPassword.value;
      errorBox.textContent = '';
      if (!form.reportValidity()) return;
      if (newPassword !== confirmNewPassword) {
        errorBox.textContent = 'Las contraseñas nuevas no coinciden.';
        return;
      }
      if (newPassword === currentPassword) {
        errorBox.textContent = 'La nueva contraseña debe ser diferente de la temporal.';
        return;
      }

      submit.disabled = true;
      try {
        const {error} = await supabaseClient.functions.invoke('complete-password-change', {
          body: {currentPassword, newPassword}
        });
        if (error) throw await getFunctionInvocationError(error);

        const {data, error: loginError} = await supabaseClient.auth.signInWithPassword({
          email: currentUser.email,
          password: newPassword
        });
        if (loginError) {
          const {error: signOutError} = await supabaseClient.auth.signOut();
          if (signOutError) {
            console.error('No fue posible cerrar sesión después de cambiar la contraseña:', signOutError);
          }
          showBackendStatus(
            `La contraseña se actualizó, pero no fue posible renovar la sesión. ${signOutError ? 'Cierra sesión manualmente y ' : ''}Inicia sesión con la nueva contraseña: ${loginError.message}`,
            'warning'
          );
          if (signOutError) {
            errorBox.textContent = 'La contraseña se actualizó, pero no se pudo cerrar la sesión. Cierra sesión manualmente y vuelve a entrar con tu nueva contraseña.';
          }
          return;
        }

        currentUser = data.user;
        mustChangePassword = window.ReservasEventData.requiresPasswordChange(currentUser);
        if (mustChangePassword) {
          throw new Error('La contraseña se actualizó, pero el cambio obligatorio sigue activo. Vuelve a iniciar sesión.');
        }
        closeModal(true);
        updateAuthControls();
        showBackendStatus('Contraseña actualizada. Ya puedes usar la agenda.', 'success');
        try {
          await refreshAvailableMonths(false);
          if (SHEETS_CONFIG[currentMonth]) await loadMonthData(currentMonth);
        } catch (refreshError) {
          console.error('No fue posible recargar la agenda después de cambiar la contraseña:', refreshError);
          showBackendStatus(
            `La contraseña se actualizó, pero no fue posible recargar la agenda: ${refreshError.message}`,
            'warning'
          );
        }
      } catch (error) {
        console.error('Error cambiando contraseña:', error);
        errorBox.textContent = `No fue posible cambiar la contraseña: ${error.message}`;
      } finally {
        submit.disabled = false;
      }
    }

    async function login(form) {
      const errorBox = form.querySelector('#formError');
      const submit = form.querySelector('[type="submit"]');
      submit.disabled = true;
      errorBox.textContent = '';
      try {
        const {error} = await supabaseClient.auth.signInWithPassword({
          email: form.elements.email.value.trim(),
          password: form.elements.password.value
        });
        if (error) throw error;
        closeModal();
      } catch (error) {
        console.error('Error iniciando sesión:', error);
        errorBox.textContent = `No fue posible iniciar sesión: ${error.message}`;
      } finally {
        submit.disabled = false;
      }
    }

    async function logout() {
      if (!supabaseClient) return;
      try {
        const {error} = await supabaseClient.auth.signOut();
        if (error) throw error;
      } catch (error) {
        console.error('Error cerrando sesión:', error);
        showBackendStatus(`No fue posible cerrar sesión: ${error.message}`, 'error');
      }
    }

    function openEventForm(event = null) {
      if (mustChangePassword) {
        showPasswordChangeForm();
        return;
      }
      if (!currentUser) {
        showLoginForm();
        return;
      }
      if (event && !window.ReservasEventData.canManageEvent(event, currentUser, isEventAdmin)) {
        renderEventDetails(event);
        return;
      }

      activeEventId = event?.id || null;
      const config = SHEETS_CONFIG[currentMonth];
      const monthStart = monthDateString(config.year, config.month, 1);
      const monthEnd = monthDateString(config.year, config.month + 1, 0);
      const today = window.ReservasDateUtils.currentDateInBogota();
      const minDate = event ? monthStart : today;
      const maxDate = event ? monthEnd : '';
      const eventDate = event?._dateObj
        ? monthDateString(event._dateObj.getFullYear(), event._dateObj.getMonth(), event._dateObj.getDate())
        : monthStart;
      const defaultDate = event ? eventDate : today;
      const musicianPayValue = event ? individualMusicianPay(event) : 70000;
      const privateFieldsSection = !event ||
        window.ReservasEventData.canManageEvent(event, currentUser, isEventAdmin)
        ? `
          <div class="form-field-wide private-fields-heading">
            <strong>Datos financieros y del cliente (opcionales)</strong>
            <span>Solo el creador o el administrador puede verlos. La utilidad se calcula con el valor del evento menos los gastos registrados.</span>
          </div>
          <label class="form-field">
            <span>Contacto del cliente</span>
            <input name="clienteContacto" type="text" maxlength="180" autocomplete="tel" value="${escapeHtml(event?.clienteContacto || '')}">
          </label>
          <label class="form-field">
            <span>Valor del evento (COP)</span>
            <input name="valorEvento" type="number" inputmode="decimal" min="0" max="9999999999.99" step="0.01" value="${escapeHtml(event?.valorEvento ?? '')}">
          </label>
          <label class="form-field">
            <span>Abono del cliente (COP)</span>
            <input name="abonoCliente" type="number" inputmode="decimal" min="0" max="9999999999.99" step="0.01" value="${escapeHtml(event?.abonoCliente ?? '')}">
          </label>
          <label class="form-field">
            <span>Valor a cobrar al cliente (COP)</span>
            <input name="valorCobrarCliente" type="number" inputmode="decimal" min="0" max="9999999999.99" step="0.01" value="${escapeHtml(event?.valorCobrarCliente ?? '')}">
          </label>
          <label class="form-field">
            <span>Pago de sonido (COP)</span>
            <input name="pagoSonido" type="number" inputmode="decimal" min="0" max="9999999999.99" step="0.01" value="${escapeHtml(event?.pagoSonido ?? '')}">
          </label>
          <label class="form-field">
            <span>Gasto extra (COP)</span>
            <input name="gastoExtra" type="number" inputmode="decimal" min="0" max="9999999999.99" step="0.01" value="${escapeHtml(event?.gastoExtra ?? '')}">
          </label>
        `
        : `
          <div class="form-field-wide private-fields-heading">
            <strong>Datos privados</strong>
            <span>Solo la cuenta que creó esta reserva puede verlos o editarlos.</span>
          </div>
        `;
      const body = openModal(event ? 'Editar evento' : 'Agregar evento');
      body.innerHTML = `
        <form id="eventForm" class="event-form">
          <div class="form-grid">
            <label class="form-field">
              <span>Fecha *</span>
              <input name="fecha" type="date" min="${minDate}" ${maxDate ? `max="${maxDate}"` : ''} value="${defaultDate}" required aria-required="true">
            </label>
            <label class="form-field">
              <span>Hora *</span>
              <input name="hora" type="time" value="${escapeHtml(event?._timeValue || timeToInput(event?.hora) || '19:00')}" required aria-required="true">
            </label>
            <label class="form-field">
              <span>Lugar *</span>
              <input name="lugar" type="text" maxlength="180" autocomplete="organization" value="${escapeHtml(event?.lugar || '')}" required aria-required="true">
            </label>
            <label class="form-field">
              <span>Encargado *</span>
              <input name="encargado" type="text" maxlength="100" value="${escapeHtml(event?.encargado || '')}" required aria-required="true">
            </label>
            <label class="form-field">
              <span>Pago por músico (COP)</span>
              <input name="pagoMusico" type="number" inputmode="decimal" min="0" max="9999999999.99" step="0.01" value="${escapeHtml(musicianPayValue)}">
            </label>
            <label class="form-field">
              <span>Número de músicos</span>
              <input name="numMusicos" type="number" inputmode="numeric" min="0" step="1" value="${escapeHtml(event?.numMusicos ?? '0')}">
            </label>
            <label class="form-field">
              <span>Transporte (COP)</span>
              <input name="transPago" type="number" inputmode="decimal" min="0" step="0.01" value="${escapeHtml(event?.transPago ?? '0')}">
            </label>
            <label class="form-field form-field-wide">
              <span>Notas</span>
              <textarea name="notas" maxlength="1000" rows="2">${escapeHtml(event?.notas || '')}</textarea>
            </label>
            <label class="form-field form-field-wide">
              <span>Avisos</span>
              <textarea name="avisos" maxlength="1000" rows="2">${escapeHtml(event?.avisos || '')}</textarea>
            </label>
            ${privateFieldsSection}
            ${isEventAdmin ? `<label class="form-field form-field-wide">
              <span>Gastos del evento (COP)</span>
              <output id="eventExpenses">—</output>
              <small>Pago por músico × cantidad + transporte + sonido + gasto extra</small>
            </label>` : ''}
          </div>
          <div class="form-error" id="formError" role="alert" aria-live="polite"></div>
          <div class="form-actions">
            <button type="button" class="modal-btn-secondary" onclick="closeModal()">Cancelar</button>
            <button type="submit" class="modal-btn-primary">${event ? 'Guardar cambios' : 'Crear evento'}</button>
          </div>
        </form>
      `;
      const eventForm = body.querySelector('#eventForm');
      const expensesOutput = eventForm.querySelector('#eventExpenses');
      if (expensesOutput) {
        const updateExpenses = () => {
          const fields = eventForm.elements;
          const total = window.ReservasEventData.calculateEventExpenses({
            pagoMusico: fields.pagoMusico.value,
            numMusicos: fields.numMusicos.value,
            transPago: fields.transPago.value,
            pagoSonido: fields.pagoSonido.value,
            gastoExtra: fields.gastoExtra.value
          });
          expensesOutput.value = total === null ? 'Revisa la cantidad de músicos y los gastos' : formatMoney(total);
        };
        eventForm.addEventListener('input', updateExpenses);
        updateExpenses();
      }
      eventForm.addEventListener('input', () => {
        eventForm.querySelectorAll('[aria-invalid="true"]').forEach(field => {
          field.removeAttribute('aria-invalid');
          field.removeAttribute('aria-describedby');
        });
        eventForm.querySelector('#formError').textContent = '';
      });
    }

    const timeToInput = value => window.ReservasDateUtils.timeToInput(value);
    const eventFormToDatabase = form => window.ReservasEventData.eventFormToDatabase(form);
    const privateEventFormToDatabase = form => window.ReservasEventData.privateEventFormToDatabase(form);

    async function savePrivateEventDetails(eventId, ownerId, details) {
      if (Object.values(details).every(value => value === null)) {
        const {error} = await supabaseClient
          .from('event_private_details')
          .delete()
          .eq('event_id', eventId);
        if (error) throw error;
        return;
      }

      const {error} = await supabaseClient
        .from('event_private_details')
        .upsert({
          event_id: eventId,
          owner_id: ownerId,
          ...details
        }, {onConflict: 'event_id'});
      if (error) throw error;
    }

    async function saveEvent(form) {
      if (mustChangePassword) {
        showPasswordChangeForm();
        return;
      }
      if (!currentUser || !supabaseClient) return;
      const errorBox = form.querySelector('#formError');
      const submit = form.querySelector('[type="submit"]');
      errorBox.textContent = '';
      const eventToEdit = activeEventId
        ? allEvents.find(event => event.id === activeEventId)
        : null;
      if (activeEventId &&
          !window.ReservasEventData.canManageEvent(eventToEdit, currentUser, isEventAdmin)) {
        errorBox.textContent = 'Solo el creador o el administrador puede modificar esta reserva.';
        return;
      }
      if (!form.reportValidity()) return;

      const validation = window.ReservasEventData.validateEventForm(form);
      if (!validation.valid) {
        errorBox.textContent = validation.errors.map(error => error.message).join(' ');
        validation.errors.forEach(error => {
          const field = form.elements[error.field];
          field.setAttribute('aria-invalid', 'true');
          field.setAttribute('aria-describedby', 'formError');
        });
        form.elements[validation.errors[0].field].focus();
        return;
      }

      const payload = eventFormToDatabase(form);
      const privatePayload = form.elements.clienteContacto
        ? privateEventFormToDatabase(form)
        : null;
      const isNewEvent = !activeEventId;
      submit.disabled = true;
      errorBox.textContent = '';
      try {
        const {data: reservationsOnDate, error: scheduleError} = await supabaseClient
          .from('events')
          .select('id,fecha,hora,lugar,encargado')
          .eq('fecha', payload.fecha);
        if (scheduleError) throw scheduleError;
        const conflict = window.ReservasEventData.findSchedulingConflict(
          reservationsOnDate || [],
          payload.fecha,
          payload.hora,
          isNewEvent ? null : activeEventId
        );
        if (conflict) {
          const conflictTime = window.ReservasDateUtils.formatTimeForDisplay(conflict.hora);
          const conflictPlace = String(conflict.lugar || '').trim();
          throw new Error(
            `Ya existe una reserva a las ${conflictTime}${conflictPlace ? ` en ${conflictPlace}` : ''}. ` +
            'Debe haber al menos 30 minutos de diferencia.'
          );
        }

        const result = !isNewEvent
          ? await supabaseClient.from('events').update(payload).eq('id', activeEventId).select('id').single()
          : await supabaseClient.from('events').insert(payload).select('id').single();
        if (result.error) throw result.error;
        if (privatePayload) {
          try {
            const ownerId = eventToEdit?.createdBy || currentUser.id;
            await savePrivateEventDetails(result.data.id, ownerId, privatePayload);
          } catch (privateError) {
            if (isNewEvent) {
              const {error: rollbackError} = await supabaseClient
                .from('events')
                .delete()
                .eq('id', result.data.id);
              if (rollbackError) {
                throw new Error(
                  `No se guardaron los datos privados (${privateError.message}) y no se pudo revertir el evento (${rollbackError.message}).`
                );
              }
              throw new Error(`No se guardó el evento porque falló el guardado privado: ${privateError.message}`);
            }
            throw new Error(`El evento se guardó, pero fallaron sus datos privados: ${privateError.message}`);
          }
        }
        closeModal();
        await refreshAvailableMonths(false);
        const [year, month] = payload.fecha.split('-').map(Number);
        const savedMonth = `${getMonthName(month - 1).toLowerCase()}-${year}`;
        if (SHEETS_CONFIG[savedMonth]) {
          currentMonth = savedMonth;
          filterMonthsByYear(year);
          switchMonth(savedMonth);
        }
      } catch (error) {
        console.error('Error guardando evento:', error);
        errorBox.textContent = `No fue posible guardar el evento: ${error.message}`;
      } finally {
        submit.disabled = false;
      }
    }

    async function deleteEvent(id) {
      if (mustChangePassword) {
        showPasswordChangeForm();
        return;
      }
      if (!currentUser || !supabaseClient || !id) return;
      if (!window.ReservasEventData.canManageEvent(
        allEvents.find(event => event.id === id),
        currentUser,
        isEventAdmin
      )) {
        showBackendStatus('Solo el creador o el administrador puede eliminar esta reserva.', 'warning');
        return;
      }
      if (!window.confirm('¿Eliminar este evento? Esta acción no se puede deshacer.')) return;

      try {
        const {error} = await supabaseClient.from('events').delete().eq('id', id).select('id').single();
        if (error) throw error;
        closeModal();
        await refreshAvailableMonths(false);
        if (SHEETS_CONFIG[currentMonth]) {
          await loadMonthData(currentMonth);
        } else {
          monthSelected = false;
          hideDataSections();
        }
      } catch (error) {
        console.error('Error eliminando evento:', error);
        showBackendStatus(`No fue posible eliminar el evento: ${error.message}`, 'error');
      }
    }

    // ========================================
    // MODAL DETALLES
    // ========================================
    window.showModalEvent = function (fecha, hora) {
      const event = allEvents.find(item => item.fecha === fecha && item.hora === hora);
      if (event) renderEventDetails(event);
    };

    window.showModalEventById = function (id) {
      const event = allEvents.find(item => item.id === id);
      if (event) renderEventDetails(event);
    };

    function renderEventDetails(event) {
      activeEventId = event.id;
      const d = event._dateObj;
      const dn = d.toLocaleDateString('es-CO', {weekday: 'long'});
      const fd = d.toLocaleDateString('es-CO', {day: 'numeric', month: 'long', year: 'numeric'});

      const avisoSection = event._hasAviso ? `
        <div class="modal-aviso-section">
          <div class="modal-aviso-icon">⚠️</div>
          <div class="modal-aviso-content">
            <div class="modal-aviso-title">🚨 AVISO IMPORTANTE</div>
            <div class="modal-aviso-text">${escapeHtml(event.avisos)}</div>
          </div>
        </div>
      ` : '';

      const eventUtility = isEventAdmin
        ? window.ReservasEventData.calculateEventUtilityForEvent(event)
        : null;
      const privateRows = window.ReservasEventData.canManageEvent(
        event,
        currentUser,
        isEventAdmin
      ) ? [
        event.clienteContacto
          ? `<div class="modal-row"><div class="modal-icon">📞</div><div class="modal-content-wrapper"><div class="modal-label">CONTACTO DEL CLIENTE</div><div class="modal-value">${escapeHtml(event.clienteContacto)}</div></div></div>`
          : '',
        event.valorEvento !== ''
          ? `<div class="modal-row"><div class="modal-icon">💵</div><div class="modal-content-wrapper"><div class="modal-label">VALOR DEL EVENTO</div><div class="modal-value">${formatMoney(event.valorEvento)}</div></div></div>`
          : '',
        event.abonoCliente !== ''
          ? `<div class="modal-row"><div class="modal-icon">💳</div><div class="modal-content-wrapper"><div class="modal-label">ABONO DEL CLIENTE</div><div class="modal-value">${formatMoney(event.abonoCliente)}</div></div></div>`
          : '',
        event.valorCobrarCliente !== ''
          ? `<div class="modal-row"><div class="modal-icon">🧾</div><div class="modal-content-wrapper"><div class="modal-label">VALOR A COBRAR AL CLIENTE</div><div class="modal-value">${formatMoney(event.valorCobrarCliente)}</div></div></div>`
          : '',
        event.pagoSonido !== ''
          ? `<div class="modal-row"><div class="modal-icon">🔊</div><div class="modal-content-wrapper"><div class="modal-label">PAGO DE SONIDO</div><div class="modal-value">${formatMoney(event.pagoSonido)}</div></div></div>`
          : '',
        event.gastoExtra !== ''
          ? `<div class="modal-row"><div class="modal-icon">➕</div><div class="modal-content-wrapper"><div class="modal-label">GASTO EXTRA</div><div class="modal-value">${formatMoney(event.gastoExtra)}</div></div></div>`
          : ''
      ].filter(Boolean).join('') : '';
      const adminEventUtilityMessage = event.valorEvento === ''
        ? 'No calculada: falta registrar el valor del evento.'
        : Number(event.numMusicos) <= 0
          ? 'No calculada: indica el número de músicos.'
          : 'No calculada: revisa los importes de los gastos.';
      const adminEventUtilityRow = isEventAdmin
        ? `<div class="modal-row admin-event-utility"><div class="modal-icon">📈</div><div class="modal-content-wrapper"><div class="modal-label">UTILIDAD ESTIMADA DEL ENCARGADO</div><div class="modal-value">${eventUtility === null ? adminEventUtilityMessage : formatMoney(eventUtility)}</div></div></div>`
        : '';
      const expenses = isEventAdmin ? window.ReservasEventData.calculateEventExpenses(event) : null;
      const expensesRow = isEventAdmin
        ? `<div class="modal-row"><div class="modal-icon">🧾</div><div class="modal-content-wrapper"><div class="modal-label">GASTOS DEL EVENTO</div><div class="modal-value">${expenses === null ? 'Revisa la cantidad de músicos y los gastos' : formatMoney(expenses)}</div></div></div>`
        : '';

      const creationMetadataSection = isEventAdmin
        ? `<div class="modal-row admin-event-metadata"><div class="modal-icon">🛡️</div><div class="modal-content-wrapper"><div class="modal-label">DATOS DE CREACIÓN</div><div class="modal-value">${event.creationMetadataUnavailable ? 'No disponibles; actualiza el esquema de Supabase.' : `Cuenta creadora: ${event.creatorEmail ? escapeHtml(event.creatorEmail) : 'Sin cuenta registrada'}<br>Creada: ${formatAuditTimestamp(event.createdAt)}<br>Última actualización: ${formatAuditTimestamp(event.updatedAt)}`}</div></div></div>`
        : '';

      const modalBody = openModal('📅 Detalles del Evento');
      modalBody.innerHTML =
        `<div class="modal-date-section"><div class="modal-date-main"><span style="background:#d32f2f;color:white;padding:2px 10px;border-radius:6px;font-size:0.85rem;font-weight:700;">${d.getDate()}</span> ${dn.charAt(0).toUpperCase() + dn.slice(1)}, ${fd}</div><div class="modal-date-time"><span>🕐</span><span>${event._safe.hora}</span></div></div>` +
        avisoSection +
        `<div class="modal-row"><div class="modal-icon">📍</div><div class="modal-content-wrapper"><div class="modal-label">LUGAR</div><div class="modal-value">${event._safe.lugar || 'Sin lugar'}</div></div></div>` +
        `<div class="modal-row"><div class="modal-icon">🎹</div><div class="modal-content-wrapper"><div class="modal-label">ENCARGADO</div><div class="modal-value">${event._safe.encargado || '-'} <span class="modal-badge modal-badge-purple">🎹 ${event._safe.encargado || '-'}</span></div></div></div>` +
        `<div class="modal-row"><div class="modal-icon">👥</div><div class="modal-content-wrapper"><div class="modal-label">MÚSICOS</div><div class="modal-value">${event.numMusicos || '0'} integrantes</div></div></div>` +
        `<div class="modal-row"><div class="modal-icon">📝</div><div class="modal-content-wrapper"><div class="modal-label">NOTAS</div><div class="modal-value">${event._safe.notas || 'Sin notas'}</div></div></div>` +
        `<div class="modal-row"><div class="modal-icon">🚗</div><div class="modal-content-wrapper"><div class="modal-label">TRANSPORTE</div><div class="modal-value money-transport">${formatMoney(event.transPago)}</div></div></div>` +
        `<div class="modal-row"><div class="modal-icon">💰</div><div class="modal-content-wrapper"><div class="modal-label">PAGO POR MÚSICO</div><div class="modal-value money-event">${formatMoney(individualMusicianPay(event))}</div></div></div>` +
        privateRows +
        expensesRow +
        adminEventUtilityRow +
        creationMetadataSection +
        `<div class="modal-row"><div class="modal-icon">✅</div><div class="modal-content-wrapper"><div class="modal-label">ESTADO</div><div class="modal-value"><span class="modal-badge modal-badge-green">${event._isPast ? 'CONFIRMADO' : 'PENDIENTE'}</span></div></div></div>` +
        `<div class="form-actions event-detail-actions">${window.ReservasEventData.canManageEvent(event, currentUser, isEventAdmin) ? `<button type="button" class="modal-btn-secondary" data-action="delete-event">Eliminar</button><button type="button" class="modal-btn-primary" data-action="edit-event">Editar</button>` : ''}<button type="button" class="modal-btn-close" onclick="closeModal()">Cerrar</button></div>`;
    }

    // ========================================
    // 🚨 BANNER DE AVISOS ANDANTES
    // ========================================
    function renderAvisoBanner() {
      const banner = document.getElementById('avisoBanner');
      const track = document.getElementById('avisoTrack');
      const dotsContainer = document.getElementById('avisoDots');

      if (localStorage.getItem('avisoBannerClosed') === 'true') {
        banner.style.display = 'none';
        return;
      }

      const now = new Date();
      const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      const avisosActivos = allEvents.filter(e =>
        e._hasAviso &&
        e._dateObj &&
        e._dateObj >= todayStart
      ).sort((a, b) => a._dateObj - b._dateObj);

      if (avisosActivos.length === 0) {
        banner.style.display = 'none';
        return;
      }

      avisoSlides = avisosActivos;
      currentAvisoIndex = 0;

      track.innerHTML = avisoSlides.map((aviso, index) => {
        const dateObj = aviso._dateObj;
        const dateStr = dateObj.toLocaleDateString('es-CO', {day: 'numeric', month: 'short'});
        const timeStr = aviso.hora;
        const avisoText = aviso.avisos.length > 100 ? aviso.avisos.substring(0, 100) + '...' : aviso.avisos;

        return `
          <div class="aviso-banner-slide" data-index="${index}" onclick="showAvisoDetalle(${index})" title="Ver detalle completo">
            <span class="aviso-banner-date">📅 ${dateStr} ${timeStr}</span>
            <span class="aviso-banner-text">${escapeHtml(avisoText)}</span>
          </div>
        `;
      }).join('');

      dotsContainer.innerHTML = avisoSlides.map((_, index) =>
        `<span class="aviso-banner-dot ${index === 0 ? 'active' : ''}" onclick="goToAviso(${index})" title="Aviso ${index + 1}"></span>`
      ).join('');

      updateAvisoTrack();
      startAvisoCarousel();

      banner.style.display = 'flex';
      banner.classList.add('pulsing');
    }

    function startAvisoCarousel() {
      if (avisoInterval) clearInterval(avisoInterval);
      avisoInterval = setInterval(() => {
        currentAvisoIndex = (currentAvisoIndex + 1) % avisoSlides.length;
        updateAvisoTrack();
        updateAvisoDots();
      }, AVISO_ROTATION_TIME);
    }

    function updateAvisoTrack() {
      const track = document.getElementById('avisoTrack');
      track.style.transform = `translateX(-${currentAvisoIndex * 100}%)`;
    }

    function updateAvisoDots() {
      const dots = document.querySelectorAll('.aviso-banner-dot');
      dots.forEach((dot, index) => {
        dot.classList.toggle('active', index === currentAvisoIndex);
      });
    }

    window.goToAviso = function (index) {
      currentAvisoIndex = index;
      updateAvisoTrack();
      updateAvisoDots();
      startAvisoCarousel();
    };

    window.showAvisoDetalle = function (index) {
      const aviso = avisoSlides[index];
      if (aviso) {
        switchTab('tabla');
        setTimeout(() => {
          showModalEventById(aviso.id);
        }, 300);
      }
    };

    function closeAvisoBanner() {
      const banner = document.getElementById('avisoBanner');
      banner.style.display = 'none';
      if (avisoInterval) {
        clearInterval(avisoInterval);
        avisoInterval = null;
      }
      localStorage.setItem('avisoBannerClosed', 'true');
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
    function getCurrentColombiaMonth() {
      const now = new Date();
      const colombiaTimeStr = now.toLocaleString('en-US', {
        timeZone: 'America/Bogota',
        year: 'numeric', month: 'numeric', day: 'numeric',
        hour: 'numeric', minute: 'numeric', second: 'numeric'
      });
      const colombiaTime = new Date(colombiaTimeStr);
      const monthNames = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
      const currentMonthNum = colombiaTime.getMonth();
      const currentYear = colombiaTime.getFullYear();
      const monthKey = `${monthNames[currentMonthNum]}-${currentYear}`.toLowerCase();

      if (SHEETS_CONFIG[monthKey]) {
        console.log(`✅ Mes detectado: ${monthKey.toUpperCase()}`);
        return monthKey;
      }
      const availableMonths = Object.keys(SHEETS_CONFIG);
      return availableMonths.length > 0 ? availableMonths[0] : '';
    }
