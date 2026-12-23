import {withSupabase} from 'npm:@supabase/server@1';

export default {
  fetch: withSupabase({auth: 'user'}, async (request, {supabaseAdmin, userClaims}) => {
    if (request.method !== 'POST') {
      return Response.json({error: 'Método no permitido.'}, {status: 405});
    }

    const userId = userClaims?.sub;
    if (typeof userId !== 'string') {
      return Response.json({error: 'Inicia sesión para invitar usuarios.'}, {status: 401});
    }

    const {data: adminRecord, error: adminError} = await supabaseAdmin
      .from('event_admins')
      .select('user_id')
      .eq('user_id', userId)
      .maybeSingle();
    if (adminError) {
      console.error('No fue posible verificar el rol que solicita una invitación:', adminError);
      return Response.json({error: 'No fue posible verificar los permisos de administrador.'}, {status: 500});
    }
    if (!adminRecord) {
      return Response.json({error: 'Solo el administrador puede invitar usuarios.'}, {status: 403});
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
      typeof payload.email !== 'string'
    ) {
      return Response.json({error: 'Ingresa un correo electrónico válido.'}, {status: 400});
    }

    const email = payload.email.trim().toLowerCase();
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return Response.json({error: 'Ingresa un correo electrónico válido.'}, {status: 400});
    }

    const {data, error: inviteError} = await supabaseAdmin.auth.admin.inviteUserByEmail(email);
    if (inviteError) {
      console.error('No fue posible enviar una invitación:', inviteError);
      return Response.json({error: `No fue posible enviar la invitación: ${inviteError.message}`}, {status: 400});
    }

    return Response.json({email: data.user?.email || email, invited: true});
  })
};
