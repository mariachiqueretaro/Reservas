// Preparación, vista previa y acciones de compartir la agenda.
// No envía mensajes automáticamente.

let preparedAgendaText = '';

    function setShareStatus(message, type = 'info') {
      const status = document.getElementById('shareStatus');
      if (!status) return;
      status.className = `share-status ${type}`;
      status.textContent = message;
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

      const userId = currentUser.id;
      const sessionVersion = agendaSessionVersion;
      button.disabled = true;
      setShareStatus('Preparando la agenda futura…');
      try {
        const now = window.ReservasDateUtils.currentDateTimeInBogota();
        const reservations = await fetchReservationsForSharing(now);
        if (!isCurrentAgendaSession(userId, sessionVersion)) return;
        if (!reservations.length) {
          setShareStatus('No hay reservas futuras para compartir.', 'info');
          return;
        }

        preparedAgendaText = window.ReservasEventData.formatAgendaText(reservations);
        renderSharePreview(preparedAgendaText);
        setShareStatus(`${reservations.length} reservas preparadas para compartir.`, 'success');
      } catch (error) {
        if (!isCurrentAgendaSession(userId, sessionVersion)) return;
        console.error('Error preparando agenda para compartir:', error);
        setShareStatus(`No fue posible preparar la agenda: ${error.message}`, 'error');
      } finally {
        if (isCurrentAgendaSession(userId, sessionVersion)) {
          button.disabled = !supabaseClient;
        }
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
      if (mustChangePassword) {
        showPasswordChangeForm();
        return;
      }
      if (!currentUser) {
        closeModal();
        setShareStatus('Inicia sesión para compartir la agenda.', 'info');
        return;
      }
      if (!preparedAgendaText) return;
      const userId = currentUser.id;
      const sessionVersion = agendaSessionVersion;
      try {
        if (!navigator.clipboard?.writeText) {
          throw new Error('El navegador no permite copiar al portapapeles en esta página.');
        }
        await navigator.clipboard.writeText(preparedAgendaText);
        if (!isCurrentAgendaSession(userId, sessionVersion)) return;
        const status = document.getElementById('sharePreviewStatus');
        if (status) {
          status.textContent = 'Texto copiado. Ya puedes pegarlo en WhatsApp u otra aplicación.';
        }
      } catch (error) {
        if (!isCurrentAgendaSession(userId, sessionVersion)) return;
        console.error('Error copiando agenda:', error);
        const status = document.getElementById('sharePreviewStatus');
        if (status) status.textContent = `No se pudo copiar el texto: ${error.message}`;
      }
    }

    async function sharePreparedAgenda() {
      if (mustChangePassword) {
        showPasswordChangeForm();
        return;
      }
      if (!currentUser) {
        closeModal();
        setShareStatus('Inicia sesión para compartir la agenda.', 'info');
        return;
      }
      if (!preparedAgendaText || typeof navigator.share !== 'function') return;
      const userId = currentUser.id;
      const sessionVersion = agendaSessionVersion;
      try {
        await navigator.share({
          title: 'Agenda de reservas futuras',
          text: preparedAgendaText
        });
        if (!isCurrentAgendaSession(userId, sessionVersion)) return;
        const status = document.getElementById('sharePreviewStatus');
        if (status) status.textContent = 'Agenda compartida.';
      } catch (error) {
        if (!isCurrentAgendaSession(userId, sessionVersion)) return;
        if (error.name === 'AbortError') return;
        console.error('Error compartiendo agenda:', error);
        const status = document.getElementById('sharePreviewStatus');
        if (status) {
          status.textContent =
            `No se pudo abrir el menú para compartir: ${error.message}. Puedes abrir WhatsApp o copiar el texto.`;
        }
      }
    }
