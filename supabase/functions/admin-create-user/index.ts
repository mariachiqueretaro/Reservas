import {withSupabase} from 'npm:@supabase/server@1';

export default {
  fetch: withSupabase({auth: 'user'}, async (request, {supabaseAdmin, userClaims}) => {
    if (request.method !== 'POST') {
      return Response.json({error: 'Método no permitido.'}, {status: 405});
    }

    const userId = userClaims?.sub;
    if (typeof userId !== 'string') {
      return Response.json({error: 'Inicia sesión para crear usuarios.'}, {status: 401});
    }

    const {data: adminRecord, error: adminError} = await supabaseAdmin
      .from('event_admins')
      .select('user_id')
      .eq('user_id', userId)
      .maybeSingle();
    if (adminError) {
      console.error('No fue posible verificar el rol que solicita la creación de un usuario:', adminError);
      return Response.json({error: 'No fue posible verificar los permisos de administrador.'}, {status: 500});
    }
    if (!adminRecord) {
      return Response.json({error: 'Solo el administrador puede crear usuarios.'}, {status: 403});
    }

    let payload: unknown;
    try {
      payload = await request.json();
    } catch {
      return Response.json({error: 'La solicitud debe contener JSON válido.'}, {status: 400});
    }
    if (
      typeof payload !== 'object' ||
      payload === null ||
      !('email' in payload) ||
      typeof payload.email !== 'string' ||
      !('temporaryPassword' in payload) ||
      typeof payload.temporaryPassword !== 'string'
    ) {
      return Response.json({error: 'Ingresa un correo y una contraseña temporal válidos.'}, {status: 400});
    }

    const email = payload.email.trim().toLowerCase();
    const temporaryPassword = payload.temporaryPassword;
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return Response.json({error: 'Ingresa un correo electrónico válido.'}, {status: 400});
    }
    if (temporaryPassword.length < 12 || temporaryPassword.length > 128) {
      return Response.json({error: 'La contraseña temporal debe tener entre 12 y 128 caracteres.'}, {status: 400});
    }

    const {data, error: createError} = await supabaseAdmin.auth.admin.createUser({
      email,
      password: temporaryPassword,
      email_confirm: true,
      app_metadata: {must_change_password: true}
    });
    if (createError) {
      console.error('No fue posible crear la cuenta de usuario:', createError);
      return Response.json({error: `No fue posible crear la cuenta: ${createError.message}`}, {status: 400});
    }

    return Response.json({email: data.user?.email || email, created: true});
  })
};
