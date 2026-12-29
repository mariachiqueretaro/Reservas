import {withSupabase} from 'npm:@supabase/server@1';

// Auth Admin operations stay on the server. Never return passwords, tokens or metadata.
const PAGE_SIZE = 25;
const isDisabled = (user: {banned_until?: string | null}) =>
  Boolean(user.banned_until && Date.parse(user.banned_until) > Date.now());
const isDeleted = (user: {deleted_at?: string | null}) => Boolean(user.deleted_at);
const isLifecycleAction = (action: unknown) => action === 'disable' || action === 'enable' || action === 'delete';
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const reply = (body: Record<string, unknown>, status = 200) => Response.json(body, {
  status, headers: {'Cache-Control': 'no-store'}
});

export default {
  fetch: withSupabase({auth: 'user'}, async (request, {supabaseAdmin, userClaims}) => {
    if (request.method !== 'POST') return reply({error: 'Método no permitido.'}, 405);
    const actorId = userClaims?.id;
    if (typeof actorId !== 'string') return reply({error: 'Inicia sesión.'}, 401);

    try {
      // Verify the live role and current account state, not user-supplied fields or cached role claims.
      const {data: role, error: roleError} = await supabaseAdmin.from('event_admins')
        .select('user_id').eq('user_id', actorId).maybeSingle();
      if (roleError) return reply({error: 'No fue posible verificar los permisos.'}, 500);
      if (!role) return reply({error: 'Solo el administrador puede gestionar usuarios.'}, 403);
      const {data: actor, error: actorError} = await supabaseAdmin.auth.admin.getUserById(actorId);
      if (actorError || !actor?.user) return reply({error: 'No fue posible verificar la cuenta.'}, 401);
      if (isDeleted(actor.user) || isDisabled(actor.user) || actor.user.app_metadata?.must_change_password === true) {
        return reply({error: 'Cambia tu contraseña antes de continuar.'}, 403);
      }

      let payload;
      try { payload = await request.json(); } catch { return reply({error: 'Solicitud inválida.'}, 400); }
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return reply({error: 'Solicitud inválida.'}, 400);

      if (payload.action === 'list') {
        const page = payload.page ?? 1;
        if (!Number.isSafeInteger(page) || page < 1 || page > 10000) return reply({error: 'Página inválida.'}, 400);
        const {data, error} = await supabaseAdmin.auth.admin.listUsers({page, perPage: PAGE_SIZE});
        if (error || !data?.users) return reply({error: 'No fue posible consultar los usuarios.'}, 500);
        const visibleUsers = data.users.filter(user => !isDeleted(user));
        const {data: lifecycleReady, error: lifecycleError} = await supabaseAdmin.rpc('admin_user_lifecycle_ready');
        const lifecycleEnabled = !lifecycleError && lifecycleReady === true;
        const ids = visibleUsers.map(user => user.id);
        const admins = new Set<string>();
        if (ids.length) {
          const {data: roles, error: rolesError} = await supabaseAdmin.from('event_admins')
            .select('user_id').in('user_id', ids);
          if (rolesError) return reply({error: 'No fue posible consultar los roles.'}, 500);
          for (const row of roles || []) admins.add(row.user_id);
        }
        return reply({
          users: visibleUsers.map(user => ({
            id: user.id,
            email: user.email || '',
            isAdmin: admins.has(user.id),
            isSelf: user.id === actorId,
            mustChangePassword: user.app_metadata?.must_change_password === true,
            createdAt: user.created_at || null,
            lastSignInAt: user.last_sign_in_at || null,
            isDisabled: isDisabled(user),
            canReset: Boolean(user.email && user.id !== actorId && !admins.has(user.id) && !isDisabled(user)),
            canManageLifecycle: Boolean(lifecycleEnabled && user.email && user.id !== actorId && !admins.has(user.id))
          })),
          page,
          hasNext: data.nextPage === null ? false : typeof data.nextPage === 'number' ? data.nextPage > page : data.users.length === PAGE_SIZE
        });
      }

      if (payload.action === 'reset') {
        const {userId, temporaryPassword} = payload;
        if (typeof userId !== 'string' || !UUID_PATTERN.test(userId) ||
            typeof temporaryPassword !== 'string' || temporaryPassword.length < 12 || temporaryPassword.length > 128) {
          return reply({error: 'Selecciona un usuario y una contraseña de 12 a 128 caracteres.'}, 400);
        }
        if (userId === actorId) return reply({error: 'Tu propia cuenta usa el flujo de recuperación.'}, 403);
        const {data: targetRole, error: targetRoleError} = await supabaseAdmin.from('event_admins')
          .select('user_id').eq('user_id', userId).maybeSingle();
        if (targetRoleError) return reply({error: 'No fue posible verificar el usuario.'}, 500);
        if (targetRole) return reply({error: 'Las cuentas administradoras no se pueden restablecer desde este panel.'}, 403);
        const {data: target, error: targetError} = await supabaseAdmin.auth.admin.getUserById(userId);
        if (targetError || !target?.user?.email || isDeleted(target.user)) return reply({error: 'No se encontró una cuenta con correo electrónico.'}, 404);

        if (isDisabled(target.user)) return reply({error: 'Reactiva la cuenta antes de restablecer su contraseña.'}, 409);
        const {data: ready, error: readyError} = await supabaseAdmin.rpc('admin_password_reset_ready');
        if (readyError || ready !== true) return reply({error: 'Instala primero la migración de seguridad 07-admin-usuarios.sql.'}, 503);

        const {error: resetError} = await supabaseAdmin.auth.admin.updateUserById(userId, {
          password: temporaryPassword,
          app_metadata: {...(target.user.app_metadata || {}), must_change_password: true,
            reservas_password_reset_at: Math.floor(Date.now() / 1000)}
        });
        if (resetError) return reply({error: 'No fue posible restablecer la contraseña. Verifica los requisitos de seguridad e inténtalo de nuevo.'}, 400);
        return reply({reset: true});
      }
      if (isLifecycleAction(payload.action)) {
        const {userId, action, confirmation} = payload;
        if (typeof userId !== 'string' || !UUID_PATTERN.test(userId)) {
          return reply({error: 'Selecciona un usuario válido.'}, 400);
        }
        if (userId === actorId) return reply({error: 'No puedes desactivar ni eliminar tu propia cuenta.'}, 403);
        const {data: targetRole, error: targetRoleError} = await supabaseAdmin.from('event_admins')
          .select('user_id').eq('user_id', userId).maybeSingle();
        if (targetRoleError) return reply({error: 'No fue posible verificar el usuario.'}, 500);
        if (targetRole) return reply({error: 'Las cuentas administradoras están protegidas.'}, 403);
        const {data: target, error: targetError} = await supabaseAdmin.auth.admin.getUserById(userId);
        if (targetError || !target?.user?.email || isDeleted(target.user)) {
          return reply({error: 'No se encontró una cuenta activa o desactivada.'}, 404);
        }
        const disabled = isDisabled(target.user);
        if ((action === 'enable' && !disabled) || (action === 'disable' && disabled)) {
          return reply({error: 'El estado de la cuenta cambió. Actualiza el panel.'}, 409);
        }
        if (action === 'delete' && !disabled) {
          return reply({error: 'Desactiva la cuenta antes de eliminarla.'}, 409);
        }
        if (action === 'delete' && (typeof confirmation !== 'string' ||
            confirmation.trim().toLowerCase() !== target.user.email.toLowerCase())) {
          return reply({error: 'Confirma la eliminación escribiendo el correo de la cuenta.'}, 400);
        }
        const {data: ready, error: readyError} = await supabaseAdmin.rpc('admin_user_lifecycle_ready');
        if (readyError || ready !== true) {
          return reply({error: 'Instala primero la migración 08-ciclo-usuarios.sql.'}, 503);
        }

        // Registrar el intento antes de modificar Auth. Si la operación se interrumpe,
        // el intento pendiente sigue disponible para revisión administrativa.
        const auditId = crypto.randomUUID();
        const {error: auditError} = await supabaseAdmin.from('admin_user_audit').insert({
          id: auditId, action, target_id: userId, target_email: target.user.email,
          actor_id: actorId, actor_email: actor.user.email || actorId
        });
        if (auditError) return reply({error: 'No fue posible registrar la operación o hay otra pendiente. No se modificó el usuario.'}, 500);

        // Comprobar de nuevo después de adquirir el registro exclusivo pendiente.
        // Así una solicitud que leyó el estado antes de otra operación no puede usarlo.
        const {data: latest, error: latestError} = await supabaseAdmin.auth.admin.getUserById(userId);
        const {data: latestRole, error: latestRoleError} = await supabaseAdmin.from('event_admins')
          .select('user_id').eq('user_id', userId).maybeSingle();
        if (latestError || latestRoleError || latestRole || !latest?.user?.email || isDeleted(latest.user) ||
            latest.user.email !== target.user.email || isDisabled(latest.user) !== disabled) {
          await supabaseAdmin.from('admin_user_audit').update({
            status:'failed', completed_at:new Date().toISOString()
          }).eq('id',auditId);
          return reply({error:'El estado o los permisos de la cuenta cambiaron. Actualiza el panel.'},409);
        }

        // Eliminación irreversible de Auth sin eliminar la fila que respaldan las FK.
        // El correo original queda solo en la auditoría y no se devuelve al usuario.
        let operationError;
        if (action === 'delete') {
          const result = await supabaseAdmin.auth.admin.deleteUser(userId, true);
          operationError = result.error;
        } else {
          const result = await supabaseAdmin.auth.admin.updateUserById(userId, {
            ban_duration: action === 'disable' ? '876000h' : 'none',
            ...(action === 'disable' ? {app_metadata: {...(latest.user.app_metadata || {}),
              reservas_password_reset_at: Math.floor(Date.now() / 1000)}} : {})
          });
          operationError = result.error;
        }
        const {error: finishError} = await supabaseAdmin.from('admin_user_audit').update({
          status: operationError ? 'failed' : 'success', completed_at: new Date().toISOString()
        }).eq('id', auditId);
        if (finishError) return reply({error: 'No se pudo confirmar la auditoría. Actualiza el panel antes de repetir la operación.'}, 500);
        if (operationError) return reply({error: 'No fue posible cambiar el estado del usuario.'}, 400);
        return reply({changed: true, action});
      }
      return reply({error: 'Acción no permitida.'}, 400);
    } catch {
      // Do not log the request or raw auth errors: they may include passwords or personal data.
      return reply({error: 'No fue posible completar la operación.'}, 500);
    }
  })
};
