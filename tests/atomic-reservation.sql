-- PostgreSQL desechable de CI: reproduce Auth y aplica el esquema real.
\set ON_ERROR_STOP on
create role anon nologin;
create role authenticated nologin;
create role service_role nologin;
create schema auth;
create table auth.users (id uuid primary key, email text not null, deleted_at timestamptz, banned_until timestamptz, raw_app_meta_data jsonb default '{}');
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
-- Simular el estado anterior con notas públicas, incluidos registros importados.
alter table public.events add column notas text not null default '';
alter table public.event_private_details drop column notas;
grant select(notas) on public.events to anon;
grant insert(notas), update(notas) on public.events to authenticated;
insert into public.events (id,fecha,dia,hora,lugar,encargado,num_musicos,notas,created_by)
  values
    ('10000000-0000-0000-0000-000000000001','2098-01-01','miércoles','12:00','Histórica','Prueba',0,E'Original\nAviso migrado',null),
    ('10000000-0000-0000-0000-000000000002','2098-01-02','jueves','13:00','Con detalles','Prueba',0,'Nota anterior','00000000-0000-0000-0000-000000000001'),
    ('10000000-0000-0000-0000-000000000003','2098-01-03','viernes','14:00','Sin nota','Prueba',0,'',null);
insert into public.event_private_details (event_id,owner_id,valor_evento,pago_sonido)
  values ('10000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000001',400000,20000);
\ir ../supabase/maintenance/03-guardado-atomico.sql
\ir ../supabase/maintenance/04-notas-privadas.sql
\ir ../supabase/maintenance/04-notas-privadas.sql
\ir ../supabase/maintenance/07-admin-usuarios.sql
\ir ../supabase/maintenance/07-admin-usuarios.sql
\ir ../supabase/maintenance/08-ciclo-usuarios.sql
\ir ../supabase/maintenance/08-ciclo-usuarios.sql
\ir ../supabase/maintenance/09-eventos-aplazados.sql
\ir ../supabase/maintenance/09-eventos-aplazados.sql
\ir ../supabase/maintenance/10-abonos-por-encargado.sql
\ir ../supabase/maintenance/10-abonos-por-encargado.sql

do $$
begin
  if (select count(*) from public.events) <> 3
    or exists (select 1 from information_schema.columns where table_schema='public' and table_name='events' and column_name='notas')
    or (select count(*) from public.event_private_details where notas <> '') <> 2
    or not exists (select 1 from public.event_private_details where event_id='10000000-0000-0000-0000-000000000001' and notas=E'Original\nAviso migrado' and owner_id is null)
    or not exists (select 1 from public.event_private_details where event_id='10000000-0000-0000-0000-000000000002' and notas='Nota anterior' and valor_evento=400000 and pago_sonido=20000)
    or has_table_privilege('anon','public.event_private_details','select')
    or has_function_privilege('anon','public.write_reservation(uuid,bigint,jsonb,jsonb,boolean)','execute')
    or not has_function_privilege('authenticated','public.write_reservation(uuid,bigint,jsonb,jsonb,boolean)','execute')
    or has_function_privilege('authenticated','public.admin_password_reset_ready()','execute')
    or not has_function_privilege('service_role','public.admin_password_reset_ready()','execute') then
    raise exception 'No se conservaron históricos, notas, detalles o permisos';
  end if;
end;
$$;

set role anon;
do $$
begin
  if (select count(id) from public.events) <> 3 then
    raise exception 'Se bloqueó la agenda pública';
  end if;
  begin
    perform notas from public.event_private_details;
    raise exception 'Un visitante leyó notas';
  exception when insufficient_privilege then null;
  end;
end;
$$;
reset role;

set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
set request.jwt.claims = '{}';

do $$
declare
  e jsonb := '{"fecha":"2099-01-10","hora":"19:00","lugar":"Prueba básica","encargado":"Prueba","pago_musico":70000,"num_musicos":6,"trans_pago":0}';
  d jsonb := '{"pago_sonido":0,"notas":"Original"}';
  saved uuid;
  field text;
begin
  if not exists (select 1 from public.event_private_details where notas='Nota anterior')
    or exists (select 1 from public.event_private_details where notas=E'Original\nAviso migrado') then
    raise exception 'El propietario no puede ver su nota histórica o ve una nota ajena';
  end if;
  begin
    perform public.write_reservation(null,null,e || '{"notas":"cliente antiguo"}',d);
    raise exception 'Se aceptó un cliente antiguo';
  exception when invalid_parameter_value then null;
  end;
  saved := public.write_reservation(null,null, e, d);
  if not exists (select 1 from public.events where id=saved and created_by=auth.uid()
      and num_musicos=6 and pago_musico=70000 and pago=70000 and trans_pago=0)
    or not exists (select 1 from public.event_private_details where event_id=saved and owner_id=auth.uid()
      and pago_sonido=0 and notas='Original' and cliente_contacto is null and valor_evento is null and gasto_extra is null) then
    raise exception 'No se guardaron correctamente los datos básicos';
  end if;

  -- Fallo real en la segunda escritura: el CHECK de contacto obliga a revertir
  -- el INSERT o UPDATE anterior en public.events.
  begin
    perform public.write_reservation(null,null, e || '{"fecha":"2099-01-11","lugar":"Debe revertirse"}',
      d || jsonb_build_object('cliente_contacto',repeat('x',181)));
    raise exception 'Se esperaba fallo de datos privados al crear';
  exception when check_violation then null;
  end;
  if exists (select 1 from public.events where lugar='Debe revertirse') then
    raise exception 'Fallo de reversión de nueva reserva';
  end if;

  begin
    perform public.write_reservation(saved,(select revision from public.events where id=saved), e || '{"lugar":"No debe cambiar","num_musicos":8}',
      d || jsonb_build_object('cliente_contacto',repeat('x',181)));
    raise exception 'Se esperaba fallo de datos privados al editar';
  exception when check_violation then null;
  end;
  if not exists (select 1 from public.events where id=saved and lugar='Prueba básica' and num_musicos=6)
    or not exists (select 1 from public.event_private_details where event_id=saved and pago_sonido=0) then
    raise exception 'Fallo de reversión de una edición';
  end if;

  begin
    perform public.write_reservation(saved,0,e,d);
    raise exception 'Se aceptó una revisión obsoleta';
  exception when sqlstate 'PT409' then null;
  end;

  -- Edición posterior: completar y borrar datos opcionales de forma explícita.
  perform public.write_reservation(saved,(select revision from public.events where id=saved), e, d || '{"valor_evento":650000,"cliente_contacto":"Ficticio"}');
  perform public.write_reservation(saved,(select revision from public.events where id=saved), e, '{"pago_sonido":12000,"cliente_contacto":null}');
  if not exists (select 1 from public.event_private_details where event_id=saved
      and valor_evento=650000 and cliente_contacto is null and pago_sonido=12000 and notas='Original') then
    raise exception 'No se conservaron los datos opcionales omitidos';
  end if;

  foreach field in array array['fecha','hora','lugar','encargado','pago_musico','num_musicos','trans_pago'] loop
    begin
      perform public.write_reservation(null,null, e-field, d);
      raise exception 'Se aceptó un campo obligatorio ausente: %', field;
    exception when invalid_parameter_value then null;
    end;
  end loop;
  begin
    perform public.write_reservation(null,null, e, '{}');
    raise exception 'Se aceptó sonido ausente';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.write_reservation(null,null, e || '{"num_musicos":0}', d);
    raise exception 'Se aceptaron cero músicos';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.write_reservation(null,null, e || '{"num_musicos":1.5}', d);
    raise exception 'Se aceptaron músicos fraccionarios';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.write_reservation(null,null, e || '{"trans_pago":-1}', d);
    raise exception 'Se aceptó transporte negativo';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.write_reservation(null,null, e || '{"hora":"19:15"}', d);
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
    perform public.write_reservation(saved,(select revision from public.events where id=saved),e,'{"pago_sonido":0,"notas":"No autorizado"}');
    raise exception 'Un miembro modificó una reserva ajena';
  exception when insufficient_privilege or sqlstate 'PT409' then null;
  end;
  begin
    update public.event_private_details set notas='No autorizado' where event_id=saved;
    raise exception 'Un miembro pudo ejecutar una escritura directa';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.event_private_details(event_id,owner_id,notas)
    values ('10000000-0000-0000-0000-000000000003',auth.uid(),'No autorizado');
    raise exception 'Un miembro agregó notas a una reserva ajena';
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
  perform public.write_reservation(saved,(select revision from public.events where id=saved),e,'{"pago_sonido":0}');
  if not exists (select 1 from public.events where id=saved and lugar='Editada por admin'
      and created_by='00000000-0000-0000-0000-000000000001')
    or not exists (select 1 from public.event_private_details where event_id=saved
      and owner_id='00000000-0000-0000-0000-000000000001' and valor_evento=650000 and notas='Original') then
    raise exception 'La administración cambió propiedad o perdió datos';
  end if;
  if not exists (select 1 from public.event_private_details where notas=E'Original\nAviso migrado') then
    raise exception 'El administrador no puede leer notas sin creador';
  end if;
  perform public.write_reservation(saved,(select revision from public.events where id=saved),e,'{"pago_sonido":0,"notas":"Editada por admin"}');
  if not exists (select 1 from public.event_private_details where event_id=saved and notas='Editada por admin') then
    raise exception 'El administrador no puede editar notas';
  end if;
end;
$$;

set request.jwt.claims = '{"app_metadata":{"must_change_password":true}}';
do $$
begin
  if exists (select 1 from public.event_private_details) then raise exception 'Una contraseña temporal permite leer notas'; end if;
  begin
    perform public.write_reservation(null,null,'{}','{}');
    raise exception 'Una cuenta con contraseña temporal pudo escribir';
  exception when insufficient_privilege then null;
  end;
end;
$$;
reset role;

-- Un token emitido antes del reset no recupera acceso al cambiar la contraseña.
update auth.users set raw_app_meta_data = '{"must_change_password":true,"reservas_password_reset_at":200}'
  where id = '00000000-0000-0000-0000-000000000001';
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
set request.jwt.claims = '{"iat":201}';
do $$ begin
  if not public.must_change_password() or exists (select 1 from public.event_private_details) then
    raise exception 'El estado de Auth no bloqueó el acceso durante el reset';
  end if;
end $$;
reset role;
update auth.users set raw_app_meta_data = '{"must_change_password":false,"reservas_password_reset_at":200}'
  where id = '00000000-0000-0000-0000-000000000001';
set role authenticated;
set request.jwt.claims = '{"iat":100}';
do $$ begin
  if not public.must_change_password() or exists (select 1 from public.event_private_details) then
    raise exception 'Un JWT anterior al reset recuperó acceso';
  end if;
end $$;
set request.jwt.claims = '{"iat":201}';
do $$ begin
  if public.must_change_password() or not exists (select 1 from public.event_private_details where owner_id=auth.uid()) then
    raise exception 'La nueva sesión no recuperó el acceso autorizado';
  end if;
end $$;
reset role;

do $$
begin
  if (select count(*) from public.events) <> 4
    or (select count(*) from public.event_private_details) <> 3 then
    raise exception 'Hay escrituras parciales u otras reservas inesperadas';
  end if;
end;
$$;

-- Reproducir la suspensión y la eliminación irreversible de Auth sin quitar el UUID.
begin;
update auth.users set banned_until=now()+interval '100 years'
where id='00000000-0000-0000-0000-000000000001';
set local role authenticated;
set local request.jwt.claim.sub='00000000-0000-0000-0000-000000000001';
set local request.jwt.claims='{"iat":201}';
do $$ begin
  if not public.must_change_password() or exists(select 1 from public.event_private_details) then
    raise exception 'Una cuenta suspendida conserva acceso';
  end if;
  begin
    perform public.write_reservation(null,null,'{}','{}');
    raise exception 'Una cuenta suspendida pudo escribir';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
insert into public.admin_user_audit(id,action,target_id,target_email,actor_id,actor_email,status)
values ('10000000-0000-0000-0000-000000000090','delete','00000000-0000-0000-0000-000000000001','creator-fixture',
'00000000-0000-0000-0000-000000000003','admin-fixture','success');
update auth.users set deleted_at=now(),email='deleted-fixture',banned_until=null
where id='00000000-0000-0000-0000-000000000001';
set local role authenticated;
do $$ begin
  if not public.must_change_password() or exists(select 1 from public.event_private_details)
    or has_table_privilege('authenticated','public.admin_user_audit','SELECT')
    or has_table_privilege('anon','public.admin_user_audit','SELECT') then
    raise exception 'Una cuenta eliminada conserva acceso o la auditoría se expone';
  end if;
end $$;
set local request.jwt.claim.sub='00000000-0000-0000-0000-000000000003';
do $$ declare eid uuid; begin
  select id into eid from public.events where lugar='Editada por admin';
  if eid is null or not exists(select 1 from public.get_event_creation_metadata(array[eid]) where creator_email='creator-fixture')
    or not exists(select 1 from public.event_private_details where event_id=eid and notas='Editada por admin')
    or not exists(select 1 from public.reservation_history where event_id=eid)
    or not exists(select 1 from public.events where id=eid and created_by='00000000-0000-0000-0000-000000000001') then
    raise exception 'Se perdió la atribución, la nota, la reserva o su historial';
  end if;
end $$;
reset role;
rollback;

-- Aplazamientos: sin horario, depósito positivo, privacidad, restauración y reprogramación.
begin;
set local role authenticated;
set local request.jwt.claim.sub='00000000-0000-0000-0000-000000000001';
set local request.jwt.claims='{"iat":201}';
do $$
declare
  e jsonb := '{"aplazado":true,"fecha":null,"dia":null,"hora":null,"lugar":"Aplazado fixture","encargado":"Prueba","pago_musico":70000,"num_musicos":6,"trans_pago":0}';
  d jsonb := '{"pago_sonido":0,"abono_cliente":120000}';
  eid uuid; baseline numeric; total numeric; postponed numeric;
begin
  select total_pendiente into baseline from public.pending_deposits();
  begin
    perform public.write_reservation(null,null,e,'{"pago_sonido":0,"abono_cliente":0}');
    raise exception 'Se aceptó aplazamiento sin abono';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.write_reservation(null,null,e || '{"fecha":"2099-02-10"}',d);
    raise exception 'Se aceptó estado contradictorio';
  exception when invalid_parameter_value then null; end;
  eid := public.write_reservation(null,null,e,d);
  if not exists(select 1 from public.events where id=eid and aplazado and fecha is null and hora is null and dia is null) then
    raise exception 'No se guardó la reserva sin fecha';
  end if;
  select total_pendiente,total_aplazado into total,postponed from public.pending_deposits();
  if total <> baseline+120000 or postponed <> 120000 then raise exception 'Totales incorrectos'; end if;
  perform public.write_reservation(eid,1,null,null,true);
  if (select total_aplazado from public.pending_deposits()) <> 0 then raise exception 'Papelera incluida en abonos'; end if;
  perform public.restore_reservation(eid,2);
  if (select total_aplazado from public.pending_deposits()) <> 120000 then raise exception 'Restauración incorrecta'; end if;
  perform public.write_reservation(eid,3,(e-'aplazado'-'dia') || '{"fecha":"2099-02-10","hora":"19:00"}','{"pago_sonido":0}');
  select total_pendiente,total_aplazado into total,postponed from public.pending_deposits();
  if total <> baseline+120000 or postponed <> 0 or not exists (
    select 1 from public.events where id=eid and not aplazado and fecha='2099-02-10'
  ) or not exists (select 1 from public.reservation_history where event_id=eid and changes->'aplazado'='[true,false]'::jsonb) then
    raise exception 'Reprogramación no conservó el abono o historial';
  end if;
  perform public.write_reservation(eid,4,e,'{"pago_sonido":0}');
  if (select total_aplazado from public.pending_deposits()) <> 120000 then raise exception 'Aplazamiento de evento existente incorrecto'; end if;
  perform public.write_reservation(null,null,(e-'aplazado'-'dia') || '{"fecha":"2000-01-01","hora":"19:00","lugar":"Realizado fixture"}','{"pago_sonido":0,"abono_cliente":900000}');
  if (select total_pendiente from public.pending_deposits()) <> baseline+120000 then raise exception 'Se incluyó un evento pasado'; end if;
end $$;
set local request.jwt.claim.sub='00000000-0000-0000-0000-000000000002';
do $$
begin
  if exists(select 1 from public.events where lugar='Aplazado fixture') or (select total_aplazado from public.pending_deposits()) <> 0 then
    raise exception 'Se expusieron abonos o aplazados ajenos';
  end if;
  perform public.write_reservation(null,null,'{"aplazado":true,"fecha":null,"hora":null,"dia":null,"lugar":"Otro aplazado","encargado":"Prueba","pago_musico":70000,"num_musicos":6,"trans_pago":0}','{"pago_sonido":0,"abono_cliente":85000}');
  if (select total_aplazado from public.pending_deposits()) <> 85000 then raise exception 'Total propio incorrecto'; end if;
end $$;
set local request.jwt.claim.sub='00000000-0000-0000-0000-000000000003';
do $$ begin
  if (select total_aplazado from public.pending_deposits()) <> 205000 or (select cantidad_aplazados from public.pending_deposits()) <> 2 then
    raise exception 'Total administrativo incorrecto';
  end if;
end $$;
reset role;
set local role anon;
do $$ begin
  if exists(select id from public.events where lugar in ('Aplazado fixture','Otro aplazado')) or has_function_privilege('anon','public.pending_deposits()','EXECUTE') then
    raise exception 'Se expusieron aplazados o totales a visitantes';
  end if;
end $$;
reset role;
rollback;

-- Abonos siempre desglosados por encargado, respetando permisos del propietario.
begin;
set local role authenticated;
set local request.jwt.claim.sub='00000000-0000-0000-0000-000000000001';
set local request.jwt.claims='{"iat":201}';
do $$
declare
  e jsonb := '{"aplazado":true,"fecha":null,"dia":null,"hora":null,"lugar":"Fixture de abonos","encargado":"Tatán","pago_musico":70000,"num_musicos":6,"trans_pago":0}';
  planned jsonb := (e-'aplazado'-'dia') || '{"fecha":"2099-06-10","hora":"19:00"}';
  eid uuid;
begin
  perform public.write_reservation(null,null,e,'{"pago_sonido":0,"abono_cliente":120000}');
  eid := public.write_reservation(null,null,planned || '{"encargado":" tatan  "}','{"pago_sonido":0,"abono_cliente":35000}');
  perform public.write_reservation(null,null,planned || '{"encargado":"Cacho","hora":"20:00"}','{"pago_sonido":0,"abono_cliente":45000}');
  perform public.write_reservation(null,null,planned || '{"encargado":"Cacho","fecha":"2000-01-02"}','{"pago_sonido":0,"abono_cliente":900000}');
  perform public.write_reservation(null,null,planned || '{"encargado":"Sin abono","hora":"21:00"}','{"pago_sonido":0,"abono_cliente":0}');
  if (select count(*) from public.pending_deposits_by_manager()) <> 2
    or not exists (select 1 from public.pending_deposits_by_manager() where total_pendiente=155000 and total_aplazado=120000 and cantidad_aplazados=1)
    or not exists (select 1 from public.pending_deposits_by_manager() where encargado='Cacho' and total_pendiente=45000 and total_aplazado=0) then
    raise exception 'Abonos propios incorrectos o agrupación por encargado incorrecta';
  end if;
  perform public.write_reservation(eid,1,null,null,true);
  if not exists (select 1 from public.pending_deposits_by_manager() where total_pendiente=120000 and total_aplazado=120000) then raise exception 'Papelera incluida'; end if;
  perform public.restore_reservation(eid,2);
  if not exists (select 1 from public.pending_deposits_by_manager() where total_pendiente=155000 and total_aplazado=120000) then raise exception 'No se restauró el abono'; end if;
end $$;
set local request.jwt.claim.sub='00000000-0000-0000-0000-000000000002';
do $$
declare
  e jsonb := '{"aplazado":true,"fecha":null,"dia":null,"hora":null,"lugar":"Fixture de otro usuario","encargado":"TATAN","pago_musico":70000,"num_musicos":6,"trans_pago":0}';
begin
  if exists(select 1 from public.pending_deposits_by_manager()) then raise exception 'Abonos ajenos visibles'; end if;
  perform public.write_reservation(null,null,e,'{"pago_sonido":0,"abono_cliente":85000}');
  perform public.write_reservation(null,null,e || '{"encargado":"Peña"}','{"pago_sonido":0,"abono_cliente":60000}');
  perform public.write_reservation(null,null,e || '{"encargado":"Pena"}','{"pago_sonido":0,"abono_cliente":50000}');
  if (select count(*) from public.pending_deposits_by_manager()) <> 3
    or not exists(select 1 from public.pending_deposits_by_manager() where encargado='TATAN' and total_pendiente=85000 and total_aplazado=85000)
    or not exists(select 1 from public.pending_deposits_by_manager() where encargado='Peña' and total_pendiente=60000)
    or not exists(select 1 from public.pending_deposits_by_manager() where encargado='Pena' and total_pendiente=50000) then
    raise exception 'Se mezclaron abonos ajenos o encargados distintos';
  end if;
end $$;
set local request.jwt.claim.sub='00000000-0000-0000-0000-000000000003';
do $$ begin
  if (select count(*) from public.pending_deposits_by_manager()) <> 4
    or not exists(select 1 from public.pending_deposits_by_manager() where total_pendiente=240000 and total_aplazado=205000 and cantidad_aplazados=2)
    or not exists(select 1 from public.pending_deposits_by_manager() where encargado='Cacho' and total_pendiente=45000)
    or (select sum(total_pendiente) from public.pending_deposits_by_manager()) <> (select total_pendiente from public.pending_deposits()) then
    raise exception 'Desglose global administrativo incorrecto';
  end if;
end $$;
set local request.jwt.claim.sub='00000000-0000-0000-0000-000000000001';
set local request.jwt.claims='{"iat":100}';
do $$ begin
  begin
    perform public.pending_deposits_by_manager();
    raise exception 'JWT invalidado consultó abonos';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
set local role anon;
do $$ begin
  if has_function_privilege('anon','public.pending_deposits_by_manager()','EXECUTE') then raise exception 'Consulta anónima permitida'; end if;
end $$;
reset role;
rollback;
