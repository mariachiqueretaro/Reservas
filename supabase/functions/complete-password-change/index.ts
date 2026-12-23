import {createClient} from 'npm:@supabase/supabase-js@2';
import {withSupabase} from 'npm:@supabase/server@1';

function isStringRecord(value: unknown): value is Record<string, string> {
  return typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    Object.values(value).every(item => typeof item === 'string');
}

export default {
  fetch: withSupabase({auth: 'user'}, async (request, {supabaseAdmin, userClaims}) => {
    if (request.method !== 'POST') {
      return Response.json({error: 'Método no permitido.'}, {status: 405});
    }

    const userId = userClaims?.sub;
    if (typeof userId !== 'string') {
      return Response.json({error: 'Inicia sesión para cambiar la contraseña.'}, {status: 401});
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
      !('currentPassword' in payload) ||
      typeof payload.currentPassword !== 'string' ||
      !('newPassword' in payload) ||
      typeof payload.newPassword !== 'string'
    ) {
      return Response.json({error: 'Ingresa las contraseñas actual y nueva.'}, {status: 400});
    }

    const {currentPassword, newPassword} = payload;
    if (currentPassword.length < 12 || currentPassword.length > 128) {
      return Response.json({error: 'La contraseña temporal no es válida.'}, {status: 400});
    }
    if (newPassword.length < 12 || newPassword.length > 128) {
      return Response.json({error: 'La nueva contraseña debe tener entre 12 y 128 caracteres.'}, {status: 400});
    }
    if (newPassword === currentPassword) {
      return Response.json({error: 'La nueva contraseña debe ser diferente de la temporal.'}, {status: 400});
    }

    const {data: userResult, error: userError} = await supabaseAdmin.auth.admin.getUserById(userId);
    if (userError) {
      console.error('No fue posible validar la cuenta que solicita el cambio de contraseña:', userError);
      return Response.json({error: 'No fue posible validar la cuenta.'}, {status: 500});
    }
    const user = userResult.user;
    if (!user || user.app_metadata?.must_change_password !== true) {
      return Response.json({error: 'Esta cuenta no requiere un cambio obligatorio de contraseña.'}, {status: 409});
    }
    if (!user.email) {
      return Response.json({error: 'La cuenta no tiene un correo electrónico asociado.'}, {status: 400});
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL');
    let publishableKey = Deno.env.get('SUPABASE_ANON_KEY') || '';
    const publishableKeysJson = Deno.env.get('SUPABASE_PUBLISHABLE_KEYS');
    if (publishableKeysJson) {
      try {
        const publishableKeys: unknown = JSON.parse(publishableKeysJson);
        if (isStringRecord(publishableKeys) && publishableKeys.default) {
          publishableKey = publishableKeys.default;
        }
      } catch {
        return Response.json({error: 'No se pudo cargar la configuración de autenticación.'}, {status: 500});
      }
    }
    if (!supabaseUrl || !publishableKey) {
      return Response.json({error: 'Falta la configuración de autenticación de Supabase.'}, {status: 500});
    }

    const authClient = createClient(supabaseUrl, publishableKey, {
      auth: {autoRefreshToken: false, persistSession: false, detectSessionInUrl: false}
    });
    const {data: verifiedAuth, error: verifyError} = await authClient.auth.signInWithPassword({
      email: user.email,
      password: currentPassword
    });
    if (verifyError || verifiedAuth.user?.id !== userId) {
      return Response.json({error: 'La contraseña temporal no es correcta.'}, {status: 400});
    }

    const {error: updateError} = await supabaseAdmin.auth.admin.updateUserById(userId, {
      password: newPassword,
      app_metadata: {...(user.app_metadata || {}), must_change_password: false}
    });
    if (updateError) {
      console.error('No fue posible guardar la nueva contraseña:', updateError);
      return Response.json({error: `No fue posible guardar la nueva contraseña: ${updateError.message}`}, {status: 400});
    }

    return Response.json({passwordChanged: true});
  })
};
