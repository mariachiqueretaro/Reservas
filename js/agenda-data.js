// Consultas de lectura a Supabase y carga de la agenda.
// Conserva la sesión de auth.js y el estado de app.js.

const PUBLIC_EVENT_COLUMNS = 'id,fecha,hora,lugar,encargado,pago,pago_musico,num_musicos,trans_pago,realizado';
    const PROFILE_EVENT_COLUMNS = 'id,fecha,hora,lugar,encargado';
    const ADMIN_UTILITY_EVENT_COLUMNS = 'fecha,hora,encargado,pago,pago_musico,num_musicos,trans_pago,realizado,event_private_details(valor_evento,abono_cliente,valor_cobrar_cliente,pago_sonido,gasto_extra)';
    const PRIVATE_EVENT_COLUMNS = 'revision,created_by,event_private_details(notas,cliente_contacto,valor_evento,abono_cliente,valor_cobrar_cliente,pago_sonido,gasto_extra)';

    // Solo en memoria. Al invalidar, descartar también las consultas pendientes.
    const monthlyReservations = new Map();
    function clearMonthlyReservations() {
      monthlyReservations.clear();
      monthLoadRequestId++;
    }

    async function refreshAvailableMonths(loadSelected = true) {
      if (!supabaseClient) return;

      // Se actualiza el selector tras guardar, mover o eliminar una reserva.
      clearMonthlyReservations();
      const result = await supabaseClient.rpc('reservation_months');
      let data = result.data;
      // Mantener la agenda disponible si la función aún no está en la caché de la API.
      if (result.error) {
        console.warn('No se pudieron consultar los meses por RPC:', result.error.code);
        const fallback = await supabaseClient.from('events').select('fecha').order('fecha').limit(10000);
        if (fallback.error) throw fallback.error;
        data = fallback.data.map(row => row.fecha);
      }

      Object.keys(SHEETS_CONFIG).forEach(key => delete SHEETS_CONFIG[key]);
      const monthNames = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
        'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

      (data || []).forEach(date => {
        const match = /^(\d{4})-(\d{2})-\d{2}$/.exec(date || '');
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
        showBackendStatus('No hay eventos con fecha programada.', 'info');
        return;
      }

      if (!loadSelected) return;

      const currentKey = getCurrentColombiaMonth();
      monthSelected = false;
      currentMonth = SHEETS_CONFIG[currentKey] ? currentKey : availableKeys[0];
      switchMonth(currentMonth);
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
          .select(PROFILE_EVENT_COLUMNS)
          .eq('created_by', userId)
          .order('fecha', {ascending: true})
          .order('hora', {ascending: true})
          .order('id', {ascending: true})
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

    async function fetchAdminUtilityEvents(userId, sessionVersion) {
      const checkAccess = () => {
        if (!supabaseClient || !isEventAdmin || !isCurrentAgendaSession(userId, sessionVersion)) {
          throw new Error('Se requiere una sesión de administrador para consultar las utilidades.');
        }
      };

      const pageSize = 1000;
      const events = [];
      for (let offset = 0; ; offset += pageSize) {
        checkAccess();
        const {data, error} = await supabaseClient
          .from('events')
          .select(ADMIN_UTILITY_EVENT_COLUMNS)
          .order('fecha', {ascending: true})
          .order('hora', {ascending: true})
          .order('id', {ascending: true})
          .range(offset, offset + pageSize - 1);
        checkAccess();
        if (error) throw error;
        if (!Array.isArray(data)) throw new Error('Supabase devolvió una respuesta de utilidades inválida.');
        events.push(...data);
        if (data.length < pageSize) break;
      }
      return events;
    }

    async function fetchPendingDepositsByManager(userId, sessionVersion, admin) {
      const check = () => {
        if (!supabaseClient || admin !== isEventAdmin || !isCurrentAgendaSession(userId, sessionVersion)) {
          throw new Error('La sesión cambió antes de completar la consulta.');
        }
      };
      check();
      const result = await supabaseClient.rpc('pending_deposits_by_manager');
      check();
      if (!result.error) {
        if (!Array.isArray(result.data)) throw new Error('Respuesta de abonos inválida.');
        return result.data;
      }
      // Compatibilidad solamente si la RPC no existe (instalación anterior).
      // Los errores de permisos, red y validación se muestran; no se ocultan.
      if (!['PGRST202','42883'].includes(result.error.code)) throw result.error;
      const now = window.ReservasDateUtils.currentDateTimeInBogota();
      const rows = [];
      for (let offset = 0; ; offset += 1000) {
        check();
        let query = supabaseClient.from('events')
          .select('id,fecha,hora,aplazado,encargado,created_by,event_private_details!inner(abono_cliente)')
          .or(`aplazado.eq.true,fecha.gte.${now.date}`)
          .gt('event_private_details.abono_cliente', 0)
          .order('id')
          .range(offset, offset + 999);
        if (!admin) query = query.eq('created_by', userId);
        const {data,error} = await query;
        check();
        if (error) throw error;
        if (!Array.isArray(data)) throw new Error('Respuesta de abonos inválida.');
        rows.push(...data.filter(row => admin || row.created_by === userId));
        if (data.length < 1000) break;
      }
      return window.ReservasEventData.summarizePendingDepositsByManager(rows, now);
    }

    // ========================================
    // CARGA DE DATOS
    // ========================================
    async function loadMonthData(monthKey) {
      const keepCalendarOpen = document.getElementById('tab-calendario')?.classList.contains('active') || false;
      const requestId = ++monthLoadRequestId;
      const config = SHEETS_CONFIG[monthKey];
      const key = JSON.stringify([agendaSessionVersion, currentUser?.id, isEventAdmin, mustChangePassword, monthKey]);
      const cached = monthlyReservations.get(key);
      const cacheHit = cached && cached.expires > Date.now();
      if (!cacheHit) {
        const tbody = document.getElementById('tableBody');
        tbody.innerHTML = `<tr><td colspan="${reservationColumnCount()}" class="loading">Cargando ${config.label}...</td></tr>`;
        document.getElementById('upcomingCards').innerHTML = '<div class="loading">Cargando...</div>';
        document.getElementById('historicoView').innerHTML = '<div class="loading">Cargando histórico...</div>';
        document.getElementById('calendarGrid').innerHTML = '<div class="loading" style="grid-column:1/-1;text-align:center;padding:20px;">Cargando calendario...</div>';
      }

      try {
        if (!supabaseClient) throw new Error('Supabase no está configurado.');
        let data;
        let creationMetadataByEventId = new Map();
        let creationMetadataError = null;
        if (cacheHit) {
          ({data, creationMetadataByEventId} = cached);
        } else {
          const startDate = monthDateString(config.year, config.month, 1);
          const endDate = monthDateString(config.year, config.month + 1, 1);
          const eventColumns = currentUser
            ? `${PUBLIC_EVENT_COLUMNS},${PRIVATE_EVENT_COLUMNS}`
            : PUBLIC_EVENT_COLUMNS;
          const {data: rows, error} = await supabaseClient
            .from('events')
            .select(eventColumns)
            .gte('fecha', startDate)
            .lt('fecha', endDate)
            .order('fecha')
            .order('hora');
          if (error) throw error;
          if (requestId !== monthLoadRequestId || monthKey !== currentMonth) return;

          data = rows;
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
          if (!creationMetadataError && !mustChangePassword) {
            monthlyReservations.delete(key);
            if (monthlyReservations.size >= 6) monthlyReservations.delete(monthlyReservations.keys().next().value);
            monthlyReservations.set(key, {data, creationMetadataByEventId, expires: Date.now() + 60_000});
          }
        }

        const now = window.ReservasDateUtils.currentDateTimeInBogota();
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
          // No usar datos privados para otra cuenta, aun ante una respuesta inesperada.
          if (!window.ReservasEventData.canManageEvent(event, currentUser, isEventAdmin)) {
            event.notas = '';
          }
          event.revision = row.revision == null ? null : String(row.revision);
          event.creationMetadataUnavailable = Boolean(creationMetadataError);
          return event;
        }).map(event => {
          const cacheKey = `${event.id}|${event._dateValue}|${event._timeValue}`;
          event._dateObj = parseEventDateObjectCached(event._dateValue, event._timeValue, cacheKey);
          event._isPast = event._dateObj ? !window.ReservasEventData.isFutureReservation(event, now) : false;
          event._badgeClass = getPersonBadgeClassCached(event.encargado);
          event._personIcon = getPersonIconCached(event.encargado);
          event._personColor = getPersonColor(event.encargado);
          event._safe = {
            fecha: escapeHtml(event.fecha),
            dia: escapeHtml(event.dia),
            hora: escapeHtml(event.hora),
            notas: escapeHtml(event.notas),
            lugar: escapeHtml(event.lugar),
            encargado: escapeHtml(event.encargado)
          };
          return event;
        });

        applyFilters();
        clearBackendStatus();
        requestAnimationFrame(() => {
          if (requestId !== monthLoadRequestId || monthKey !== currentMonth) return;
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
        if (requestId !== monthLoadRequestId || monthKey !== currentMonth) return;
        console.error('Error cargando datos:', error);
        document.getElementById('tableBody').innerHTML =
          `<tr><td colspan="${reservationColumnCount()}" class="error">⚠️ Error: ${escapeHtml(error.message)}</td></tr>`;
        showBackendStatus(`No fue posible cargar los eventos: ${error.message}`, 'error');
      }
    }

    // Consulta independiente de los meses. Los aplazados no llegan a allEvents.
    async function fetchPostponedReservations(userId, sessionVersion) {
      const rows = [];
      for (let offset = 0; ; offset += 1000) {
        if (!isCurrentAgendaSession(userId, sessionVersion)) throw new Error('La sesión cambió.');
        const {data, error} = await supabaseClient.from('events')
          .select(`${PUBLIC_EVENT_COLUMNS},aplazado,${PRIVATE_EVENT_COLUMNS}`)
          .eq('aplazado', true).order('id').range(offset, offset + 999);
        if (error) throw error;
        if (!isCurrentAgendaSession(userId, sessionVersion)) throw new Error('La sesión cambió.');
        rows.push(...data);
        if (data.length < 1000) break;
      }
      return rows.filter(row => isEventAdmin || row.created_by === userId);
    }

    function managedReservationFromRow(row) {
      const event = databaseRowToEvent(row);
      event.revision = row.revision == null ? null : String(row.revision);
      event._dateObj = event.aplazado ? null : parseEventDateObjectCached(event._dateValue, event._timeValue, `${event.id}|${event._dateValue}|${event._timeValue}`);
      event._isPast = !event.aplazado && !window.ReservasEventData.isFutureReservation(event, window.ReservasDateUtils.currentDateTimeInBogota());
      event._safe = Object.fromEntries(['fecha','dia','hora','lugar','encargado','notas'].map(key => [key, escapeHtml(event[key])]));
      return event;
    }

    async function fetchManagedReservation(id) {
      const userId = currentUser?.id;
      const sessionVersion = agendaSessionVersion;
      const {data, error} = await supabaseClient.from('events')
        .select(`${PUBLIC_EVENT_COLUMNS},aplazado,${PRIVATE_EVENT_COLUMNS}`).eq('id', id).maybeSingle();
      if (error) throw error;
      if (!data || !isCurrentAgendaSession(userId, sessionVersion) ||
          (!isEventAdmin && data.created_by !== userId)) return null;
      let row = data;
      let metadataUnavailable = false;
      if (isEventAdmin) {
        const {data: metadata, error: metadataError} = await supabaseClient.rpc('get_event_creation_metadata', {p_event_ids: [id]});
        if (!isCurrentAgendaSession(userId, sessionVersion) || (!isEventAdmin && data.created_by !== userId)) return null;
        metadataUnavailable = Boolean(metadataError);
        if (metadata?.length && isEventAdmin) row = {...data, ...metadata[0]};
      }
      const event = managedReservationFromRow(row);
      event.creationMetadataUnavailable = metadataUnavailable;
      return event;
    }
