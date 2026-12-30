-- Agrupa los abonos pendientes por encargado, sin cambiar datos existentes.
-- Mantiene pending_deposits() para compatibilidad con versiones anteriores.
begin;
create or replace function public.pending_deposits_by_manager()
returns table (encargado text, total_pendiente numeric, total_aplazado numeric, cantidad_aplazados bigint)
language plpgsql stable security invoker set search_path = '' as $$
begin
  if auth.uid() is null or public.must_change_password() then
    raise exception 'Cuenta no disponible' using errcode = '42501';
  end if;
  return query
  with clock as (select now() at time zone 'America/Bogota' as local_now),
  pending as (
    select btrim(regexp_replace(coalesce(e.encargado,''), '[[:space:]]+', ' ', 'g')) as display_name,
      e.aplazado, d.abono_cliente
    from public.events e
    join public.event_private_details d on d.event_id = e.id
    cross join clock c
    where e.trashed_at is null
      and d.abono_cliente > 0
      and (e.created_by = auth.uid() or public.is_event_admin())
      and (e.aplazado or e.fecha > c.local_now::date
        or (e.fecha = c.local_now::date and case
          when e.hora ~ '^([01][0-9]|2[0-3]):[0-5][0-9](:[0-5][0-9])?$'
            then e.hora::time > date_trunc('minute', c.local_now)::time
          -- Una hora de un registro antiguo no normalizada se conserva pendiente durante su fecha.
          else true end))
  ), grouped as (
    select normalize(regexp_replace(normalize(lower(p.display_name), NFD),
      U&'[\0300\0301\0308]', '', 'g'), NFC) as manager_key,
      p.display_name, p.aplazado, p.abono_cliente
    from pending p
  )
  select nullif(min(g.display_name),''),
    sum(g.abono_cliente),
    coalesce(sum(g.abono_cliente) filter (where g.aplazado),0),
    count(*) filter (where g.aplazado)
  from grouped g
  group by g.manager_key
  order by min(g.display_name);
end;
$$;
revoke all on function public.pending_deposits_by_manager() from public, anon, authenticated;
grant execute on function public.pending_deposits_by_manager() to authenticated;
commit;
