-- Motor de precios de Propertia, con la misma lógica del Dynamic Pricing de Hospitable:
--   precio por noche = base + ajustes (temporada, día de la semana, anticipación, demanda, festivos y eventos,
--   noches sueltas), dentro del mínimo y el máximo de cada casa.
-- Aprende de las reservas de Propertia (precio relativo por mes y por día de la semana, ritmo de reservas y
-- ocupación por mes). Modo sombra: calcula y guarda en bnb.precios_sugeridos, pero no publica nada.

-- ---------- Reglas por casa (se amplía bnb.precios) ----------

alter table bnb.precios drop constraint if exists precios_base_check;
alter table bnb.precios alter column base drop not null;
alter table bnb.precios add constraint precios_base_check check (base is null or base > 0);

alter table bnb.precios
  add column if not exists estrategia text not null default 'recomendada',
  add column if not exists lejano_pct numeric(5,2) not null default 10,
  add column if not exists demanda_max_pct numeric(5,2) not null default 20,
  add column if not exists huecos_pct numeric(5,2) not null default 10,
  add column if not exists modo text not null default 'sombra';

alter table bnb.precios drop constraint if exists precios_estrategia_check;
alter table bnb.precios add constraint precios_estrategia_check check (estrategia in ('conservadora', 'recomendada', 'agresiva'));
alter table bnb.precios drop constraint if exists precios_modo_check;
alter table bnb.precios add constraint precios_modo_check check (modo in ('sombra', 'publicar'));

comment on column bnb.precios.base is 'Precio base manual. Null = base automática (historial de la casa y precios publicados), ajustada por la estrategia.';
comment on column bnb.precios.estrategia is 'conservadora (base -6 %, prioriza ocupación), recomendada o agresiva (base +6 %, prioriza tarifa).';
comment on column bnb.precios.ultima_hora is '{dias, pct}: rebaja gradual en los últimos días sin reserva; pct es la rebaja máxima, el día de llegada. Por defecto 30 días y 15 %.';
comment on column bnb.precios.lejano_pct is 'Recargo para fechas lejanas: empieza a los 180 días y llega completo a los 270.';
comment on column bnb.precios.demanda_max_pct is 'Tope del ajuste por demanda (ocupación de las casas frente a lo esperado a esa anticipación).';
comment on column bnb.precios.huecos_pct is 'Rebaja para noches sueltas: tramos libres de 1 a 3 noches entre dos reservas.';
comment on column bnb.precios.modo is 'sombra: solo calcula. publicar: Propertia envía el precio al canal (cuando la casa esté en Beds24).';

-- ---------- Festivos y eventos (para todas las casas) ----------

create table if not exists bnb.eventos_precio (
  id         uuid primary key default gen_random_uuid(),
  nombre     text not null,
  desde      date not null,            -- primera noche
  hasta      date not null,            -- última noche
  pct        numeric(5,2) not null,    -- ajuste % sobre la base (negativo = rebaja)
  activo     boolean not null default true,
  origen     text not null default 'manual',
  creado_en  timestamptz not null default now(),
  constraint eventos_precio_fechas check (hasta >= desde)
);

alter table bnb.eventos_precio enable row level security;
drop policy if exists eventos_precio_lectura on bnb.eventos_precio;
create policy eventos_precio_lectura on bnb.eventos_precio for select to authenticated using ((select bnb.es_miembro()));
drop policy if exists eventos_precio_alta on bnb.eventos_precio;
create policy eventos_precio_alta on bnb.eventos_precio for insert to authenticated with check ((select bnb.rol_actual()) = 'admin');
drop policy if exists eventos_precio_edicion on bnb.eventos_precio;
create policy eventos_precio_edicion on bnb.eventos_precio for update to authenticated
  using ((select bnb.rol_actual()) = 'admin') with check ((select bnb.rol_actual()) = 'admin');
drop policy if exists eventos_precio_borrado on bnb.eventos_precio;
create policy eventos_precio_borrado on bnb.eventos_precio for delete to authenticated using ((select bnb.rol_actual()) = 'admin');
grant select, insert, update, delete on bnb.eventos_precio to authenticated;
grant all on bnb.eventos_precio to service_role;

-- Puentes festivos de Colombia (fuente: lista oficial de festivos 2027, Ley 51 de 1983 y Ley 2578 de 2026).
-- Las noches con más demanda son las del viernes, sábado y domingo antes del lunes festivo.
insert into bnb.eventos_precio (nombre, desde, hasta, pct, origen)
select v.nombre, v.desde::date, v.hasta::date, v.pct, 'festivo'
from (values
  ('Navidad y fin de año',                 '2026-12-24', '2027-01-02', 15),
  ('Puente de Reyes',                      '2027-01-08', '2027-01-10', 10),
  ('Puente de San José',                   '2027-03-19', '2027-03-21', 10),
  ('Semana Santa',                         '2027-03-22', '2027-03-27', 20),
  ('Puente de la Ascensión',               '2027-05-07', '2027-05-09', 10),
  ('Puente de Corpus Christi',             '2027-05-28', '2027-05-30', 10),
  ('Puente del Sagrado Corazón',           '2027-06-04', '2027-06-06', 10),
  ('Puente de San Pedro y San Pablo',      '2027-07-02', '2027-07-04', 10),
  ('Puente de la Virgen de Chiquinquirá',  '2027-07-09', '2027-07-11', 10),
  ('Puente de la Asunción',                '2027-08-13', '2027-08-15', 10),
  ('Puente del Día de la Raza',            '2027-10-15', '2027-10-17', 10),
  ('Puente de Todos los Santos',           '2027-10-29', '2027-10-31', 10),
  ('Fiestas de Independencia de Cartagena','2027-11-11', '2027-11-14', 15)
) as v(nombre, desde, hasta, pct)
where not exists (select 1 from bnb.eventos_precio e where e.nombre = v.nombre and e.desde = v.desde::date);

-- ---------- Lo que aprende el motor y lo que calcula ----------

create table if not exists bnb.precios_aprendizaje (
  clave        text primary key,
  valor        jsonb not null,
  calculado_en timestamptz not null default now()
);
alter table bnb.precios_aprendizaje enable row level security;
drop policy if exists precios_aprendizaje_lectura on bnb.precios_aprendizaje;
create policy precios_aprendizaje_lectura on bnb.precios_aprendizaje for select to authenticated using ((select bnb.es_miembro()));
grant select on bnb.precios_aprendizaje to authenticated;
grant all on bnb.precios_aprendizaje to service_role;

create table if not exists bnb.precios_sugeridos (
  propiedad_id  uuid not null references bnb.propiedades (id) on delete cascade,
  fecha         date not null,
  precio        numeric(14,2) not null,   -- precio final sugerido (USD)
  base          numeric(14,2) not null,
  temporada     numeric(14,2) not null default 0,  -- cada ajuste en dólares, como lo muestra Hospitable
  dia_semana    numeric(14,2) not null default 0,
  anticipacion  numeric(14,2) not null default 0,
  demanda       numeric(14,2) not null default 0,
  eventos       numeric(14,2) not null default 0,
  huecos        numeric(14,2) not null default 0,
  limites       numeric(14,2) not null default 0,  -- lo que se sube o baja para quedar entre el mínimo y el máximo
  ocupada       boolean not null default false,
  precio_actual numeric(14,2),                     -- el precio publicado hoy (Hospitable o Beds24), para comparar
  calculado_en  timestamptz not null default now(),
  primary key (propiedad_id, fecha)
);
alter table bnb.precios_sugeridos enable row level security;
drop policy if exists precios_sugeridos_lectura on bnb.precios_sugeridos;
create policy precios_sugeridos_lectura on bnb.precios_sugeridos for select to authenticated using ((select bnb.es_miembro()));
grant select on bnb.precios_sugeridos to authenticated;
grant all on bnb.precios_sugeridos to service_role;

-- Temporada de una fecha: el ajuste de cada mes llega completo a mitad de mes y se pasa de un mes al otro poco a poco
create or replace function bnb.precio_temporada(p_fecha date, p_meses jsonb) returns numeric
language sql immutable set search_path = '' as $$
  with a as (
    select case
      when extract(day from p_fecha) >= 15 then date_trunc('month', p_fecha)::date + 14
      else (date_trunc('month', p_fecha) - interval '1 month')::date + 14
    end as desde
  ),
  b as (select desde, (desde + interval '1 month')::date as hasta from a)
  select coalesce((p_meses ->> extract(month from desde)::int::text)::numeric, 0) * (1 - (p_fecha - desde)::numeric / (hasta - desde))
       + coalesce((p_meses ->> extract(month from hasta)::int::text)::numeric, 0) * ((p_fecha - desde)::numeric / (hasta - desde))
  from b
$$;

-- Ritmo de reservas: qué parte de lo que se termina vendiendo ya está reservado a esa anticipación
create or replace function bnb.precio_ritmo(p_anticipacion integer, p_curva jsonb) returns numeric
language sql immutable set search_path = '' as $$
  with pts as (
    select (e ->> 0)::int as l, (e ->> 1)::numeric as v from jsonb_array_elements(coalesce(p_curva, '[]'::jsonb)) e
  ),
  lo as (select l, v from pts where l <= p_anticipacion order by l desc limit 1),
  hi as (select l, v from pts where l >= p_anticipacion order by l limit 1)
  select case
    when not exists (select 1 from pts) then greatest(0, 1 - p_anticipacion / 120.0)
    when not exists (select 1 from hi) then (select v from lo)
    when not exists (select 1 from lo) then (select v from hi)
    when (select l from hi) = (select l from lo) then (select v from lo)
    else (select v from lo) + ((select v from hi) - (select v from lo))
         * (p_anticipacion - (select l from lo)) / ((select l from hi) - (select l from lo))::numeric
  end
$$;

-- Aprende del historial de reservas y guarda el modelo en bnb.precios_aprendizaje
create or replace function bnb.aprender_precios() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_hoy   date := (now() at time zone 'America/Bogota')::date;
  v_temp  jsonb;
  v_dia   jsonb;
  v_ritmo jsonb;
  v_ocup  jsonb;
  v_n     integer;
  v       jsonb;
begin
  -- Precio relativo de cada noche vendida frente a la tarifa típica de su casa (mediana)
  with r as (
    select r.propiedad_id, r.check_in, r.check_out, r.total / r.noches as adr
    from bnb.reservas r
    where r.estado = 'confirmada' and r.moneda = 'USD' and r.canal <> 'manual' and r.noches > 0 and r.total > 0
      and r.check_in >= v_hoy - 400
  ),
  b as (select propiedad_id, percentile_cont(0.5) within group (order by adr) as tipica from r group by 1),
  n as (
    select g::date as noche, r.adr / b.tipica as rel
    from r join b using (propiedad_id), generate_series(r.check_in, r.check_out - 1, interval '1 day') g
  ),
  m as (select extract(month from noche)::int as k, avg(rel) as rel from n group by 1 having count(*) >= 20),
  d as (select extract(isodow from noche)::int as k, avg(rel) as rel from n group by 1 having count(*) >= 20)
  select
    (select jsonb_object_agg(k, round(greatest(-0.30, least(0.35, rel / (select avg(rel) from m) - 1))::numeric, 4)) from m),
    (select jsonb_object_agg(k, round(greatest(-0.12, least(0.12, rel / (select avg(rel) from d) - 1))::numeric, 4)) from d),
    (select count(*) from n)
  into v_temp, v_dia, v_n;

  -- Ritmo: de las noches vendidas del último año, qué parte ya estaba reservada L días antes
  with r as (
    select r.check_in, r.check_out, r.fecha_reserva from bnb.reservas r
    where r.estado = 'confirmada' and r.canal <> 'manual' and r.noches > 0 and r.fecha_reserva is not null
  ),
  n as (
    select g::date as noche, r.fecha_reserva
    from r, generate_series(r.check_in, r.check_out - 1, interval '1 day') g
  ),
  p as (select noche, fecha_reserva from n where noche between v_hoy - 365 and v_hoy - 1),
  c as (
    select l, round(count(*) filter (where p.noche - p.fecha_reserva >= l)::numeric / nullif(count(*), 0), 4) as v
    from p cross join unnest(array[0, 3, 7, 14, 21, 30, 45, 60, 90, 120, 150, 180, 240, 300, 365]) l
    group by l
  )
  select jsonb_agg(jsonb_build_array(l, v) order by l) into v_ritmo from c where v is not null;

  -- Ocupación final por mes del último año (noches ocupadas / noches de las casas activas)
  with dias as (select g::date as f from generate_series(v_hoy - 365, v_hoy - 1, interval '1 day') g),
  casas as (select id from bnb.propiedades where activa),
  oc as (
    select distinct r.propiedad_id, g::date as f
    from bnb.reservas r join casas c on c.id = r.propiedad_id,
         generate_series(greatest(r.check_in, v_hoy - 365), least(r.check_out - 1, v_hoy - 1), interval '1 day') g
    where r.estado in ('confirmada', 'bloqueo') and r.check_out > v_hoy - 365 and r.check_in < v_hoy
  ),
  x as (
    select extract(month from d.f)::int as k,
           round(count(oc.f)::numeric / nullif(count(distinct d.f) * (select count(*) from casas), 0), 4) as occ
    from dias d left join oc on oc.f = d.f
    group by 1
  )
  select jsonb_object_agg(k, occ) into v_ocup from x where occ is not null;

  v := jsonb_build_object(
    'temporada', coalesce(v_temp, '{}'::jsonb),
    'dia_semana', coalesce(v_dia, '{}'::jsonb),
    'ritmo', coalesce(v_ritmo, '[]'::jsonb),
    'ocupacion_mes', coalesce(v_ocup, '{}'::jsonb),
    'noches_analizadas', coalesce(v_n, 0)
  );
  insert into bnb.precios_aprendizaje (clave, valor, calculado_en) values ('modelo', v, now())
  on conflict (clave) do update set valor = excluded.valor, calculado_en = excluded.calculado_en;
  return v;
end $$;

-- Calcula el precio sugerido de cada casa activa para los próximos 365 días
create or replace function bnb.calcular_precios() returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_hoy    date := (now() at time zone 'America/Bogota')::date;
  v_modelo jsonb;
  v_n      integer;
begin
  if auth.uid() is not null and not bnb.es_miembro() then
    raise exception 'No eres miembro de Propertia';
  end if;
  v_modelo := bnb.aprender_precios();

  with cfg as (
    select p.id as propiedad_id,
      coalesce(pr.estrategia, 'recomendada') as estrategia,
      pr.base as base_manual, pr.minimo, pr.maximo,
      coalesce(pr.fin_semana_pct, 0) as fin_semana_pct,
      coalesce(pr.temporadas, '[]'::jsonb) as temporadas,
      coalesce(nullif(pr.ultima_hora ->> 'dias', '')::int, 30) as ult_dias,
      coalesce(nullif(pr.ultima_hora ->> 'pct', '')::numeric, 15) as ult_pct,
      coalesce(pr.lejano_pct, 10) as lej_pct,
      coalesce(pr.demanda_max_pct, 20) as dem_max,
      coalesce(pr.huecos_pct, 10) as hue_pct
    from bnb.propiedades p left join bnb.precios pr on pr.propiedad_id = p.id
    where p.activa
  ),
  adr as (
    select propiedad_id, percentile_cont(0.5) within group (order by total / noches) as v
    from bnb.reservas
    where estado = 'confirmada' and moneda = 'USD' and canal <> 'manual' and noches > 0 and total > 0 and check_in >= v_hoy - 365
    group by 1
  ),
  pub as (
    select propiedad_id, percentile_cont(0.5) within group (order by precio) as v, min(precio) as minp, max(precio) as maxp
    from bnb.tarifas
    where fecha between v_hoy and v_hoy + 365 and precio > 0 and coalesce(moneda, 'USD') = 'USD'
    group by 1
  ),
  base as (
    select c.*,
      round(coalesce(c.base_manual,
        (case when a.v is not null and pb.v is not null then (a.v + pb.v) / 2 else coalesce(a.v, pb.v) end)
        * (case c.estrategia when 'conservadora' then 0.94 when 'agresiva' then 1.06 else 1 end))::numeric, 2) as b,
      pb.minp, pb.maxp
    from cfg c left join adr a using (propiedad_id) left join pub pb using (propiedad_id)
  ),
  dias as (
    select b.*, g::date as fecha, (g::date - v_hoy) as anticipacion
    from base b, generate_series(v_hoy - 1, v_hoy + 366, interval '1 day') g
    where b.b is not null
  ),
  ocup as (
    select r.propiedad_id, g::date as fecha
    from bnb.reservas r,
         generate_series(greatest(r.check_in, v_hoy - 1), least(r.check_out - 1, v_hoy + 366), interval '1 day') g
    where r.estado in ('confirmada', 'nueva', 'solicitud', 'bloqueo') and r.check_out > v_hoy - 1 and r.check_in <= v_hoy + 366
    union
    select t.propiedad_id, t.fecha from bnb.tarifas t
    where not t.disponible and t.fecha between v_hoy - 1 and v_hoy + 366
  ),
  marcadas as (
    select d.*, (o.fecha is not null) as ocupada
    from dias d left join ocup o on o.propiedad_id = d.propiedad_id and o.fecha = d.fecha
  ),
  portafolio as (
    select fecha, avg(case when ocupada then 1.0 else 0 end) as o from marcadas group by fecha
  ),
  tramos as (
    select m.*,
      max(case when m.ocupada then m.fecha end) over (partition by m.propiedad_id order by m.fecha
        rows between unbounded preceding and 1 preceding) as prev_oc,
      min(case when m.ocupada then m.fecha end) over (partition by m.propiedad_id order by m.fecha
        rows between 1 following and unbounded following) as next_oc
    from marcadas m
  ),
  calc as (
    select t.*, pf.o,
      bnb.precio_temporada(t.fecha, v_modelo -> 'temporada') as p_temp,
      coalesce((v_modelo -> 'dia_semana' ->> extract(isodow from t.fecha)::int::text)::numeric, 0)
        + case when extract(isodow from t.fecha) in (5, 6) then t.fin_semana_pct / 100 else 0 end as p_dia,
      case
        when t.ult_dias > 0 and t.anticipacion <= t.ult_dias then -(t.ult_pct / 100) * (1 - t.anticipacion::numeric / t.ult_dias)
        when t.anticipacion >= 180 then (t.lej_pct / 100) * least(1, (t.anticipacion - 180) / 90.0)
        else 0
      end as p_anticipacion,
      greatest(-t.dem_max / 100, least(t.dem_max / 100,
        0.4 * (pf.o - coalesce((v_modelo -> 'ocupacion_mes' ->> extract(month from t.fecha)::int::text)::numeric, 0.72)
                      * bnb.precio_ritmo(t.anticipacion, v_modelo -> 'ritmo')))) as p_demanda,
      (coalesce((select sum(e.pct) from bnb.eventos_precio e where e.activo and t.fecha between e.desde and e.hasta), 0)
       + coalesce((select sum((x ->> 'pct')::numeric) from jsonb_array_elements(t.temporadas) x
                   where nullif(x ->> 'desde', '') is not null and nullif(x ->> 'hasta', '') is not null
                     and nullif(x ->> 'pct', '') is not null
                     and t.fecha between (x ->> 'desde')::date and (x ->> 'hasta')::date), 0)) / 100 as p_eventos,
      case when not t.ocupada and t.prev_oc is not null and t.next_oc is not null and (t.next_oc - t.prev_oc - 1) <= 3
           then -t.hue_pct / 100 else 0 end as p_huecos,
      (select tf.precio from bnb.tarifas tf where tf.propiedad_id = t.propiedad_id and tf.fecha = t.fecha) as precio_actual
    from tramos t join portafolio pf using (fecha)
    where t.fecha between v_hoy and v_hoy + 365
  ),
  final as (
    select c.*,
      c.b * (1 + c.p_temp + c.p_dia + c.p_anticipacion + c.p_demanda + c.p_eventos + c.p_huecos) as crudo,
      coalesce(c.minimo, c.minp, c.b * 0.6) as piso,
      coalesce(c.maximo, greatest(coalesce(c.maxp, 0) * 1.2, c.b * 2.5)) as techo
    from calc c
  ),
  redondeo as (
    select f.*,
      round(least(greatest(f.crudo, f.piso), f.techo)) as precio_final,
      round(f.b) as r_base, round(f.b * f.p_temp) as r_temp, round(f.b * f.p_dia) as r_dia,
      round(f.b * f.p_anticipacion) as r_ant, round(f.b * f.p_demanda) as r_dem,
      round(f.b * f.p_eventos) as r_ev, round(f.b * f.p_huecos) as r_hue
    from final f
  )
  insert into bnb.precios_sugeridos (propiedad_id, fecha, precio, base, temporada, dia_semana, anticipacion, demanda,
                                     eventos, huecos, limites, ocupada, precio_actual, calculado_en)
  select propiedad_id, fecha, precio_final, r_base, r_temp, r_dia, r_ant, r_dem, r_ev, r_hue,
         precio_final - (r_base + r_temp + r_dia + r_ant + r_dem + r_ev + r_hue),
         ocupada, precio_actual, now()
  from redondeo
  on conflict (propiedad_id, fecha) do update set
    precio = excluded.precio, base = excluded.base, temporada = excluded.temporada, dia_semana = excluded.dia_semana,
    anticipacion = excluded.anticipacion, demanda = excluded.demanda, eventos = excluded.eventos, huecos = excluded.huecos,
    limites = excluded.limites, ocupada = excluded.ocupada, precio_actual = excluded.precio_actual,
    calculado_en = excluded.calculado_en;
  get diagnostics v_n = row_count;

  delete from bnb.precios_sugeridos s
  where s.fecha < v_hoy or not exists (select 1 from bnb.propiedades p where p.id = s.propiedad_id and p.activa);
  return v_n;
end $$;

revoke execute on function bnb.aprender_precios() from public, anon, authenticated;
grant execute on function bnb.aprender_precios() to service_role;
revoke execute on function bnb.calcular_precios() from public, anon;
grant execute on function bnb.calcular_precios() to authenticated, service_role;
grant execute on function bnb.precio_temporada(date, jsonb) to authenticated, service_role;
grant execute on function bnb.precio_ritmo(integer, jsonb) to authenticated, service_role;

-- Primer cálculo
select bnb.calcular_precios();
