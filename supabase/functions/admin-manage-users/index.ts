import {withSupabase} from 'npm:@supabase/server@1';

// Auth Admin operations stay on the server. Never return passwords, tokens or metadata.
const PAGE_SIZE = 25;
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
      if (actor.user.app_metadata?.must_change_password === true) {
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
        const ids = data.users.map(user => user.id);
        const admins = new Set<string>();
        if (ids.length) {
          const {data: roles, error: rolesError} = await supabaseAdmin.from('event_admins')
            .select('user_id').in('user_id', ids);
          if (rolesError) return reply({error: 'No fue posible consultar los roles.'}, 500);
          for (const row of roles || []) admins.add(row.user_id);
        }
        return reply({
          users: data.users.map(user => ({
            id: user.id,
            email: user.email || '',
            isAdmin: admins.has(user.id),
            isSelf: user.id === actorId,
            mustChangePassword: user.app_metadata?.must_change_password === true,
            createdAt: user.created_at || null,
            lastSignInAt: user.last_sign_in_at || null,
            canReset: Boolean(user.email && user.id !== actorId && !admins.has(user.id))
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
        if (targetError || !target?.user?.email) return reply({error: 'No se encontró una cuenta con correo electrónico.'}, 404);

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
      return reply({error: 'Acción no permitida.'}, 400);
    } catch {
      // Do not log the request or raw auth errors: they may include passwords or personal data.
      return reply({error: 'No fue posible completar la operación.'}, 500);
    }
  })
};
