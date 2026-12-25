-- Volver atrás la migración 21: las funciones como estaban con la 19 y Realtime también con los borrados. Idempotente.

create or replace function public._cupo_bcrypt(p_comercio uuid)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_usos int;
begin
  delete from auth_intentos where comercio_id = p_comercio and actualizado_en < now() - interval '1 day'
    and (clave like 'cupo:%' or (clave like 'legajo:%' and coalesce(bloqueado_hasta, now()) <= now()));
  insert into auth_intentos (comercio_id, clave, fallos, actualizado_en)
    values (p_comercio, 'cupo:' || to_char(now(), 'YYYYMMDDHH24MI'), 1, now())
  on conflict (comercio_id, clave) do update set fallos = auth_intentos.fallos + 1, actualizado_en = now()
  returning fallos into v_usos;
  return v_usos <= 30;
end $$;

CREATE OR REPLACE FUNCTION public.guardar_empleado_venta(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_temp'
AS $function$
declare
  v_id       uuid := nullif(p->>'id','')::uuid;
  v_comercio uuid := (p->>'comercio_id')::uuid;
  v_legajo   text := trim(coalesce(p->>'legajo',''));
  v_nombre   text := trim(coalesce(p->>'nombre',''));
  v_pass     text := coalesce(p->>'pass','');
begin
  if v_comercio is null or v_legajo = '' or v_nombre = '' then raise exception 'datos incompletos'; end if;
  if not exists (select 1 from miembros m
      where m.user_id = auth.uid() and m.comercio_id = v_comercio and m.rol = 'dueno') then
    raise exception 'solo el dueño puede gestionar cajeros';
  end if;
  if not _cupo_bcrypt(v_comercio) then raise exception 'demasiados intentos: probá en un minuto'; end if;

  if v_id is null then
    if v_pass = '' then raise exception 'falta la contraseña'; end if;
    insert into ventas_empleados (comercio_id, legajo, nombre, pass_hash)
      values (v_comercio, v_legajo, v_nombre, crypt(v_pass, gen_salt('bf', 10)))
      returning id into v_id;
  else
    update ventas_empleados
      set legajo = v_legajo, nombre = v_nombre,
          pass_hash = case when v_pass = '' then pass_hash else crypt(v_pass, gen_salt('bf', 10)) end,
          activo = coalesce((p->>'activo')::boolean, activo)
      where id = v_id and comercio_id = v_comercio;
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end $function$;

CREATE OR REPLACE FUNCTION public.registrar_venta(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_id        uuid := (p->>'id')::uuid;
  v_comercio  uuid := (p->>'comercio_id')::uuid;
  v_sucursal  uuid := (p->>'sucursal_id')::uuid;
  -- Una tablet con la hora adelantada no mete ventas en otro día (atrasada sí vale: venta sin internet).
  v_fecha     timestamptz := least(coalesce((p->>'fecha')::timestamptz, now()), now());
  v_usuario   text := nullif(p->>'usuario','');
  v_desc      numeric := coalesce((p->>'descuento')::numeric, 0);
  v_item      jsonb;
  v_lote      record;
  v_total     numeric := 0;
  v_faltantes jsonb := '[]'::jsonb;
  v_dueno_id  uuid;
  v_hoy       date := (now() at time zone 'America/Argentina/Buenos_Aires')::date;
begin
  if v_id is null or v_comercio is null or v_sucursal is null then
    raise exception 'datos de venta incompletos';
  end if;
  if v_comercio not in (select comercios_del_usuario()) then
    raise exception 'comercio no autorizado';
  end if;
  if not exists (select 1 from sucursales where id = v_sucursal and comercio_id = v_comercio) then
    raise exception 'sucursal no pertenece al comercio';
  end if;
  if v_desc < 0 then
    raise exception 'descuento inválido';
  end if;
  if exists (select 1 from jsonb_array_elements(coalesce(p->'items','[]'::jsonb)) i
             where coalesce((i->>'precio')::numeric, 0) < 0) then
    raise exception 'precio inválido';
  end if;

  -- Reintento de la misma venta: no se vuelve a vender. Si el id es de otro comercio, es un error.
  select comercio_id into v_dueno_id from ventas_ventas where id = v_id;
  if found then
    if v_dueno_id <> v_comercio then raise exception 'venta inválida'; end if;
    return jsonb_build_object('ok', true, 'duplicada', true, 'venta_id', v_id);
  end if;

  -- ON CONFLICT DO NOTHING: si otro reintento la insertó recién (a la vez), no hay error.
  insert into ventas_ventas (id, comercio_id, sucursal_id, total, descuento, metodo_pago, cliente, fiado, usuario, fecha)
  values (v_id, v_comercio, v_sucursal, 0, v_desc,
          coalesce(p->>'metodo_pago','efectivo'), nullif(p->>'cliente',''),
          coalesce((p->>'fiado')::boolean, false), v_usuario, v_fecha)
  on conflict (id) do nothing;
  if not found then
    return jsonb_build_object('ok', true, 'duplicada', true, 'venta_id', v_id);
  end if;

  -- Siempre en el mismo orden (por producto): dos equipos vendiendo A,B y B,A se esperaban uno al otro.
  for v_item in select value from jsonb_array_elements(coalesce(p->'items','[]'::jsonb))
                order by value->>'producto_id' nulls first
  loop
    declare
      v_pid       uuid := (v_item->>'producto_id')::uuid;
      v_precio    numeric := coalesce((v_item->>'precio')::numeric, 0);
      v_nombre    text := v_item->>'nombre';
      v_pedido    int := greatest(0, coalesce((v_item->>'cantidad')::int, 0));
      v_restante  int := greatest(0, coalesce((v_item->>'cantidad')::int, 0));
      v_descontar int;
      v_costo     numeric;
    begin
      -- Venta rápida / monto libre: item sin producto → línea sin stock.
      if v_pid is null then
        v_total := v_total + v_precio * v_pedido;
        insert into ventas_items (id, comercio_id, venta_id, producto_id, lote_id, nombre_producto, cantidad, precio_unit, subtotal)
          values (gen_random_uuid(), v_comercio, v_id, null, null,
                  coalesce(nullif(v_nombre,''), 'Venta rápida'), v_pedido, v_precio, v_precio * v_pedido);
        continue;
      end if;

      -- Con producto: debe ser del comercio (evita oráculo cross-tenant).
      select costo into v_costo from productos where id = v_pid and comercio_id = v_comercio;
      if not found then
        raise exception 'producto del item no pertenece al comercio';
      end if;
      -- El costo de cuando se vendió: una venta sin internet que sube días después tomaba el costo nuevo.
      if (v_item->>'costo') is not null and (v_item->>'costo')::numeric >= 0 then
        v_costo := (v_item->>'costo')::numeric;
      end if;
      v_total := v_total + v_precio * v_pedido;

      for v_lote in
        select id, cantidad from lotes
        where comercio_id = v_comercio and producto_id = v_pid and sucursal_id = v_sucursal
          and retirado = false and cantidad > 0
        order by (fecha_vencimiento < v_hoy) nulls last, fecha_vencimiento asc nulls last, id
        for update
      loop
        exit when v_restante <= 0;
        v_descontar := least(v_restante, v_lote.cantidad);
        update lotes set cantidad = cantidad - v_descontar,
                         retirado = (cantidad - v_descontar) <= 0
          where id = v_lote.id;
        insert into ventas_items (id, comercio_id, venta_id, producto_id, lote_id, nombre_producto, cantidad, precio_unit, subtotal, costo_unit)
          values (gen_random_uuid(), v_comercio, v_id, v_pid, v_lote.id, v_nombre, v_descontar, v_precio, v_precio * v_descontar, v_costo);
        insert into movimientos (id, comercio_id, lote_id, producto_id, sucursal_id, tipo, cantidad, cantidad_anterior, cantidad_nueva, usuario, notas, fecha)
          values (gen_random_uuid(), v_comercio, v_lote.id, v_pid, v_sucursal, 'retiro_venta',
                  v_descontar, v_lote.cantidad, v_lote.cantidad - v_descontar, v_usuario, 'Venta '||left(v_id::text,8), v_fecha);
        v_restante := v_restante - v_descontar;
      end loop;

      -- Sin stock suficiente: el resto se descuenta igual y ese lote queda en negativo. Solo un lote vacío o ya
      -- en negativo: uno con stock dado de baja (retirado) volvía a aparecer.
      if v_restante > 0 then
        select id, cantidad into v_lote from lotes
          where comercio_id = v_comercio and producto_id = v_pid and sucursal_id = v_sucursal
            and cantidad <= 0
          order by (cantidad < 0) desc, creado_en desc, id
          limit 1
          for update;
        if not found then  -- nunca se cargó en esta sucursal (o todo lo que hay está dado de baja)
          insert into lotes (comercio_id, producto_id, sucursal_id, cantidad, fecha_vencimiento, retirado)
            values (v_comercio, v_pid, v_sucursal, 0, v_hoy, false)
            returning id, cantidad into v_lote;
        end if;
        update lotes set cantidad = cantidad - v_restante, retirado = false where id = v_lote.id;
        insert into ventas_items (id, comercio_id, venta_id, producto_id, lote_id, nombre_producto, cantidad, precio_unit, subtotal, costo_unit, sin_stock)
          values (gen_random_uuid(), v_comercio, v_id, v_pid, v_lote.id, v_nombre, v_restante, v_precio, v_precio * v_restante, v_costo, true);
        insert into movimientos (id, comercio_id, lote_id, producto_id, sucursal_id, tipo, cantidad, cantidad_anterior, cantidad_nueva, usuario, notas, fecha)
          values (gen_random_uuid(), v_comercio, v_lote.id, v_pid, v_sucursal, 'retiro_venta',
                  v_restante, v_lote.cantidad, v_lote.cantidad - v_restante, v_usuario,
                  'Venta sin stock '||left(v_id::text,8), v_fecha);
        v_faltantes := v_faltantes || jsonb_build_object('producto_id', v_pid, 'nombre', v_nombre, 'faltante', v_restante);
      end if;
    end;
  end loop;

  v_desc := least(v_desc, v_total);  -- el descuento no supera el subtotal
  update ventas_ventas set total = v_total - v_desc, descuento = v_desc where id = v_id;

  if coalesce((p->>'fiado')::boolean, false) and nullif(p->>'cliente','') is not null then
    insert into ventas_deudas (id, comercio_id, venta_id, cliente, monto, pagada, fecha)
      values (gen_random_uuid(), v_comercio, v_id, p->>'cliente', v_total - v_desc, (v_total - v_desc) <= 0, v_fecha);
  end if;

  return jsonb_build_object('ok', true, 'duplicada', false, 'venta_id', v_id,
                            'total', v_total - v_desc, 'faltantes', v_faltantes);
end $function$;

CREATE OR REPLACE FUNCTION public.anular_venta(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_id       uuid := (p->>'venta_id')::uuid;
  v_comercio uuid := (p->>'comercio_id')::uuid;
  v_usuario  text := nullif(p->>'usuario','');
  v_venta    record;
  v_item     record;
  v_lote     uuid;
  v_ant      int;
  v_al_mismo int;
  v_resto    int;
  v_devolver numeric;
  v_fecha    timestamptz := least(coalesce((p->>'fecha')::timestamptz, now()), now());
  v_caja     uuid := nullif(p->>'sucursal_id', '')::uuid;
begin
  if v_id is null or v_comercio is null then
    raise exception 'datos incompletos';
  end if;
  if v_comercio not in (select comercios_del_usuario()) then
    raise exception 'comercio no autorizado';
  end if;
  if not exists (select 1 from miembros m where m.user_id = auth.uid() and m.comercio_id = v_comercio and m.rol = 'dueno') then
    raise exception 'no autorizado: solo el dueño anula ventas';
  end if;

  select * into v_venta from ventas_ventas where id = v_id and comercio_id = v_comercio for update;
  if not found then
    raise exception 'venta no encontrada';
  end if;
  if v_venta.anulada then
    return jsonb_build_object('ok', true, 'duplicada', true, 'venta_id', v_id);
  end if;

  for v_item in
    select * from ventas_items where venta_id = v_id and lote_id is not null
    order by producto_id, lote_id
  loop
    v_al_mismo := v_item.cantidad;
    v_resto := 0;
    if v_item.sin_stock then
      -- Al lote del renglón, solo lo que todavía falta ahí; el resto, al lote con stock más nuevo del producto.
      select cantidad into v_ant from lotes where id = v_item.lote_id and comercio_id = v_comercio for update;
      v_al_mismo := least(v_item.cantidad, greatest(0, -coalesce(v_ant, 0)));
      v_resto := v_item.cantidad - v_al_mismo;
    end if;

    if v_al_mismo > 0 then
      update lotes set cantidad = cantidad + v_al_mismo, retirado = (cantidad + v_al_mismo) = 0
        where id = v_item.lote_id and comercio_id = v_comercio
        returning cantidad into v_ant;
      if found then  -- el lote pudo haberse borrado: entonces no hay a dónde devolver
      insert into movimientos (id, comercio_id, lote_id, producto_id, sucursal_id, tipo, cantidad, cantidad_anterior, cantidad_nueva, usuario, notas, fecha)
        values (gen_random_uuid(), v_comercio, v_item.lote_id, v_item.producto_id, v_venta.sucursal_id, 'ajuste',
                v_al_mismo, v_ant - v_al_mismo, v_ant, v_usuario, 'Devolución venta '||left(v_id::text,8), now());
      end if;
    end if;

    if v_resto > 0 then
      select id into v_lote from lotes
        where comercio_id = v_comercio and producto_id = v_item.producto_id and sucursal_id = v_venta.sucursal_id
          and retirado = false and cantidad > 0
        order by creado_en desc, id
        limit 1
        for update;
      if not found then v_lote := v_item.lote_id; end if;  -- no hay otro: al mismo, como antes
      update lotes set cantidad = cantidad + v_resto, retirado = (cantidad + v_resto) = 0
        where id = v_lote and comercio_id = v_comercio
        returning cantidad into v_ant;
      if found then
      insert into movimientos (id, comercio_id, lote_id, producto_id, sucursal_id, tipo, cantidad, cantidad_anterior, cantidad_nueva, usuario, notas, fecha)
        values (gen_random_uuid(), v_comercio, v_lote, v_item.producto_id, v_venta.sucursal_id, 'ajuste',
                v_resto, v_ant - v_resto, v_ant, v_usuario, 'Devolución venta '||left(v_id::text,8), now());
      end if;
    end if;
  end loop;

  update ventas_ventas set anulada = true, anulada_en = now() where id = v_id;
  -- La plata que se le devuelve al cliente queda como salida de caja, en el día y el local de la devolución (si no, el
  -- arqueo esperaba en la caja una plata que ya no está). Fiado: lo que ya había pagado. Efectivo: la venta entera (el
  -- arqueo la sigue contando en su turno, así un turno ya cerrado no cambia). Tarjeta o transferencia no salen del cajón.
  -- La deuda se bloquea: un cobro simultáneo en otro equipo quedaba afuera de lo devuelto. Una sola vez: una venta anulada
  -- no vuelve a pasar por acá.
  perform 1 from ventas_deudas where venta_id = v_id and comercio_id = v_comercio for update;
  select coalesce(sum(vp.monto), 0) into v_devolver
    from ventas_pagos vp join ventas_deudas d on d.id = vp.deuda_id
    where d.venta_id = v_id and d.comercio_id = v_comercio;
  if not coalesce(v_venta.fiado, false) and v_venta.metodo_pago = 'efectivo' then v_devolver := v_venta.total; end if;
  if v_devolver > 0 then
    if v_caja is null or not exists (select 1 from sucursales where id = v_caja and comercio_id = v_comercio) then
      v_caja := v_venta.sucursal_id;
    end if;
    insert into ventas_caja_mov (id, comercio_id, sucursal_id, cajero_nombre, turno_desde, tipo, monto, motivo, fecha)
      values (gen_random_uuid(), v_comercio, v_caja, v_usuario, nullif(p->>'turno_desde', '')::timestamptz,
              'egreso', v_devolver, 'Devolución de venta anulada ' || left(v_id::text, 8), v_fecha);
  end if;
  -- Cancelar la deuda de fiado asociada (si la había).
  update ventas_deudas set pagada = true where venta_id = v_id;

  return jsonb_build_object('ok', true, 'duplicada', false, 'venta_id', v_id, 'devuelto', v_devolver);
end $function$;

alter publication supabase_realtime set (publish = 'insert, update, delete, truncate');
