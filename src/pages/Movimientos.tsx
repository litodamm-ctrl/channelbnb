import { useState, type FormEvent } from "react";
import { datosDe, useConsulta, useSesion } from "../lib/sesion";
import { mensajeError, supabase } from "../lib/supabase";
import { descargarCSV, dinero, fecha, finMes, hoyISO, inicioMes, nombreMes, pesos } from "../lib/formato";
import type { Movimiento, Reserva } from "../lib/tipos";
import {
  Aviso,
  Campo,
  Cargando,
  EncabezadoPagina,
  Modal,
  Monto,
  Pestanas,
  Seccion,
  SelectorMes,
  Vacio,
  opcionesCuenta,
  useAvisar,
} from "../components/ui";

type Tipo = Movimiento["tipo"];

const NOMBRE_TIPO: Record<Tipo, string> = {
  gasto: "Gasto",
  ingreso: "Ingreso",
  cobro: "Cobro de plataforma",
  transferencia: "Transferencia",
};

export default function Movimientos() {
  const { catalogos, puede } = useSesion();
  const avisar = useAvisar();
  const [mes, setMes] = useState(inicioMes(hoyISO()));
  const [filtro, setFiltro] = useState<"todos" | Tipo>("todos");
  const [nuevo, setNuevo] = useState<Tipo | null>(null);
  const [anular, setAnular] = useState<Movimiento | null>(null);
  const [documento, setDocumento] = useState<Movimiento | null>(null);

  const { datos, cargando, error, recargar } = useConsulta(async () => {
    const r = await supabase
      .from("movimientos")
      .select("*")
      .gte("fecha", mes)
      .lte("fecha", finMes(mes))
      .order("fecha", { ascending: false })
      .order("creado_en", { ascending: false });
    return datosDe(r) as Movimiento[];
  }, [mes]);

  const cuenta = new Map(catalogos.cuentas.map((c) => [c.id, c]));
  const centro = new Map(catalogos.centros.map((c) => [c.id, c.nombre]));
  const dinero = new Map(catalogos.cuentasDinero.map((c) => [c.id, c.nombre]));
  const tercero = new Map(catalogos.terceros.map((t) => [t.id, t.nombre]));

  const filas = (datos ?? []).filter((m) => filtro === "todos" || m.tipo === filtro);
  const vigentes = (datos ?? []).filter((m) => !m.anulado);
  const entradas = vigentes.filter((m) => m.tipo === "ingreso" || m.tipo === "cobro").reduce((s, m) => s + Number(m.monto), 0);
  const salidas = vigentes.filter((m) => m.tipo === "gasto").reduce((s, m) => s + Number(m.monto), 0);

  function signo(m: Movimiento) {
    if (m.tipo === "gasto") return -Number(m.monto);
    if (m.tipo === "transferencia") return 0;
    return Number(m.monto);
  }

  function exportar() {
    descargarCSV(
      `movimientos-${mes.slice(0, 7)}.csv`,
      filas.map((m) => ({
        fecha: m.fecha,
        tipo: NOMBRE_TIPO[m.tipo],
        descripcion: m.descripcion,
        categoria: m.cuenta_id ? `${cuenta.get(m.cuenta_id)?.codigo} ${cuenta.get(m.cuenta_id)?.nombre}` : "",
        centro_costo: m.centro_costo_id ? centro.get(m.centro_costo_id) : "",
        tercero: m.tercero_id ? tercero.get(m.tercero_id) : "",
        caja: dinero.get(m.cuenta_dinero_id),
        destino: m.cuenta_dinero_destino_id ? dinero.get(m.cuenta_dinero_destino_id) : "",
        monto: m.monto,
        documento: m.numero_documento ?? "",
        anulado: m.anulado ? "sí" : "",
      }))
    );
  }

  return (
    <div>
      <EncabezadoPagina
        titulo="Ingresos y gastos"
        descripcion="Cada registro genera su asiento contable. Para corregir uno, anúlalo y regístralo de nuevo."
        acciones={
          <>
            <button className="btn btn-secundario" onClick={() => setNuevo("transferencia")}>Transferencia</button>
            <button className="btn btn-secundario" onClick={() => setNuevo("cobro")}>Cobro de plataforma</button>
            <button className="btn btn-secundario" onClick={() => setNuevo("ingreso")}>Registrar ingreso</button>
            <button className="btn btn-primario" onClick={() => setNuevo("gasto")}>Registrar gasto</button>
          </>
        }
      />

      {error && <Aviso tipo="error">{error}</Aviso>}

      <Seccion
        titulo={<SelectorMes mes={mes} onCambio={setMes} etiqueta={nombreMes(mes)} />}
        acciones={
          <div className="flex flex-wrap items-center gap-4 text-sm">
            <span>Entradas <Monto valor={entradas} signo fuerte /></span>
            <span>Gastos <Monto valor={-salidas} signo fuerte /></span>
            <button className="whitespace-nowrap font-medium text-puerta hover:underline" onClick={exportar} disabled={filas.length === 0}>
              Descargar CSV
            </button>
          </div>
        }
      >
        <div className="px-4 pt-3">
          <Pestanas
            valor={filtro}
            onCambio={setFiltro}
            opciones={[
              { valor: "todos", etiqueta: "Todos" },
              { valor: "gasto", etiqueta: "Gastos" },
              { valor: "ingreso", etiqueta: "Ingresos" },
              { valor: "cobro", etiqueta: "Cobros" },
              { valor: "transferencia", etiqueta: "Transferencias" },
            ]}
          />
        </div>
        {cargando && !datos ? (
          <Cargando />
        ) : filas.length === 0 ? (
          <Vacio>No hay movimientos en este mes. Registra el primero con los botones de arriba.</Vacio>
        ) : (
          <div className="overflow-x-auto">
            <table className="tabla">
              <thead>
                <tr>
                  <th>Fecha</th>
                  <th>Descripción</th>
                  <th>Categoría</th>
                  <th>Centro de costo</th>
                  <th>Caja o banco</th>
                  <th className="num">Monto</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {filas.map((m) => (
                  <tr key={m.id} className={m.anulado ? "text-gris" : ""}>
                    <td className="whitespace-nowrap">{fecha(m.fecha)}</td>
                    <td>
                      <span className={`block ${m.anulado ? "line-through" : "font-medium"}`}>{m.descripcion}</span>
                      <span className="block text-xs text-gris">
                        {NOMBRE_TIPO[m.tipo]}
                        {m.tercero_id ? ` · ${tercero.get(m.tercero_id)}` : ""}
                        {m.numero_documento ? ` · Doc. ${m.numero_documento}` : ""}
                      </span>
                      {m.anulado && <span className="block text-xs">Anulado: {m.motivo_anulacion}</span>}
                      {!m.anulado && m.requiere_documento_soporte && !m.numero_documento && (
                        <button className="mt-0.5 block text-xs font-semibold text-[#7a5410] hover:underline" onClick={() => setDocumento(m)}>
                          Falta documento soporte
                        </button>
                      )}
                    </td>
                    <td>{m.cuenta_id ? cuenta.get(m.cuenta_id)?.nombre : m.tipo === "transferencia" ? `Hacia ${dinero.get(m.cuenta_dinero_destino_id ?? "")}` : ""}</td>
                    <td>{m.centro_costo_id ? centro.get(m.centro_costo_id) : ""}</td>
                    <td>{dinero.get(m.cuenta_dinero_id)}</td>
                    <td className="num">
                      {m.tipo === "transferencia" ? <Monto valor={m.monto} /> : <Monto valor={signo(m)} signo />}
                    </td>
                    <td className="text-right">
                      {!m.anulado && puede("admin", "contador") && (
                        <button className="text-xs font-medium text-salida hover:underline" onClick={() => setAnular(m)}>
                          Anular
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Seccion>

      <Modal
        titulo={nuevo ? `Registrar ${NOMBRE_TIPO[nuevo].toLowerCase()}` : ""}
        abierto={nuevo !== null}
        onCerrar={() => setNuevo(null)}
        ancho={nuevo === "cobro" ? "max-w-3xl" : "max-w-lg"}
      >
        {nuevo === "cobro" ? (
          <FormCobro
            onListo={(texto) => {
              setNuevo(null);
              avisar(texto);
              recargar();
            }}
          />
        ) : (
          nuevo && (
            <FormMovimiento
              tipo={nuevo}
              onListo={() => {
                setNuevo(null);
                avisar(`${NOMBRE_TIPO[nuevo]} registrado`);
                recargar();
              }}
            />
          )
        )}
      </Modal>

      <Modal titulo="Anular movimiento" abierto={anular !== null} onCerrar={() => setAnular(null)}>
        {anular && (
          <FormAnular
            m={anular}
            onListo={() => {
              setAnular(null);
              avisar("Movimiento anulado");
              recargar();
            }}
          />
        )}
      </Modal>

      <Modal titulo="Documento soporte" abierto={documento !== null} onCerrar={() => setDocumento(null)}>
        {documento && (
          <FormDocumento
            m={documento}
            onListo={() => {
              setDocumento(null);
              avisar("Documento soporte guardado");
              recargar();
            }}
          />
        )}
      </Modal>
    </div>
  );
}

function FormMovimiento({ tipo, onListo }: { tipo: Tipo; onListo: () => void }) {
  const { catalogos } = useSesion();
  const cajas = catalogos.cuentasDinero.filter((c) => c.activa);
  const [f, setF] = useState({
    fecha: hoyISO(),
    monto: "",
    descripcion: "",
    cuenta_dinero_id: cajas[0]?.id ?? "",
    destino_id: cajas[1]?.id ?? "",
    cuenta_id: "",
    centro_costo_id: "",
    tercero_id: tipo === "cobro" ? (catalogos.terceros.find((t) => t.canal === "airbnb")?.id ?? "") : "",
    numero_documento: "",
  });
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);
  const cambiar = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  const monto = Number(String(f.monto).replace(/\./g, "").replace(",", "."));
  const tercero = catalogos.terceros.find((t) => t.id === f.tercero_id);

  async function guardar(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!Number.isFinite(monto) || monto <= 0) return setError("Escribe un monto mayor que cero.");
    if (!f.descripcion.trim()) return setError("Escribe una descripción.");
    if ((tipo === "gasto" || tipo === "ingreso") && !f.cuenta_id) return setError("Elige la categoría.");
    setGuardando(true);
    const { error: err } = await supabase.rpc("registrar_movimiento", {
      p_tipo: tipo,
      p_fecha: f.fecha,
      p_monto: monto,
      p_cuenta_dinero_id: f.cuenta_dinero_id,
      p_descripcion: f.descripcion,
      p_cuenta_id: f.cuenta_id || null,
      p_centro_costo_id: f.centro_costo_id || null,
      p_tercero_id: f.tercero_id || null,
      p_cuenta_dinero_destino_id: tipo === "transferencia" ? f.destino_id : null,
      p_numero_documento: f.numero_documento || null,
    });
    setGuardando(false);
    if (err) return setError(mensajeError(err));
    onListo();
  }

  const etiquetaCaja = { gasto: "Sale de", ingreso: "Entra a", cobro: "Entra a", transferencia: "Desde" }[tipo];

  return (
    <form onSubmit={guardar} className="space-y-3">
      {tipo === "cobro" && (
        <p className="text-sm text-gris">
          Úsalo cuando Airbnb o Booking te paguen. Abona la cuenta por cobrar que se creó al contabilizar la reserva.
        </p>
      )}
      {error && <Aviso tipo="error">{error}</Aviso>}
      <div className="grid gap-3 sm:grid-cols-2">
        <Campo etiqueta="Fecha">
          <input className="campo" type="date" value={f.fecha} onChange={cambiar("fecha")} required />
        </Campo>
        <Campo etiqueta="Monto (COP)">
          <input className="campo num text-left" inputMode="decimal" placeholder="0" value={f.monto} onChange={cambiar("monto")} required />
        </Campo>
        <Campo etiqueta="Descripción" className="sm:col-span-2">
          <input
            className="campo"
            value={f.descripcion}
            onChange={cambiar("descripcion")}
            placeholder={{ gasto: "Limpieza salida huésped", ingreso: "Tour Islas del Rosario", cobro: "Pago Airbnb semana 48", transferencia: "Consignación de caja al banco" }[tipo]}
            required
          />
        </Campo>
        <Campo etiqueta={etiquetaCaja}>
          <select className="campo" value={f.cuenta_dinero_id} onChange={cambiar("cuenta_dinero_id")}>
            {cajas.map((c) => (
              <option key={c.id} value={c.id}>{c.nombre}</option>
            ))}
          </select>
        </Campo>
        {tipo === "transferencia" ? (
          <Campo etiqueta="Hacia">
            <select className="campo" value={f.destino_id} onChange={cambiar("destino_id")}>
              {cajas.filter((c) => c.id !== f.cuenta_dinero_id).map((c) => (
                <option key={c.id} value={c.id}>{c.nombre}</option>
              ))}
            </select>
          </Campo>
        ) : tipo === "cobro" ? (
          <Campo etiqueta="Plataforma o cliente">
            <select className="campo" value={f.tercero_id} onChange={cambiar("tercero_id")}>
              <option value="">Sin tercero</option>
              {catalogos.terceros.filter((t) => t.activo).map((t) => (
                <option key={t.id} value={t.id}>{t.nombre}</option>
              ))}
            </select>
          </Campo>
        ) : (
          <Campo etiqueta="Categoría">
            <select className="campo" value={f.cuenta_id} onChange={cambiar("cuenta_id")} required>
              <option value="">Elige una categoría</option>
              {opcionesCuenta(catalogos.cuentas, tipo === "gasto" ? [5, 6, 7] : [4])}
            </select>
          </Campo>
        )}
        {(tipo === "gasto" || tipo === "ingreso") && (
          <>
            <Campo etiqueta="Centro de costo" ayuda="La casa, tours o administración.">
              <select className="campo" value={f.centro_costo_id} onChange={cambiar("centro_costo_id")}>
                <option value="">Sin centro de costo</option>
                {catalogos.centros.filter((c) => c.activo).map((c) => (
                  <option key={c.id} value={c.id}>{c.nombre}</option>
                ))}
              </select>
            </Campo>
            <Campo etiqueta={tipo === "gasto" ? "Proveedor" : "Cliente"}>
              <select className="campo" value={f.tercero_id} onChange={cambiar("tercero_id")}>
                <option value="">Sin tercero</option>
                {catalogos.terceros.filter((t) => t.activo).map((t) => (
                  <option key={t.id} value={t.id}>{t.nombre}</option>
                ))}
              </select>
            </Campo>
            <Campo etiqueta={tipo === "gasto" ? "Número de factura o documento soporte" : "Número de factura"} className="sm:col-span-2">
              <input className="campo" value={f.numero_documento} onChange={cambiar("numero_documento")} />
            </Campo>
          </>
        )}
      </div>
      {tipo === "gasto" && tercero && !tercero.obligado_facturar && (
        <Aviso tipo="alerta">
          {tercero.nombre} no está obligado a facturar: este gasto necesita documento soporte electrónico.
        </Aviso>
      )}
      <div className="flex justify-end pt-2">
        <button className="btn btn-primario" disabled={guardando}>
          {guardando ? "Guardando…" : `Registrar ${NOMBRE_TIPO[tipo].toLowerCase()}`}
        </button>
      </div>
    </form>
  );
}

function FormAnular({ m, onListo }: { m: Movimiento; onListo: () => void }) {
  const [motivo, setMotivo] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);

  async function guardar(e: FormEvent) {
    e.preventDefault();
    setGuardando(true);
    const { error: err } = await supabase.rpc("anular_movimiento", { p_movimiento_id: m.id, p_motivo: motivo });
    setGuardando(false);
    if (err) return setError(mensajeError(err));
    onListo();
  }

  return (
    <form onSubmit={guardar} className="space-y-3">
      <p className="text-sm">
        Se registrará un asiento de reversa para <strong>{m.descripcion}</strong> por <Monto valor={m.monto} />. El movimiento queda en el historial marcado como anulado.
      </p>
      {error && <Aviso tipo="error">{error}</Aviso>}
      <Campo etiqueta="Motivo">
        <input className="campo" value={motivo} onChange={(e) => setMotivo(e.target.value)} required />
      </Campo>
      <div className="flex justify-end">
        <button className="btn btn-peligro" disabled={guardando}>
          {guardando ? "Anulando…" : "Anular movimiento"}
        </button>
      </div>
    </form>
  );
}

function FormDocumento({ m, onListo }: { m: Movimiento; onListo: () => void }) {
  const [numero, setNumero] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function guardar(e: FormEvent) {
    e.preventDefault();
    const { error: err } = await supabase.rpc("registrar_documento_soporte", { p_movimiento_id: m.id, p_numero: numero });
    if (err) return setError(mensajeError(err));
    onListo();
  }

  return (
    <form onSubmit={guardar} className="space-y-3">
      <p className="text-sm text-gris">
        Escribe el número del documento soporte electrónico que emitiste por <strong className="text-tinta">{m.descripcion}</strong>.
      </p>
      {error && <Aviso tipo="error">{error}</Aviso>}
      <Campo etiqueta="Número del documento soporte">
        <input className="campo" value={numero} onChange={(e) => setNumero(e.target.value)} required />
      </Campo>
      <div className="flex justify-end">
        <button className="btn btn-primario">Guardar</button>
      </div>
    </form>
  );
}

// Cobro de plataforma: lo que llegó al banco contra las reservas que paga.
// La diferencia entre lo recibido y la cuenta por cobrar en pesos va a diferencia en cambio.
function FormCobro({ onListo }: { onListo: (texto: string) => void }) {
  const { catalogos } = useSesion();
  const cajas = catalogos.cuentasDinero.filter((c) => c.activa);
  const hoy = hoyISO();
  const [f, setF] = useState({
    fecha: hoy,
    monto: "",
    cuenta_dinero_id: (cajas.find((c) => c.tipo === "banco") ?? cajas[0])?.id ?? "",
    tercero_id: catalogos.terceros.find((t) => t.canal === "airbnb")?.id ?? "",
    descripcion: "",
  });
  const [buscar, setBuscar] = useState("");
  const [elegidas, setElegidas] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);
  const cambiar = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  const tercero = catalogos.terceros.find((t) => t.id === f.tercero_id);
  const casa = new Map(catalogos.propiedades.map((p) => [p.id, p.nombre]));

  const { datos: pendientes, cargando, error: errorLista } = useConsulta(async () => {
    let q = supabase
      .from("reservas")
      .select("id, huesped, propiedad_id, canal, check_in, check_out, total, comision, moneda, neto_cop, codigo_plataforma")
      .not("asiento_id", "is", null)
      .is("asiento_reversa_id", null)
      .is("cobro_movimiento_id", null)
      .order("check_in", { ascending: false })
      .limit(500);
    if (tercero?.canal) q = q.eq("canal", tercero.canal);
    return datosDe(await q) as Reserva[];
  }, [tercero?.canal]);

  const filtro = buscar.trim().toLowerCase();
  const visibles = (pendientes ?? []).filter(
    (r) =>
      !filtro ||
      (r.huesped ?? "").toLowerCase().includes(filtro) ||
      (r.codigo_plataforma ?? "").toLowerCase().includes(filtro) ||
      (casa.get(r.propiedad_id ?? "") ?? "").toLowerCase().includes(filtro)
  );
  const seleccion = (pendientes ?? []).filter((r) => elegidas.has(r.id));
  const esperado = seleccion.reduce((s, r) => s + Number(r.neto_cop ?? 0), 0);
  const recibido = Number(String(f.monto).replace(/\./g, "").replace(",", "."));
  const diferencia = Number.isFinite(recibido) && recibido > 0 && seleccion.length > 0 ? Math.round((recibido - esperado) * 100) / 100 : null;

  function alternar(id: string) {
    const n = new Set(elegidas);
    if (n.has(id)) n.delete(id);
    else n.add(id);
    setElegidas(n);
  }

  async function guardar(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!Number.isFinite(recibido) || recibido <= 0) return setError("Escribe el valor que llegó al banco, en pesos.");
    setGuardando(true);
    if (seleccion.length > 0) {
      const { error: err } = await supabase.rpc("registrar_cobro_reservas", {
        p_fecha: f.fecha,
        p_monto: recibido,
        p_cuenta_dinero_id: f.cuenta_dinero_id,
        p_reservas: seleccion.map((r) => r.id),
        p_descripcion: f.descripcion || null,
        p_tercero_id: f.tercero_id || null,
      });
      setGuardando(false);
      if (err) return setError(mensajeError(err));
      return onListo(
        diferencia
          ? `Cobro registrado con ${diferencia > 0 ? "ganancia" : "pérdida"} en cambio de ${pesos(Math.abs(diferencia))}`
          : "Cobro registrado"
      );
    }
    if (!f.descripcion.trim()) {
      setGuardando(false);
      return setError("Sin reservas elegidas, escribe una descripción del pago.");
    }
    const { error: err } = await supabase.rpc("registrar_movimiento", {
      p_tipo: "cobro",
      p_fecha: f.fecha,
      p_monto: recibido,
      p_cuenta_dinero_id: f.cuenta_dinero_id,
      p_descripcion: f.descripcion,
      p_tercero_id: f.tercero_id || null,
    });
    setGuardando(false);
    if (err) return setError(mensajeError(err));
    onListo("Cobro registrado");
  }

  return (
    <form onSubmit={guardar} className="space-y-3">
      <p className="text-sm text-gris">
        Úsalo cuando Airbnb, Booking o Vrbo te paguen. Marca las reservas que incluye el pago: se compara lo que llegó al banco con lo que quedó por
        cobrar en pesos al contabilizarlas, y la diferencia queda como diferencia en cambio.
      </p>
      {error && <Aviso tipo="error">{error}</Aviso>}
      <div className="grid gap-3 sm:grid-cols-4">
        <Campo etiqueta="Fecha del pago">
          <input className="campo" type="date" value={f.fecha} max={hoy} onChange={cambiar("fecha")} required />
        </Campo>
        <Campo etiqueta="Llegó al banco (COP)">
          <input className="campo num text-left" inputMode="decimal" placeholder="0" value={f.monto} onChange={cambiar("monto")} required />
        </Campo>
        <Campo etiqueta="Entra a">
          <select className="campo" value={f.cuenta_dinero_id} onChange={cambiar("cuenta_dinero_id")}>
            {cajas.map((c) => (
              <option key={c.id} value={c.id}>{c.nombre}</option>
            ))}
          </select>
        </Campo>
        <Campo etiqueta="Plataforma">
          <select
            className="campo"
            value={f.tercero_id}
            onChange={(e) => {
              setF({ ...f, tercero_id: e.target.value });
              setElegidas(new Set());
            }}
          >
            <option value="">Todas</option>
            {catalogos.terceros.filter((t) => t.activo && t.canal).map((t) => (
              <option key={t.id} value={t.id}>{t.nombre}</option>
            ))}
          </select>
        </Campo>
      </div>

      <div className="rounded-md border border-linea">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-linea px-3 py-2">
          <span className="text-sm font-medium">Reservas que incluye el pago</span>
          <input
            className="campo w-56 py-1.5"
            placeholder="Buscar huésped, casa o código"
            value={buscar}
            onChange={(e) => setBuscar(e.target.value)}
            aria-label="Buscar reservas"
          />
        </div>
        {errorLista && <div className="p-3"><Aviso tipo="error">{errorLista}</Aviso></div>}
        {cargando && !pendientes ? (
          <Cargando />
        ) : visibles.length === 0 ? (
          <Vacio>No hay reservas contabilizadas pendientes de cobro{tercero ? ` en ${tercero.nombre}` : ""}.</Vacio>
        ) : (
          <div className="max-h-72 overflow-y-auto">
            <table className="tabla">
              <thead>
                <tr>
                  <th></th>
                  <th>Huésped</th>
                  <th>Casa</th>
                  <th>Llegada</th>
                  <th className="num">Neto</th>
                  <th className="num">Por cobrar (COP)</th>
                </tr>
              </thead>
              <tbody>
                {visibles.map((r) => (
                  <tr key={r.id} className="cursor-pointer hover:bg-[#f8f9fa]" onClick={() => alternar(r.id)}>
                    <td>
                      <input
                        type="checkbox"
                        checked={elegidas.has(r.id)}
                        onChange={() => alternar(r.id)}
                        onClick={(e) => e.stopPropagation()}
                        aria-label={`Incluir a ${r.huesped ?? "sin nombre"}`}
                      />
                    </td>
                    <td>{r.huesped ?? "Sin nombre"}</td>
                    <td>{casa.get(r.propiedad_id ?? "") ?? ""}</td>
                    <td className="whitespace-nowrap">{fecha(r.check_in)}</td>
                    <td className="num text-gris">{dinero(Number(r.total) - Number(r.comision), r.moneda)}</td>
                    <td className="num">{pesos(r.neto_cop)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {seleccion.length > 0 ? (
        <div className="grid gap-px overflow-hidden rounded-md border border-linea bg-linea text-sm sm:grid-cols-3">
          <div className="bg-white px-3 py-2">
            <span className="block text-gris">{seleccion.length === 1 ? "1 reserva" : `${seleccion.length} reservas`}, por cobrar</span>
            <span className="num font-semibold">{pesos(esperado)}</span>
          </div>
          <div className="bg-white px-3 py-2">
            <span className="block text-gris">Llegó al banco</span>
            <span className="num font-semibold">{Number.isFinite(recibido) && recibido > 0 ? pesos(recibido) : "Escribe el valor"}</span>
          </div>
          <div className="bg-white px-3 py-2">
            <span className="block text-gris">Diferencia en cambio</span>
            {diferencia === null ? (
              <span className="text-gris">Sin calcular</span>
            ) : (
              <span className={`num font-semibold ${diferencia > 0 ? "text-entrada" : diferencia < 0 ? "text-salida" : ""}`}>
                {diferencia === 0 ? pesos(0) : `${diferencia > 0 ? "Ganancia" : "Pérdida"} ${pesos(Math.abs(diferencia))}`}
              </span>
            )}
          </div>
        </div>
      ) : (
        <Campo etiqueta="Descripción" ayuda="Sin reservas marcadas, el pago abona la cuenta por cobrar de la plataforma sin calcular diferencia en cambio.">
          <input className="campo" value={f.descripcion} onChange={cambiar("descripcion")} placeholder="Pago Airbnb semana 48" />
        </Campo>
      )}

      <div className="flex justify-end pt-1">
        <button className="btn btn-primario" disabled={guardando}>
          {guardando ? "Registrando…" : "Registrar cobro"}
        </button>
      </div>
    </form>
  );
}
