-- PostgreSQL desechable de CI: reproduce Auth y aplica el esquema real.
\set ON_ERROR_STOP on
create role anon nologin;
create role authenticated nologin;
create schema auth;
create table auth.users (id uuid primary key, email text not null, deleted_at timestamptz);
create function auth.uid() returns uuid language sql stable
as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create function auth.jwt() returns jsonb language sql stable
as $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
grant usage on schema auth to anon, authenticated;
insert into auth.users (id,email) values
  ('00000000-0000-0000-0000-000000000001','creator-fixture'),
  ('00000000-0000-0000-0000-000000000002','other-fixture'),
  ('00000000-0000-0000-0000-000000000003','admin-fixture');

set reservas.initial_admin_email = 'admin-fixture';
\ir ../supabase/schema.sql
reset reservas.initial_admin_email;
insert into public.events (fecha,dia,hora,lugar,encargado,num_musicos,notas)
  values ('2098-01-01','miércoles','12:00','Histórica','Prueba',0,'Original');
-- La instalación en una base existente debe ser idempotente y no tocar filas.
\ir ../supabase/maintenance/03-guardado-atomico.sql
\ir ../supabase/maintenance/03-guardado-atomico.sql

do $$
begin
  if (select count(*) from public.events where lugar='Histórica' and num_musicos=0 and notas='Original') <> 1
     or has_function_privilege('anon','public.save_reservation_atomic(uuid,jsonb,jsonb)','execute')
     or not has_function_privilege('authenticated','public.save_reservation_atomic(uuid,jsonb,jsonb)','execute') then
    raise exception 'La migración alteró históricos o permisos';
  end if;
end;
$$;

set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
set request.jwt.claims = '{}';

do $$
declare
  e jsonb := '{"fecha":"2099-01-10","hora":"19:00","lugar":"Prueba básica","encargado":"Prueba","pago_musico":70000,"num_musicos":6,"trans_pago":0,"notas":"Original"}';
  d jsonb := '{"pago_sonido":0}';
  saved uuid;
  field text;
begin
  saved := public.save_reservation_atomic(null, e, d);
  if not exists (select 1 from public.events where id=saved and created_by=auth.uid()
      and num_musicos=6 and pago_musico=70000 and pago=70000 and trans_pago=0)
    or not exists (select 1 from public.event_private_details where event_id=saved and owner_id=auth.uid()
      and pago_sonido=0 and cliente_contacto is null and valor_evento is null and gasto_extra is null) then
    raise exception 'No se guardaron correctamente los datos básicos';
  end if;

  -- Fallo real en la segunda escritura: el CHECK de contacto obliga a revertir
  -- el INSERT o UPDATE anterior en public.events.
  begin
    perform public.save_reservation_atomic(null, e || '{"fecha":"2099-01-11","lugar":"Debe revertirse"}',
      d || jsonb_build_object('cliente_contacto',repeat('x',181)));
    raise exception 'Se esperaba fallo de datos privados al crear';
  exception when check_violation then null;
  end;
  if exists (select 1 from public.events where lugar='Debe revertirse') then
    raise exception 'Fallo de reversión de nueva reserva';
  end if;

  begin
    perform public.save_reservation_atomic(saved, e || '{"lugar":"No debe cambiar","num_musicos":8}',
      d || jsonb_build_object('cliente_contacto',repeat('x',181)));
    raise exception 'Se esperaba fallo de datos privados al editar';
  exception when check_violation then null;
  end;
  if not exists (select 1 from public.events where id=saved and lugar='Prueba básica' and num_musicos=6)
    or not exists (select 1 from public.event_private_details where event_id=saved and pago_sonido=0) then
    raise exception 'Fallo de reversión de una edición';
  end if;

  -- Edición posterior: completar y borrar datos opcionales de forma explícita.
  perform public.save_reservation_atomic(saved, e, d || '{"valor_evento":650000,"cliente_contacto":"Ficticio"}');
  perform public.save_reservation_atomic(saved, e, '{"pago_sonido":12000,"cliente_contacto":null}');
  if not exists (select 1 from public.event_private_details where event_id=saved
      and valor_evento=650000 and cliente_contacto is null and pago_sonido=12000) then
    raise exception 'No se conservaron los datos opcionales omitidos';
  end if;

  foreach field in array array['fecha','hora','lugar','encargado','pago_musico','num_musicos','trans_pago'] loop
    begin
      perform public.save_reservation_atomic(null, e-field, d);
      raise exception 'Se aceptó un campo obligatorio ausente: %', field;
    exception when invalid_parameter_value then null;
    end;
  end loop;
  begin
    perform public.save_reservation_atomic(null, e, '{}');
    raise exception 'Se aceptó sonido ausente';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.save_reservation_atomic(null, e || '{"num_musicos":0}', d);
    raise exception 'Se aceptaron cero músicos';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.save_reservation_atomic(null, e || '{"num_musicos":1.5}', d);
    raise exception 'Se aceptaron músicos fraccionarios';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.save_reservation_atomic(null, e || '{"trans_pago":-1}', d);
    raise exception 'Se aceptó transporte negativo';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.save_reservation_atomic(null, e || '{"hora":"19:15"}', d);
    raise exception 'Se aceptó un conflicto de horario' using errcode='XX000';
  exception when raise_exception then null;
  end;
end;
$$;

-- Otro miembro puede ver la reserva pública, pero no editarla ni leer su sonido.
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
do $$
declare
  saved uuid := (select id from public.events where lugar='Prueba básica');
  e jsonb := '{"fecha":"2099-01-10","hora":"19:00","lugar":"No autorizado","encargado":"Prueba","pago_musico":70000,"num_musicos":6,"trans_pago":0}';
begin
  if saved is null or exists (select 1 from public.event_private_details where event_id=saved) then
    raise exception 'Se vulneró la lectura pública o privada';
  end if;
  begin
    perform public.save_reservation_atomic(saved,e,'{"pago_sonido":0}');
    raise exception 'Un miembro modificó una reserva ajena';
  exception when insufficient_privilege then null;
  end;
end;
$$;

-- Administración edita sin asumir la propiedad de la reserva ajena.
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';
do $$
declare
  saved uuid := (select id from public.events where lugar='Prueba básica');
  e jsonb := '{"fecha":"2099-01-10","hora":"19:00","lugar":"Editada por admin","encargado":"Prueba","pago_musico":70000,"num_musicos":7,"trans_pago":0}';
begin
  perform public.save_reservation_atomic(saved,e,'{"pago_sonido":0}');
  if not exists (select 1 from public.events where id=saved and lugar='Editada por admin'
      and created_by='00000000-0000-0000-0000-000000000001' and notas='Original')
    or not exists (select 1 from public.event_private_details where event_id=saved
      and owner_id='00000000-0000-0000-0000-000000000001' and valor_evento=650000) then
    raise exception 'La administración cambió propiedad o perdió datos';
  end if;
end;
$$;

set request.jwt.claims = '{"app_metadata":{"must_change_password":true}}';
do $$
begin
  begin
    perform public.save_reservation_atomic(null,'{}','{}');
    raise exception 'Una cuenta con contraseña temporal pudo escribir';
  exception when insufficient_privilege then null;
  end;
end;
$$;
reset role;

do $$
begin
  if (select count(*) from public.events) <> 2
    or (select count(*) from public.event_private_details) <> 1 then
    raise exception 'Hay escrituras parciales u otras reservas inesperadas';
  end if;
end;
$$;
