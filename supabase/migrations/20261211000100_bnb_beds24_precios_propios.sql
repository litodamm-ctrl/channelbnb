-- Propertia · Etapa 1 para dejar Hospitable: precios propios y base para Beds24
--
-- Nada de esto cambia lo que ven los huéspedes. Mientras bnb.parametros 'canal' diga
-- {"proveedor": "hospitable"}, Hospitable sigue siendo quien publica precios, mensajes y reseñas,
-- y Propertia solo calcula y compara ("modo sombra").
--
-- 1. Parámetro 'canal': quién manda (hospitable | beds24) y si Propertia publica precios en Beds24.
-- 2. bnb.tarifas_historial: foto diaria de los precios, para aprender cómo los mueve Hospitable con la anticipación.
-- 3. bnb.precios gana reglas nuevas: multiplicador por día de la semana, curva de anticipación,
--    ajuste por ocupación y redondeo.
-- 4. bnb.precio_sugerido(casa, fecha): el cálculo vive en la base (antes estaba solo en Calendario.tsx).
-- 5. bnb.comparar_precios(casa, desde, días): precio actual frente al sugerido, noche por noche.
-- 6. bnb.calibrar_precios(casa, guardar): copia la curva actual de Hospitable a reglas de Propertia.
-- 7. bnb.publicaciones_precios: registro de cada envío de precios a Beds24.
-- 8. Tareas programadas: foto diaria de tarifas y sincronización de Beds24 (no hace nada hasta conectarlo).

-- ---------------------------------------------------------------
-- 1. Proveedor de canal
-- ---------------------------------------------------------------
insert into bnb.parametros (clave, valor) values
  ('canal', '{"proveedor": "hospitable", "publicar_precios": false, "dias_publicar": 365}')
on conflict (clave) do nothing;

create or replace function bnb.proveedor_canal() returns text
language sql stable security definer set search_path = ''
as $$
  select coalesce((select p.valor ->> 'proveedor' from bnb.parametros p where p.clave = 'canal'), 'hospitable')
$$;
revoke execute on function bnb.proveedor_canal() from public, anon;
grant execute on function bnb.proveedor_canal() to authenticated, service_role;

-- ---------------------------------------------------------------
-- 2. Historial de tarifas (solo guarda una fila cuando el precio, la estadía mínima o la disponibilidad cambian)
-- ---------------------------------------------------------------
create table bnb.tarifas_historial (
  propiedad_id uuid not null references bnb.propiedades(id) on delete cascade,
  fecha date not null,
  capturado date not null default ((now() at time zone 'America/Bogota')::date),
  fuente text not null default 'hospitable',
  precio numeric(14,2),
  min_noches integer,
  disponible boolean not null,
  primary key (propiedad_id, fecha, capturado)
);
create index tarifas_historial_capturado on bnb.tarifas_historial (capturado);

alter table bnb.tarifas_historial enable row level security;
create policy tarifas_historial_lectura on bnb.tarifas_historial for select to authenticated using ((select bnb.es_miembro()));
revoke all on bnb.tarifas_historial from public, anon, authenticated;
grant select on bnb.tarifas_historial to authenticated;
grant all on bnb.tarifas_historial to service_role;

create or replace function bnb.guardar_historial_tarifas() returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  hoy date := (now() at time zone 'America/Bogota')::date;
  n integer;
begin
  insert into bnb.tarifas_historial (propiedad_id, fecha, capturado, fuente, precio, min_noches, disponible)
  select t.propiedad_id, t.fecha, hoy, bnb.proveedor_canal(), t.precio, t.min_noches, t.disponible
  from bnb.tarifas t
  left join lateral (
    select h.precio, h.min_noches, h.disponible
    from bnb.tarifas_historial h
    where h.propiedad_id = t.propiedad_id and h.fecha = t.fecha
    order by h.capturado desc
    limit 1
  ) u on true
  where t.fecha >= hoy
    and (u.disponible is null
      or u.precio is distinct from t.precio
      or u.min_noches is distinct from t.min_noches
      or u.disponible is distinct from t.disponible)
  on conflict (propiedad_id, fecha, capturado) do update
    set precio = excluded.precio, min_noches = excluded.min_noches, disponible = excluded.disponible;
  get diagnostics n = row_count;
  return n;
end
$$;
revoke execute on function bnb.guardar_historial_tarifas() from public, anon, authenticated;
grant execute on function bnb.guardar_historial_tarifas() to service_role;

-- ---------------------------------------------------------------
-- 3. Reglas nuevas de precio
-- ---------------------------------------------------------------
-- dias_semana:  {"0": pct, ..., "6": pct}  0 = domingo. Si está vacío se usa fin_semana_pct (viernes y sábado).
-- anticipacion: [{"hasta_dias": 7, "pct": -20}, {"hasta_dias": 14, "pct": -12}, ...]
--               Se usa el primer tramo cuyo hasta_dias cubre los días que faltan. Si está vacío se usa ultima_hora.
-- ocupacion:    {"objetivo": 70, "ventana": 14, "max_pct": 10, "dentro_de_dias": 60}
--               Compara la ocupación de la casa alrededor de la fecha con el objetivo: sube hasta max_pct si va
--               por encima y baja hasta max_pct si va por debajo (la bajada crece a medida que se acerca la fecha).
alter table bnb.precios
  add column dias_semana jsonb not null default '{}',
  add column anticipacion jsonb not null default '[]',
  add column ocupacion jsonb not null default '{}',
  add column redondeo integer not null default 5 check (redondeo between 1 and 1000),
  add column calibrado_en timestamptz,
  add column calibracion jsonb;

-- ---------------------------------------------------------------
-- 4. Precio sugerido de una noche (con el detalle de cada factor)
-- ---------------------------------------------------------------
create or replace function bnb.precio_sugerido(p_propiedad uuid, p_fecha date, p_hoy date default null)
returns jsonb
language plpgsql stable set search_path = ''
as $$
declare
  c bnb.precios;
  hoy date := coalesce(p_hoy, (now() at time zone 'America/Bogota')::date);
  faltan integer := p_fecha - coalesce(p_hoy, (now() at time zone 'America/Bogota')::date);
  dow text := extract(dow from p_fecha)::int::text;
  f_dia numeric := 1;
  f_temp numeric := 1;
  f_ant numeric := 1;
  f_ocu numeric := 1;
  pct numeric;
  temporadas text[] := '{}';
  t jsonb;
  ocupacion numeric;
  ventana integer;
  objetivo numeric;
  max_pct numeric;
  dentro integer;
  dif numeric;
  precio numeric;
begin
  select * into c from bnb.precios where propiedad_id = p_propiedad;
  if not found or c.base is null then
    return null;
  end if;

  -- Día de la semana
  if c.dias_semana <> '{}'::jsonb then
    f_dia := 1 + coalesce((c.dias_semana ->> dow)::numeric, 0) / 100;
  elsif dow in ('5', '6') then
    f_dia := 1 + coalesce(c.fin_semana_pct, 0) / 100;
  end if;

  -- Temporadas (se multiplican si se cruzan, igual que en la app)
  for t in select * from jsonb_array_elements(coalesce(c.temporadas, '[]'::jsonb)) loop
    if p_fecha between (t ->> 'desde')::date and (t ->> 'hasta')::date then
      f_temp := f_temp * (1 + coalesce((t ->> 'pct')::numeric, 0) / 100);
      temporadas := temporadas || coalesce(t ->> 'nombre', 'temporada');
    end if;
  end loop;

  -- Anticipación
  if jsonb_array_length(c.anticipacion) > 0 then
    select (e ->> 'pct')::numeric into pct
    from jsonb_array_elements(c.anticipacion) e
    where (e ->> 'hasta_dias')::int >= faltan
    order by (e ->> 'hasta_dias')::int
    limit 1;
    if pct is not null then
      f_ant := 1 + pct / 100;
    end if;
  elsif coalesce((c.ultima_hora ->> 'dias')::int, 0) > 0 and faltan <= (c.ultima_hora ->> 'dias')::int then
    f_ant := 1 - coalesce((c.ultima_hora ->> 'pct')::numeric, 0) / 100;
  end if;

  -- Ocupación alrededor de la fecha
  if c.ocupacion ? 'objetivo' then
    objetivo := least(95, greatest(5, (c.ocupacion ->> 'objetivo')::numeric));
    ventana := greatest(2, coalesce((c.ocupacion ->> 'ventana')::int, 14));
    max_pct := least(50, greatest(0, coalesce((c.ocupacion ->> 'max_pct')::numeric, 10)));
    dentro := greatest(1, coalesce((c.ocupacion ->> 'dentro_de_dias')::int, 60));
    if faltan between 0 and dentro then
      select avg(case when exists (
               select 1 from bnb.reservas r
               where r.propiedad_id = p_propiedad and r.estado = 'confirmada'
                 and r.check_in <= g.d::date and r.check_out > g.d::date
             ) then 100 else 0 end)
        into ocupacion
      from generate_series(p_fecha - ventana / 2, p_fecha + (ventana - ventana / 2) - 1, interval '1 day') g(d);
      dif := ocupacion - objetivo;
      if dif >= 0 then
        f_ocu := 1 + max_pct / 100 * least(1, dif / (100 - objetivo));
      else
        f_ocu := 1 + max_pct / 100 * greatest(-1, dif / objetivo) * (1 - faltan::numeric / dentro);
      end if;
    end if;
  end if;

  precio := c.base * f_dia * f_temp * f_ant * f_ocu;
  if c.minimo is not null and precio < c.minimo then precio := c.minimo; end if;
  if c.maximo is not null and precio > c.maximo then precio := c.maximo; end if;
  precio := round(precio / c.redondeo) * c.redondeo;
  if c.minimo is not null and precio < c.minimo then precio := c.minimo; end if;

  return jsonb_build_object(
    'fecha', p_fecha,
    'precio', precio,
    'moneda', c.moneda,
    'base', c.base,
    'dias_faltan', faltan,
    'dia_semana', round(f_dia, 3),
    'temporada', round(f_temp, 3),
    'temporadas', to_jsonb(temporadas),
    'anticipacion', round(f_ant, 3),
    'ocupacion_pct', round(ocupacion, 0),
    'ajuste_ocupacion', round(f_ocu, 3)
  );
end
$$;
revoke execute on function bnb.precio_sugerido(uuid, date, date) from public, anon;
grant execute on function bnb.precio_sugerido(uuid, date, date) to authenticated, service_role;

-- ---------------------------------------------------------------
-- 5. Precio actual (Hospitable o Beds24) frente al sugerido
-- ---------------------------------------------------------------
create or replace function bnb.comparar_precios(p_propiedad uuid, p_desde date default null, p_dias integer default 60)
returns table (
  fecha date,
  actual numeric,
  sugerido numeric,
  diferencia_pct numeric,
  disponible boolean,
  min_noches integer,
  detalle jsonb
)
language sql stable set search_path = ''
as $$
  with dias as (
    select coalesce(p_desde, (now() at time zone 'America/Bogota')::date) + i as fecha
    from generate_series(0, least(greatest(coalesce(p_dias, 60), 1), 400) - 1) i
  ),
  s as (
    select d.fecha, bnb.precio_sugerido(p_propiedad, d.fecha) as j from dias d
  )
  select s.fecha,
         t.precio,
         (s.j ->> 'precio')::numeric,
         case when t.precio > 0 and s.j is not null then round(((s.j ->> 'precio')::numeric / t.precio - 1) * 100, 1) end,
         coalesce(t.disponible, true),
         t.min_noches,
         s.j
  from s
  left join bnb.tarifas t on t.propiedad_id = p_propiedad and t.fecha = s.fecha
  order by s.fecha
$$;
revoke execute on function bnb.comparar_precios(uuid, date, integer) from public, anon;
grant execute on function bnb.comparar_precios(uuid, date, integer) to authenticated, service_role;

-- ---------------------------------------------------------------
-- 6. Calibrar las reglas con la curva que hoy publica Hospitable
-- ---------------------------------------------------------------
-- Usa las tarifas de los próximos 365 días, solo noches libres (en las ocupadas Hospitable deja un precio de relleno). Saca:
--   base         mediana de domingo a jueves con más de 30 días de anticipación, fuera de fiestas
--   dias_semana  cuánto sube o baja cada día frente a domingo-jueves
--   temporadas   meses que se apartan 4 % o más, y fiestas de fin de año (20 dic - 10 ene)
--   anticipacion cuánto baja el precio a 7, 14 y 30 días, ya quitando día de la semana y mes
--   minimo, maximo, ocupacion por defecto (objetivo 70 %, ±10 %), redondeo 5
-- Con p_guardar = false solo devuelve la propuesta. Con true la guarda en bnb.precios (las políticas
-- solo dejan guardar a un admin) y devuelve además el error mediano frente a Hospitable.
create or replace function bnb.calibrar_precios(p_propiedad uuid, p_guardar boolean default false)
returns jsonb
language plpgsql set search_path = ''
as $$
declare
  hoy date := (now() at time zone 'America/Bogota')::date;
  v_base numeric;
  v_moneda text;
  v_min numeric;
  v_max numeric;
  v_muestras integer;
  v_dias jsonb;
  v_temporadas jsonb;
  v_anticipacion jsonb;
  v_ocupacion jsonb := '{"objetivo": 70, "ventana": 14, "max_pct": 10, "dentro_de_dias": 60}';
  v_config jsonb;
  v_error numeric;
begin
  create temporary table if not exists _cal (
    fecha date, precio numeric, faltan integer, dow integer, mes integer, fiestas boolean
  ) on commit drop;
  truncate _cal;
  insert into _cal
  select t.fecha, t.precio, t.fecha - hoy, extract(dow from t.fecha)::int, extract(month from t.fecha)::int,
         (extract(month from t.fecha) = 12 and extract(day from t.fecha) >= 20)
           or (extract(month from t.fecha) = 1 and extract(day from t.fecha) <= 10)
  from bnb.tarifas t
  where t.propiedad_id = p_propiedad and t.disponible and t.precio > 0 and t.fecha between hoy + 1 and hoy + 365;

  select count(*), min(precio), max(precio) into v_muestras, v_min, v_max from _cal;
  if v_muestras < 60 then
    raise exception 'Hay muy pocas tarifas para calibrar esta casa (%)', v_muestras;
  end if;
  select t.moneda into v_moneda from bnb.tarifas t
  where t.propiedad_id = p_propiedad and t.moneda is not null
  group by t.moneda order by count(*) desc limit 1;

  select (percentile_cont(0.5) within group (order by precio))::numeric into v_base
  from _cal where faltan > 30 and not fiestas and dow between 0 and 4;
  if v_base is null then
    select (percentile_cont(0.5) within group (order by precio))::numeric into v_base from _cal;
  end if;

  -- Día de la semana
  with m as (
    select dow, (percentile_cont(0.5) within group (order by precio))::numeric as med
    from _cal where faltan > 30 and not fiestas group by dow
  )
  select coalesce(jsonb_object_agg(dow::text, round((med / v_base - 1) * 100, 1)), '{}'::jsonb) into v_dias from m;

  create temporary table if not exists _cal2 (
    fecha date, precio numeric, faltan integer, mes integer, fiestas boolean, f_dia numeric
  ) on commit drop;
  truncate _cal2;
  insert into _cal2
  select c.fecha, c.precio, c.faltan, c.mes, c.fiestas, 1 + coalesce((v_dias ->> c.dow::text)::numeric, 0) / 100
  from _cal c;

  -- Meses (fuera de fiestas) y fiestas de fin de año
  with meses as (
    select mes, (percentile_cont(0.5) within group (order by precio / (v_base * f_dia)))::numeric as f
    from _cal2 where faltan > 30 and not fiestas group by mes having count(*) >= 5
  ),
  rangos as (
    select m.mes, m.f, g.inicio::date as inicio
    from meses m
    join generate_series(date_trunc('month', hoy + 1), date_trunc('month', hoy + 365), interval '1 month') g(inicio)
      on extract(month from g.inicio) = m.mes
    where abs(m.f - 1) >= 0.04
  ),
  temporadas_mes as (
    select jsonb_build_object(
      'nombre', 'Calibrado ' || to_char(r.inicio, 'YYYY-MM'),
      'desde', greatest(r.inicio + case when r.mes = 1 then 10 else 0 end, hoy + 1),
      'hasta', least(case when r.mes = 12 then r.inicio + 18 else (r.inicio + interval '1 month' - interval '1 day')::date end, hoy + 365),
      'pct', round((r.f - 1) * 100, 1)
    ) as t, r.inicio
    from rangos r
  ),
  fiestas as (
    select (percentile_cont(0.5) within group (order by precio / (v_base * f_dia)))::numeric as f, count(*) as n
    from _cal2 where fiestas and faltan > 7
  ),
  temporadas_fiestas as (
    select jsonb_build_object(
      'nombre', 'Calibrado fiestas ' || y,
      'desde', greatest(make_date(y, 12, 20), hoy + 1),
      'hasta', least(make_date(y + 1, 1, 10), hoy + 365),
      'pct', round((f.f - 1) * 100, 1)
    ) as t, make_date(y, 12, 20) as inicio
    from fiestas f, generate_series(extract(year from hoy)::int - 1, extract(year from hoy)::int + 1) y
    where f.n >= 5 and abs(f.f - 1) >= 0.04
      and make_date(y, 12, 20) <= hoy + 365 and make_date(y + 1, 1, 10) >= hoy + 1
  )
  select coalesce(jsonb_agg(t order by inicio), '[]'::jsonb) into v_temporadas
  from (select t, inicio from temporadas_mes union all select t, inicio from temporadas_fiestas) x
  where (t ->> 'desde')::date <= (t ->> 'hasta')::date;

  -- Anticipación: lo que queda después de quitar día de la semana y mes
  with meses as (
    select mes, (percentile_cont(0.5) within group (order by precio / (v_base * f_dia)))::numeric as f
    from _cal2 where faltan > 30 and not fiestas group by mes having count(*) >= 5
  ),
  tramos as (
    select h.hasta_dias, h.desde_dias,
           (percentile_cont(0.5) within group (order by c.precio / (v_base * c.f_dia * coalesce(m.f, 1))))::numeric as f,
           count(*) as n
    from (values (7, 0), (14, 8), (30, 15)) h(hasta_dias, desde_dias)
    join _cal2 c on c.faltan between h.desde_dias and h.hasta_dias and not c.fiestas
    left join meses m on m.mes = c.mes
    group by h.hasta_dias, h.desde_dias
  )
  select coalesce(jsonb_agg(jsonb_build_object('hasta_dias', hasta_dias, 'pct', round((f - 1) * 100, 1)) order by hasta_dias), '[]'::jsonb)
    into v_anticipacion
  from tramos where n >= 3 and abs(f - 1) >= 0.02;

  v_config := jsonb_build_object(
    'base', round(v_base, 2),
    'moneda', coalesce(v_moneda, 'USD'),
    'minimo', round(v_min * 0.95, 2),
    'maximo', round(v_max * 1.10, 2),
    'dias_semana', v_dias,
    'temporadas', v_temporadas,
    'anticipacion', v_anticipacion,
    'ocupacion', v_ocupacion,
    'redondeo', 5,
    'muestras', v_muestras
  );

  if p_guardar then
    insert into bnb.precios as p (propiedad_id, base, moneda, minimo, maximo, fin_semana_pct, temporadas, ultima_hora,
                                  dias_semana, anticipacion, ocupacion, redondeo, calibrado_en, calibracion, actualizado_en, actualizado_por)
    values (p_propiedad, round(v_base, 2), coalesce(v_moneda, 'USD'), round(v_min * 0.95, 2), round(v_max * 1.10, 2), 0,
            v_temporadas, '{}', v_dias, v_anticipacion, v_ocupacion, 5, now(), v_config, now(), auth.uid())
    on conflict (propiedad_id) do update set
      base = excluded.base, moneda = excluded.moneda, minimo = excluded.minimo, maximo = excluded.maximo,
      fin_semana_pct = 0, temporadas = excluded.temporadas, ultima_hora = '{}',
      dias_semana = excluded.dias_semana, anticipacion = excluded.anticipacion, ocupacion = excluded.ocupacion,
      redondeo = excluded.redondeo, calibrado_en = now(), calibracion = excluded.calibracion,
      actualizado_en = now(), actualizado_por = auth.uid();

    select (percentile_cont(0.5) within group (order by abs(c.diferencia_pct)))::numeric into v_error
    from bnb.comparar_precios(p_propiedad, hoy + 1, 365) c
    where c.disponible and c.diferencia_pct is not null;
    v_config := v_config || jsonb_build_object('error_mediano_pct', round(v_error, 1));
    update bnb.precios set calibracion = v_config where propiedad_id = p_propiedad;
  end if;

  return v_config;
end
$$;
revoke execute on function bnb.calibrar_precios(uuid, boolean) from public, anon;
grant execute on function bnb.calibrar_precios(uuid, boolean) to authenticated, service_role;

-- ---------------------------------------------------------------
-- 7. Registro de publicaciones de precios en Beds24
-- ---------------------------------------------------------------
create table bnb.publicaciones_precios (
  id uuid primary key default gen_random_uuid(),
  propiedad_id uuid references bnb.propiedades(id) on delete cascade,
  desde date not null,
  hasta date not null,
  noches integer not null,
  prueba boolean not null default true,
  estado text not null check (estado in ('prueba', 'enviado', 'error')),
  enviado jsonb,
  respuesta jsonb,
  creado_en timestamptz not null default now()
);
create index publicaciones_precios_propiedad on bnb.publicaciones_precios (propiedad_id, creado_en desc);
alter table bnb.publicaciones_precios enable row level security;
create policy publicaciones_precios_lectura on bnb.publicaciones_precios for select to authenticated using ((select bnb.es_miembro()));
revoke all on bnb.publicaciones_precios from public, anon, authenticated;
grant select on bnb.publicaciones_precios to authenticated;
grant all on bnb.publicaciones_precios to service_role;

-- ---------------------------------------------------------------
-- 8. Tareas programadas
-- ---------------------------------------------------------------
-- 00:30 en Bogotá: foto de tarifas
select cron.schedule('bnb-historial-tarifas', '30 5 * * *', $$select bnb.guardar_historial_tarifas()$$);
-- Cada 10 minutos: Beds24 (sale sin hacer nada mientras no esté conectado)
select cron.schedule('bnb-beds24', '3-59/10 * * * *', $$select bnb.llamar_funcion('bnb-beds24-sync', '{"accion":"cron"}'::jsonb)$$);
