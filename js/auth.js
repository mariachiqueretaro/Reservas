// Autenticación de la agenda (Supabase Auth).
// Script clásico: mantiene las funciones y el estado compartido con app.js.
// Cargar después de event-data.js y antes de app.js; la inicialización ocurre
// en DOMContentLoaded, cuando la interfaz y los callbacks de la agenda existen.

let supabaseClient = null;
let currentUser = null;
let isEventAdmin = false;
let mustChangePassword = false;

// La columna y la búsqueda de notas solo se ofrecen con una sesión activa.
function canShowNotesColumn() {
  return Boolean(currentUser?.id && !mustChangePassword);
}

function reservationColumnCount() {
  return canShowNotesColumn() ? 10 : 9;
}

function syncNotesColumn() {
  const visible = canShowNotesColumn();
  for (const id of ['reservationNotesCol', 'reservationNotesHeader']) {
    const element = document.getElementById(id);
    if (element) element.hidden = !visible;
  }
  document.getElementById('eventsTable')?.setAttribute?.('data-notes-visible', String(visible));
  document.getElementById('searchInput')?.setAttribute?.('aria-label',
    visible ? 'Buscar por fecha, lugar, encargado o notas' : 'Buscar por fecha, lugar o encargado');
}

async function initializeSupabase(loadSdk = () => import('https://esm.sh/@supabase/supabase-js@2')) {
  const {url, anonKey} = window.SUPABASE_CONFIG || {};
  if (!url || !anonKey || url.includes('YOUR_PROJECT') || anonKey.includes('YOUR_')) {
    updateAuthControls();
    showBackendStatus('Configura la URL del proyecto y la clave pública en supabase-config.js para conectar la agenda.', 'warning');
    document.getElementById('tableBody').innerHTML =
      '<tr><td colspan="9" class="no-results">Configura Supabase para cargar la agenda.</td></tr>';
    return;
  }

  try {
    const {createClient} = await loadSdk();
    const fragment = new URLSearchParams(window.location.hash.slice(1));
    if (fragment.get('type') === 'recovery' || fragment.has('error')) {
      // Keep recovery credentials separate from any existing agenda session.
      const client = createClient(url, anonKey, {
        auth: {persistSession: false, autoRefreshToken: false, storageKey: 'reservas-recovery'}
      });
      const result = await client.auth.getSession().catch(() => null);
      window.history.replaceState(null, '', window.location.pathname);
      mustChangePassword = true;
      showRecoveryPanel(result?.data?.session && !result.error ? client.auth : null);
      return;
    }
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
    supabaseClient.auth.onAuthStateChange(handleAuthStateChange);

    updateAuthControls();
    if (mustChangePassword) showPasswordChangeForm();
    await refreshAvailableMonths();
  } catch (error) {
    console.error('Error inicializando Supabase:', error);
    updateAuthControls();
    showBackendStatus(`No fue posible conectar con Supabase: ${error.message}`, 'error');
  }
}

function handleAuthStateChange(_event, session) {
  const previousUserId = currentUser?.id;
  const previousPasswordRequired = mustChangePassword;
  currentUser = session?.user || null;
  mustChangePassword = window.ReservasEventData.requiresPasswordChange(currentUser);
  if (previousUserId === currentUser?.id && previousPasswordRequired === mustChangePassword) {
    updateAuthControls();
    if (mustChangePassword) showPasswordChangeForm();
    else if (document.getElementById('passwordChangeForm')) closeModal(true);
    return;
  }
  isEventAdmin = false;
  updateAuthControls();

  resetAgendaAfterAuthUserChange();
  if (currentUser) {
    const user = currentUser;
    setTimeout(() => {
      refreshEventAdminStatus(user).catch(reportEventAdminStatusError);
    }, 0);
  }
  if (mustChangePassword) {
    setTimeout(showPasswordChangeForm, 0);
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
    refreshAgendaAfterAdminCheck(roleChanged);
  }
}

function reportEventAdminStatusError(error) {
  console.error('Error verificando el rol de administrador:', error);
  showBackendStatus(`No fue posible verificar el rol de administrador: ${error.message}`, 'error');
}

function updateAuthControls() {
  syncNotesColumn();
  const authStatus = document.getElementById('authStatus');
  const loginButton = document.getElementById('loginButton');
  const profileButton = document.getElementById('profileButton');
  const logoutButton = document.getElementById('logoutButton');
  const inviteUserButton = document.getElementById('inviteUserButton');
  const postponedButton = document.getElementById('postponedButton');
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
  const menu = document.getElementById('accountMenu');
  if (menu) {
    menu.hidden = !currentUser;
    if (!currentUser || mustChangePassword) menu.open = false;
  }
  loginButton.hidden = Boolean(currentUser);
  profileButton.hidden = !currentUser || mustChangePassword;
  profileButton.disabled = !currentUser || !supabaseClient || mustChangePassword;
  logoutButton.hidden = !currentUser;
  inviteUserButton.hidden = !isEventAdmin || mustChangePassword;
  inviteUserButton.disabled = !isEventAdmin || !supabaseClient || mustChangePassword;
  inviteUserButton.title = isEventAdmin
    ? 'Consultar y gestionar usuarios'
    : 'Solo el administrador puede gestionar usuarios';
  if (postponedButton) {
    postponedButton.hidden = !currentUser || mustChangePassword;
    postponedButton.disabled = !currentUser || !supabaseClient || mustChangePassword;
  }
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
          <button type="button" class="modal-btn-secondary" onclick="showRecoveryRequest(this.form.elements.email.value)">Olvidé mi contraseña</button>
          <div class="form-error" id="formError" role="alert"></div>
          <div class="form-actions">
            <button type="button" class="modal-btn-secondary" onclick="closeModal()">Cancelar</button>
            <button type="submit" class="modal-btn-primary">Iniciar sesión</button>
          </div>
        </form>
      `;
  body.querySelector('input')?.focus();
}

// Panel de administración: las operaciones privilegiadas se validan en la Edge Function.
function canManageUsers() {
  return Boolean(currentUser?.id && isEventAdmin && supabaseClient && !mustChangePassword);
}

function adminUsersViewGuard() {
  const id = currentUser?.id, session = agendaSessionVersion, revision = modalRevision;
  return () => canManageUsers() && isCurrentAgendaSession(id, session) && modalRevision === revision;
}

function renderAdminUserCard(user, index) {
  const role = user.isAdmin ? 'Administrador' : 'Usuario';
  const state = user.isDisabled ? 'Desactivado' : user.mustChangePassword ? 'Cambio de contraseña pendiente' : 'Activo';
  const lifecycle = user.canManageLifecycle && !user.isAdmin && !user.isSelf;
  return `<article class="profile-event-card admin-user-card">
    <div class="profile-event-place">${escapeHtml(user.email || 'Sin correo electrónico')}</div>
    <div class="profile-event-contact">${role}${user.isSelf ? ' · Tu cuenta' : ''} · ${state}</div>
    <div class="profile-event-date">Creada: ${escapeHtml(formatAuditTimestamp(user.createdAt))}</div>
    <div class="profile-event-date">Último acceso: ${user.lastSignInAt ? escapeHtml(formatAuditTimestamp(user.lastSignInAt)) : 'Sin acceso registrado'}</div>
    ${(user.canReset || lifecycle) && !user.isAdmin && !user.isSelf ? `<div class="form-actions">
      ${user.canReset && !user.isDisabled ? `<button type="button" class="modal-btn-secondary" data-admin-reset="${index}">Restablecer contraseña</button>` : ''}
      ${lifecycle ? `<button type="button" class="modal-btn-secondary" data-admin-lifecycle="${index}" data-lifecycle-action="${user.isDisabled ? 'enable' : 'disable'}">${user.isDisabled ? 'Reactivar' : 'Desactivar'}</button>` : ''}
      ${lifecycle && user.isDisabled ? `<button type="button" class="modal-btn-secondary admin-delete-button" data-admin-lifecycle="${index}" data-lifecycle-action="delete">Eliminar</button>` : ''}
    </div>` : ''}
  </article>`;
}

async function openAdminUsersPanel(page = 1, notice = '') {
  if (!canManageUsers()) {
    showBackendStatus('Solo el administrador puede gestionar usuarios.', 'warning');
    return;
  }
  const body = openModal('Usuarios');
  const isCurrent = adminUsersViewGuard();
  body.innerHTML = `<section class="profile-panel admin-users-panel" aria-label="Administración de usuarios">
    <div class="form-actions"><button type="button" class="modal-btn-primary" onclick="showCreateUserForm()">Crear usuario</button>
    <button type="button" class="modal-btn-secondary" id="refreshAdminUsers">Actualizar</button></div>
    <p class="form-help" role="status">${escapeHtml(notice)}</p>
    <div id="adminUsersResults" role="region" aria-label="Usuarios registrados" aria-live="polite">Consultando usuarios…</div>
  </section>`;
  body.querySelector('#refreshAdminUsers')?.addEventListener('click', () => openAdminUsersPanel(page));
  const host = body.querySelector('#adminUsersResults');
  try {
    const {data, error} = await supabaseClient.functions.invoke('admin-manage-users', {body: {action: 'list', page}});
    if (!isCurrent()) return;
    if (error) throw await getFunctionInvocationError(error);
    if (!isCurrent()) return;
    if (!Array.isArray(data?.users)) throw new Error('La respuesta de usuarios no es válida.');
    host.innerHTML = `<div class="profile-event-list">${data.users.length ? data.users.map(renderAdminUserCard).join('') : '<p class="profile-empty">No hay usuarios en esta página.</p>'}</div>
      <div class="form-actions"><button type="button" id="adminUsersPrev" class="modal-btn-secondary" ${page <= 1 ? 'disabled' : ''}>Anterior</button>
      <button type="button" id="adminUsersNext" class="modal-btn-secondary" ${data.hasNext ? '' : 'disabled'}>Siguiente</button></div>
      <p class="form-help">Página ${page}</p>`;
    host.querySelector('#adminUsersPrev')?.addEventListener('click', () => openAdminUsersPanel(page - 1));
    host.querySelector('#adminUsersNext')?.addEventListener('click', () => openAdminUsersPanel(page + 1));
    host.querySelectorAll('[data-admin-reset]').forEach(button => button.addEventListener('click', () => {
      if (isCurrent()) showResetUserForm(data.users[Number(button.dataset.adminReset)], page);
    }));
    host.querySelectorAll('[data-admin-lifecycle]').forEach(button => button.addEventListener('click', () => {
      if (isCurrent()) showLifecycleUserForm(data.users[Number(button.dataset.adminLifecycle)], button.dataset.lifecycleAction, page);
    }));
  } catch {
    if (isCurrent()) host.textContent = 'No fue posible consultar los usuarios. Verifica la conexión y que la función admin-manage-users esté desplegada en Supabase.';
  }
}

const USER_LIFECYCLE_LABELS = {
  disable: ['Desactivar usuario', 'Desactivar', 'Se bloqueará su acceso, incluso con sesiones anteriores. Podrás reactivarlo más adelante.'],
  enable: ['Reactivar usuario', 'Reactivar', 'La persona podrá volver a iniciar sesión.'],
  delete: ['Eliminar usuario', 'Eliminar definitivamente', 'La cuenta no podrá recuperarse. Sus reservas, notas e historial se conservarán.']
};

function showLifecycleUserForm(user, action, page = 1) {
  if (!canManageUsers() || !user?.canManageLifecycle || user.isAdmin || user.isSelf || user.id === currentUser.id ||
      !Object.hasOwn(USER_LIFECYCLE_LABELS, action) ||
      (action === 'disable' ? user.isDisabled : !user.isDisabled)) return;
  const [title, label, explanation] = USER_LIFECYCLE_LABELS[action];
  const body = openModal(title);
  body.innerHTML = `<form id="lifecycleUserForm" class="event-form" data-user-id="${escapeHtml(user.id)}" data-page="${page}" data-action-name="${action}">
    <p class="form-help admin-user-email"><strong>${escapeHtml(user.email)}</strong></p>
    <p class="form-help">${explanation}</p>
    ${action === 'delete' ? '<label class="form-field"><span>Escribe el correo del usuario para confirmar</span><input name="confirmation" type="email" required autocomplete="off" maxlength="254"></label>' : ''}
    <div class="form-error" id="lifecycleUserError" role="alert" aria-live="polite"></div>
    <div class="form-actions"><button type="button" class="modal-btn-secondary" id="cancelUserLifecycle">Cancelar</button>
      <button type="submit" class="${action === 'delete' ? 'modal-btn-secondary admin-delete-button' : 'modal-btn-primary'}">${label}</button></div>
  </form>`;
  body.querySelector('#cancelUserLifecycle')?.addEventListener('click', () => openAdminUsersPanel(page));
  body.querySelector('input')?.focus();
}

async function changeUserLifecycle(form) {
  if (!canManageUsers()) return;
  const action = form.dataset.actionName;
  if (!Object.hasOwn(USER_LIFECYCLE_LABELS, action) || form.dataset.userId === currentUser.id) return;
  const isCurrent = adminUsersViewGuard();
  const errorBox = form.querySelector('#lifecycleUserError');
  const submit = form.querySelector('[type="submit"]');
  if (submit.disabled || !form.reportValidity()) return;
  errorBox.textContent = '';
  submit.disabled = true;
  try {
    const {data, error} = await supabaseClient.functions.invoke('admin-manage-users', {
      body: {action, userId: form.dataset.userId, ...(action === 'delete' ? {confirmation: form.elements.confirmation.value} : {})}
    });
    if (!isCurrent()) return;
    if (error) throw await getFunctionInvocationError(error);
    if (!isCurrent()) return;
    if (data?.changed !== true || data.action !== action) throw new Error('No se confirmó la operación.');
    const notice = action === 'delete' ? 'Usuario eliminado. Se conservaron sus reservas e historial.' :
      action === 'disable' ? 'Usuario desactivado.' : 'Usuario reactivado.';
    await openAdminUsersPanel(action === 'delete' ? 1 : Number(form.dataset.page) || 1, notice);
  } catch (error) {
    if (isCurrent()) errorBox.textContent = 'No fue posible completar la operación. ' + (error.message || 'Inténtalo de nuevo.');
  } finally {
    submit.disabled = false;
  }
}

function showResetUserForm(user, page = 1) {
  if (!canManageUsers() || !user?.canReset || user.isAdmin || user.isSelf || user.id === currentUser.id) return;
  const body = openModal('Restablecer contraseña');
  body.innerHTML = `<form id="resetUserForm" class="event-form" data-user-id="${escapeHtml(user.id)}" data-page="${page}">
    <p class="form-help admin-user-email"><strong>${escapeHtml(user.email)}</strong></p>
    <p class="form-help">La contraseña anterior dejará de funcionar. Asigna una contraseña temporal que el usuario deberá cambiar al iniciar sesión. Compártela por un canal seguro.</p>
    <label class="form-field"><span>Nueva contraseña temporal (mínimo 12 caracteres)</span>
      <input name="temporaryPassword" type="password" minlength="12" maxlength="128" autocomplete="new-password" required></label>
    <label class="form-field"><span>Confirmar contraseña temporal</span>
      <input name="confirmTemporaryPassword" type="password" minlength="12" maxlength="128" autocomplete="new-password" required></label>
    <div class="form-error" id="resetUserError" role="alert" aria-live="polite"></div>
    <div class="form-actions"><button type="button" class="modal-btn-secondary" id="cancelUserReset">Cancelar</button>
      <button type="submit" class="modal-btn-primary">Restablecer contraseña</button></div>
  </form>`;
  body.querySelector('#cancelUserReset')?.addEventListener('click', () => openAdminUsersPanel(page));
  body.querySelector('input')?.focus();
}

async function resetUserPassword(form) {
  if (!canManageUsers()) return;
  const isCurrent = adminUsersViewGuard();
  const errorBox = form.querySelector('#resetUserError');
  const submit = form.querySelector('[type="submit"]');
  if (submit.disabled) return;
  errorBox.textContent = '';
  if (!form.reportValidity()) return;
  const temporaryPassword = form.elements.temporaryPassword.value;
  if (temporaryPassword.length < 12 || temporaryPassword.length > 128) {
    errorBox.textContent = 'La contraseña debe tener entre 12 y 128 caracteres.';
    return;
  }
  if (temporaryPassword !== form.elements.confirmTemporaryPassword.value) {
    errorBox.textContent = 'Las contraseñas temporales no coinciden.';
    return;
  }
  submit.disabled = true;
  try {
    const {data, error} = await supabaseClient.functions.invoke('admin-manage-users', {
      body: {action: 'reset', userId: form.dataset.userId, temporaryPassword}
    });
    if (!isCurrent()) return;
    if (error) throw await getFunctionInvocationError(error);
    if (!isCurrent()) return;
    if (data?.reset !== true) throw new Error('No se confirmó el restablecimiento.');
    form.reset();
    // Do not show or store the temporary password in the page after the request.
    await openAdminUsersPanel(Number(form.dataset.page) || 1, 'Contraseña restablecida. Comparte la contraseña temporal por un canal seguro.');
  } catch (error) {
    if (isCurrent()) errorBox.textContent = 'No fue posible restablecer la contraseña. ' + (error.message || 'Inténtalo de nuevo.');
  } finally {
    submit.disabled = false;
  }
}

function showCreateUserForm() {
  if (!canManageUsers()) {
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
            <button type="button" class="modal-btn-secondary" onclick="openAdminUsersPanel()">Volver a usuarios</button>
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
  if (!canManageUsers()) {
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
      await reloadAgendaAfterPasswordChange();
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

function showRecoveryRequest(address = '') {
  const body = openModal('Recuperar contraseña');
  body.innerHTML = `
    <form class="event-form" novalidate>
      <p class="form-help">Escribe el correo de tu cuenta para recibir un enlace de recuperación.</p>
      <label class="form-field">
        <span>Correo electrónico</span>
        <input name="email" type="email" autocomplete="email" required>
      </label>
      <div class="form-help" role="status" aria-live="polite"></div>
      <div class="form-actions">
        <button type="button" class="modal-btn-secondary" onclick="showLoginForm()">Volver al inicio de sesión</button>
        <button type="submit" class="modal-btn-primary">Enviar enlace</button>
      </div>
    </form>`;
  const form = body.querySelector('form');
  const email = form.elements.email;
  email.value = address;
  form.onsubmit = event => {
    event.preventDefault();
    requestRecovery(form);
  };
  requestAnimationFrame(() => email.focus());
}

async function requestRecovery(form) {
  const email = form.elements.email;
  const button = form.querySelector('[type="submit"]');
  if (button.disabled) return;
  const message = form.querySelector('[role="status"]');
  message.className = 'form-error';
  if (!email.checkValidity()) {
    message.textContent = 'Ingresa un correo electrónico válido.';
    email.focus();
    return;
  }
  button.disabled = true;
  email.readOnly = true;
  message.className = 'form-help';
  message.textContent = 'Solicitando enlace…';
  try {
    const {error} = await supabaseClient.auth.resetPasswordForEmail(email.value.trim(), {
      redirectTo: new URL('./', window.location.href).href
    });
    if (error) throw error;
    message.textContent = 'Si la cuenta existe, recibirás un enlace. Revisa también el correo no deseado.';
    button.hidden = true;
  } catch (error) {
    message.className = 'form-error';
    message.textContent = error.status === 429
      ? 'Se alcanzó el límite de solicitudes. Espera unos minutos antes de volver a intentarlo.'
      : error.code === 'email_address_not_authorized'
        ? 'El servicio de correo restringe los destinatarios. Contacta al administrador.'
        : 'No se pudo solicitar el enlace. Inténtalo de nuevo o contacta al administrador.';
    button.disabled = false;
    email.readOnly = false;
  }
}

function showRecoveryPanel(auth) {
  const body = openModal('Recuperar contraseña');
  const finish = message => {
    body.innerHTML = '<p class="form-help"></p><button type="button" class="modal-btn-primary">Volver a la agenda</button>';
    body.querySelector('p').textContent = message;
    body.querySelector('button').onclick = () => window.location.reload();
  };
  if (!auth) return finish('El enlace venció o no es válido. En Iniciar sesión, selecciona «Olvidé mi contraseña» para solicitar otro.');
  body.innerHTML = `
    <form class="event-form">
      <p class="form-help">Elige una contraseña de al menos 12 caracteres.</p>
      <label class="form-field">Nueva contraseña
        <input type="password" name="first" autocomplete="new-password" minlength="12" maxlength="128" required>
      </label>
      <label class="form-field">Confirmar contraseña
        <input type="password" name="second" autocomplete="new-password" minlength="12" maxlength="128" required>
      </label>
      <div class="form-error" role="alert"></div>
      <div class="form-actions">
        <button type="button" class="modal-btn-secondary" onclick="location.reload()">Cancelar</button>
        <button type="submit" class="modal-btn-primary">Guardar contraseña</button>
      </div>
    </form>`;
  const form = body.querySelector('form');
  form.elements.first.focus();
  form.onsubmit = async event => {
    event.preventDefault();
    event.stopPropagation();
    const password = form.elements.first.value;
    const message = form.querySelector('[role="alert"]');
    if (password !== form.elements.second.value) {
      message.textContent = 'Las contraseñas no coinciden.';
      return;
    }
    const submit = form.querySelector('[type="submit"]');
    submit.disabled = true;
    try {
      const {error} = await auth.updateUser({password});
      if (error) throw error;
      finish('Contraseña actualizada. Ya puedes iniciar sesión con tu nueva contraseña.');
      await auth.signOut({scope: 'local'}).catch(() => {});
    } catch (error) {
      message.textContent = error.code === 'same_password'
        ? 'Elige una contraseña diferente de la anterior.'
        : 'No se pudo guardar. Prueba otra contraseña o solicita un enlace nuevo.';
      submit.disabled = false;
    }
  };
}
