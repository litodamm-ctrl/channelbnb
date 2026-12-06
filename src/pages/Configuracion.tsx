import { useState, type FormEvent } from "react";
import { datosDe, useConsulta, useSesion } from "../lib/sesion";
import { invocarBeds24, invocarHospitable, invocarMensajes, mensajeError, supabase } from "../lib/supabase";
import { fechaHora, hoyISO, nombreMes, sumarMeses } from "../lib/formato";
import type { Miembro } from "../lib/tipos";
import { Aviso, Campo, Cargando, EncabezadoPagina, Pestanas, Seccion, Vacio, useAvisar } from "../components/ui";

type Vista = "hospitable" | "agente" | "beds24" | "casas" | "cuentas" | "centros" | "cajas" | "terceros" | "periodos" | "usuarios";

export default function Configuracion() {
  const [vista, setVista] = useState<Vista>("hospitable");
  return (
    <div>
      <EncabezadoPagina titulo="Configuración" />
      <Pestanas
        valor={vista}
        onCambio={setVista}
        opciones={[
          { valor: "hospitable", etiqueta: "Hospitable" },
          { valor: "agente", etiqueta: "Agente IA" },
          { valor: "beds24", etiqueta: "Beds24" },
          { valor: "casas", etiqueta: "Casas" },
          { valor: "cuentas", etiqueta: "Plan de cuentas" },
          { valor: "centros", etiqueta: "Centros de costo" },
          { valor: "cajas", etiqueta: "Cajas y bancos" },
          { valor: "terceros", etiqueta: "Terceros" },
          { valor: "periodos", etiqueta: "Cierre de meses" },
          { valor: "usuarios", etiqueta: "Usuarios" },
        ]}
      />
      {vista === "hospitable" && <Hospitable />}
      {vista === "agente" && <Agente />}
      {vista === "beds24" && <Beds24 />}
      {vista === "casas" && <Casas />}
      {vista === "cuentas" && <PlanCuentas />}
      {vista === "centros" && <Centros />}
      {vista === "cajas" && <Cajas />}
      {vista === "terceros" && <Terceros />}
      {vista === "periodos" && (
        <>
          <InicioContabilidad />
          <Periodos />
        </>
      )}
      {vista === "usuarios" && <Usuarios />}
    </div>
  );
}

interface PropiedadHospitable {
  id: string;
  name: string;
}

function Hospitable() {
  const { catalogos, recargarCatalogos, puede } = useSesion();
  const avisar = useAvisar();
  const [token, setToken] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const estado = useConsulta(
    () =>
      invocarHospitable<{ conectado: boolean; conectado_en: string | null; ultima_sync: string | null; propiedades: PropiedadHospitable[] }>({
        accion: "estado",
      }),
    []
  );

  async function conectar(e: FormEvent) {
    e.preventDefault();
    setOcupado(true);
    try {
      const r = await invocarHospitable<{ propiedades: number }>({ accion: "conectar", token });
      setToken("");
      await recargarCatalogos();
      avisar(`Hospitable conectado: ${r.propiedades} propiedades encontradas`);
      estado.recargar();
    } catch (err) {
      avisar(mensajeError(err), "error");
    } finally {
      setOcupado(false);
    }
  }

  async function sincronizar() {
    setOcupado(true);
    try {
      const r = await invocarHospitable<{ reservas_recibidas: number; casas_sincronizadas: number; trm_error?: string | null }>({ accion: "sincronizar" });
      await recargarCatalogos();
      avisar(`Sincronizado: ${r.reservas_recibidas} reservas de ${r.casas_sincronizadas} casas`);
      if (r.trm_error) avisar(`No se pudo actualizar la TRM (${r.trm_error}).`, "error");
      estado.recargar();
    } catch (err) {
      avisar(mensajeError(err), "error");
    } finally {
      setOcupado(false);
    }
  }

  async function asignar(h: PropiedadHospitable, propiedadId: string) {
    try {
      const anterior = catalogos.propiedades.find((p) => p.hospitable_property_id === h.id);
      if (anterior && anterior.id !== propiedadId) {
        const r = await supabase.from("propiedades").update({ hospitable_property_id: null }).eq("id", anterior.id);
        if (r.error) throw r.error;
      }
      if (propiedadId) {
        const r = await supabase.from("propiedades").update({ hospitable_property_id: h.id }).eq("id", propiedadId);
        if (r.error) throw r.error;
      }
      await recargarCatalogos();
      avisar("Casa asignada. Sincroniza para traer sus reservas.");
    } catch (err) {
      avisar(mensajeError(err), "error");
    }
  }

  if (estado.cargando && !estado.datos) return <Cargando />;
  const d = estado.datos;

  return (
    <div className="space-y-6">
      {estado.error && <Aviso tipo="error">{estado.error}</Aviso>}
      <Seccion titulo="Conexión con Hospitable">
        <div className="space-y-4 px-4 py-4 text-sm">
          <p className="max-w-2xl text-gris">
            Mientras sigas en Hospitable, la app lee de ahí tus casas y reservas (un año atrás y un año adelante) para el calendario y la contabilidad. Cuando migres a Beds24, esta conexión se apaga.
          </p>
          {d?.conectado ? (
            <Aviso tipo="ok">
              Conectado desde el {fechaHora(d.conectado_en)}
              <span className="block">
                {d.ultima_sync ? `Última sincronización: ${fechaHora(d.ultima_sync)}` : "Todavía no se ha sincronizado"}
              </span>
            </Aviso>
          ) : (
            <p className="text-gris">Hospitable no está conectado.</p>
          )}
          {puede("admin") && (
            <form onSubmit={conectar} className="max-w-xl space-y-3">
              <ol className="list-decimal space-y-1 pl-5 text-gris">
                <li>En Hospitable entra a Apps, API access, Access tokens.</li>
                <li>Crea un token con permiso Read y Write. Read basta para reservas y contabilidad; Write hace falta para responder mensajes y reseñas desde el inbox.</li>
                <li>Pégalo aquí. Queda guardado en la base de datos y solo lo usa el servidor.</li>
              </ol>
              <Campo etiqueta="Token de acceso de Hospitable">
                <input className="campo" type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} required />
              </Campo>
              <button className="btn btn-primario" disabled={ocupado}>
                {d?.conectado ? "Cambiar token" : "Conectar Hospitable"}
              </button>
            </form>
          )}
          {d?.conectado && (
            <button className="btn btn-secundario" disabled={ocupado} onClick={sincronizar}>
              {ocupado ? "Sincronizando…" : "Sincronizar reservas"}
            </button>
          )}
        </div>
      </Seccion>

      {d?.conectado && (
        <Seccion titulo="Casas en Hospitable">
          {d.propiedades.length === 0 ? (
            <Vacio>No se encontraron propiedades en Hospitable.</Vacio>
          ) : (
            <table className="tabla">
              <thead>
                <tr>
                  <th>Propiedad en Hospitable</th>
                  <th>Casa en Propertia</th>
                </tr>
              </thead>
              <tbody>
                {d.propiedades.map((h) => {
                  const actual = catalogos.propiedades.find((p) => p.hospitable_property_id === h.id);
                  return (
                    <tr key={h.id}>
                      <td>{h.name}</td>
                      <td>
                        <select className="campo" value={actual?.id ?? ""} disabled={!puede("admin")} onChange={(e) => asignar(h, e.target.value)}>
                          <option value="">Fuera de la operación / sin asignar</option>
                          {catalogos.propiedades.map((p) => (
                            <option key={p.id} value={p.id}>{p.nombre}</option>
                          ))}
                        </select>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </Seccion>
      )}
    </div>
  );
}

interface Habitacion {
  propertyId: number;
  propiedad: string;
  roomId: number;
  habitacion: string;
}

function Beds24() {
  const { catalogos, recargarCatalogos, puede } = useSesion();
  const avisar = useAvisar();
  const [codigo, setCodigo] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const estado = useConsulta(
    () => invocarBeds24<{ conectado: boolean; conectado_en: string | null; ultima_sync: string | null; habitaciones: Habitacion[] }>({ accion: "estado" }),
    []
  );

  async function conectar(e: FormEvent) {
    e.preventDefault();
    setOcupado(true);
    try {
      await invocarBeds24({ accion: "conectar", codigo });
      setCodigo("");
      avisar("Beds24 conectado. Ahora sincroniza para traer las habitaciones.");
      estado.recargar();
    } catch (err) {
      avisar(mensajeError(err), "error");
    } finally {
      setOcupado(false);
    }
  }

  async function sincronizar(completa: boolean) {
    setOcupado(true);
    try {
      const r = await invocarBeds24<{ reservas_recibidas: number }>({ accion: "sincronizar", completa });
      avisar(`Sincronizado: ${r.reservas_recibidas} reservas recibidas`);
      estado.recargar();
    } catch (err) {
      avisar(mensajeError(err), "error");
    } finally {
      setOcupado(false);
    }
  }

  async function asignar(h: Habitacion, propiedadId: string) {
    try {
      // Libera la habitación si estaba asignada a otra casa
      const anterior = catalogos.propiedades.find((p) => p.beds24_room_id === h.roomId);
      if (anterior && anterior.id !== propiedadId) {
        const r = await supabase.from("propiedades").update({ beds24_room_id: null, beds24_property_id: null }).eq("id", anterior.id);
        if (r.error) throw r.error;
      }
      if (propiedadId) {
        const r = await supabase
          .from("propiedades")
          .update({ beds24_room_id: h.roomId, beds24_property_id: h.propertyId })
          .eq("id", propiedadId);
        if (r.error) throw r.error;
      }
      await recargarCatalogos();
      avisar("Habitación asignada. La próxima sincronización ubicará sus reservas.");
    } catch (err) {
      avisar(mensajeError(err), "error");
    }
  }

  if (estado.cargando && !estado.datos) return <Cargando />;
  const d = estado.datos;

  return (
    <div className="space-y-6">
      {estado.error && <Aviso tipo="error">{estado.error}</Aviso>}
      <Seccion titulo="Conexión">
        <div className="space-y-4 px-4 py-4 text-sm">
          {d?.conectado ? (
            <Aviso tipo="ok">
              Conectado desde el {fechaHora(d.conectado_en)}
              <span className="block">
                {d.ultima_sync ? `Última sincronización: ${fechaHora(d.ultima_sync)}` : "Todavía no se ha sincronizado"}
              </span>
            </Aviso>
          ) : (
            <p className="text-gris">Beds24 no está conectado.</p>
          )}
          {puede("admin") && (
            <form onSubmit={conectar} className="max-w-xl space-y-3">
              <ol className="list-decimal space-y-1 pl-5 text-gris">
                <li>En Beds24 entra a Configuración, Apps e integraciones, API.</li>
                <li>Crea un código de invitación con permisos de lectura de reservas (con datos personales y financieros) y propiedades.</li>
                <li>Pégalo aquí antes de 24 horas.</li>
              </ol>
              <Campo etiqueta="Código de invitación de Beds24">
                <input className="campo" value={codigo} onChange={(e) => setCodigo(e.target.value)} required />
              </Campo>
              <button className="btn btn-primario" disabled={ocupado}>
                {d?.conectado ? "Reconectar Beds24" : "Conectar Beds24"}
              </button>
            </form>
          )}
          {d?.conectado && (
            <div className="flex flex-wrap gap-2">
              <button className="btn btn-secundario" disabled={ocupado} onClick={() => sincronizar(false)}>
                Sincronizar cambios
              </button>
              <button className="btn btn-secundario" disabled={ocupado} onClick={() => sincronizar(true)}>
                Sincronización completa
              </button>
            </div>
          )}
        </div>
      </Seccion>

      {d?.conectado && (
        <Seccion titulo="Habitaciones de Beds24">
          {d.habitaciones.length === 0 ? (
            <Vacio>Sincroniza para traer las habitaciones de Beds24.</Vacio>
          ) : (
            <table className="tabla">
              <thead>
                <tr>
                  <th>Propiedad en Beds24</th>
                  <th>Habitación</th>
                  <th>Casa en Propertia</th>
                </tr>
              </thead>
              <tbody>
                {d.habitaciones.map((h) => {
                  const actual = catalogos.propiedades.find((p) => p.beds24_room_id === h.roomId);
                  return (
                    <tr key={h.roomId}>
                      <td>{h.propiedad}</td>
                      <td>{h.habitacion} <span className="text-xs text-gris">#{h.roomId}</span></td>
                      <td>
                        <select
                          className="campo"
                          value={actual?.id ?? ""}
                          disabled={!puede("admin")}
                          onChange={(e) => asignar(h, e.target.value)}
                        >
                          <option value="">Sin asignar</option>
                          {catalogos.propiedades.map((p) => (
                            <option key={p.id} value={p.id}>{p.nombre}</option>
                          ))}
                        </select>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </Seccion>
      )}
    </div>
  );
}

function Casas() {
  const { catalogos, recargarCatalogos, puede } = useSesion();
  const avisar = useAvisar();
  const [nueva, setNueva] = useState("");

  async function guardar(id: string, campo: string, valor: string | boolean) {
    const v = typeof valor === "boolean" ? valor : valor === "" ? null : Number(valor);
    const { error } = await supabase.from("propiedades").update({ [campo]: v }).eq("id", id);
    if (error) return avisar(mensajeError(error), "error");
    await recargarCatalogos();
  }

  async function agregar(e: FormEvent) {
    e.preventDefault();
    const nombre = nueva.trim();
    if (!nombre) return;
    const c = await supabase.from("centros_costo").insert({ nombre, tipo: "propiedad" }).select("id").single();
    if (c.error) return avisar(mensajeError(c.error), "error");
    const p = await supabase.from("propiedades").insert({ nombre, centro_costo_id: c.data.id });
    if (p.error) return avisar(mensajeError(p.error), "error");
    setNueva("");
    await recargarCatalogos();
    avisar("Casa agregada con su centro de costo");
  }

  const editable = puede("admin");
  return (
    <Seccion titulo="Casas">
      <table className="tabla">
        <thead>
          <tr>
            <th>Casa</th>
            <th className="num">Habitaciones</th>
            <th className="num">Camas</th>
            <th className="num">Capacidad</th>
            <th>Activa</th>
          </tr>
        </thead>
        <tbody>
          {catalogos.propiedades.map((p) => (
            <tr key={p.id}>
              <td className="font-medium">{p.nombre}</td>
              {(["habitaciones", "camas", "capacidad"] as const).map((k) => (
                <td key={k} className="num">
                  <input
                    className="campo num ml-auto w-20"
                    type="number"
                    min={0}
                    defaultValue={p[k] ?? ""}
                    disabled={!editable}
                    onBlur={(e) => e.target.value !== String(p[k] ?? "") && guardar(p.id, k, e.target.value)}
                    aria-label={`${k} de ${p.nombre}`}
                  />
                </td>
              ))}
              <td>
                <input type="checkbox" checked={p.activa} disabled={!editable} onChange={(e) => guardar(p.id, "activa", e.target.checked)} aria-label={`${p.nombre} activa`} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {editable && (
        <form onSubmit={agregar} className="flex gap-2 border-t border-linea px-4 py-3">
          <input className="campo max-w-xs" placeholder="Nombre de la casa nueva" value={nueva} onChange={(e) => setNueva(e.target.value)} />
          <button className="btn btn-secundario">Agregar casa</button>
        </form>
      )}
    </Seccion>
  );
}

function PlanCuentas() {
  const { catalogos, recargarCatalogos, puede } = useSesion();
  const avisar = useAvisar();
  const [buscar, setBuscar] = useState("");
  const [codigo, setCodigo] = useState("");
  const [nombre, setNombre] = useState("");
  const editable = puede("admin", "contador");

  const filtradas = catalogos.cuentas.filter(
    (c) => !buscar || c.codigo.startsWith(buscar) || c.nombre.toLowerCase().includes(buscar.toLowerCase())
  );

  async function agregar(e: FormEvent) {
    e.preventDefault();
    const { error } = await supabase
      .from("cuentas")
      .insert({ codigo: codigo.trim(), nombre: nombre.trim(), acepta_movimientos: codigo.trim().length >= 6 });
    if (error) return avisar(mensajeError(error), "error");
    setCodigo("");
    setNombre("");
    await recargarCatalogos();
    avisar("Cuenta agregada");
  }

  async function alternar(id: string, activa: boolean) {
    const { error } = await supabase.from("cuentas").update({ activa }).eq("id", id);
    if (error) return avisar(mensajeError(error), "error");
    await recargarCatalogos();
  }

  return (
    <Seccion
      titulo="Plan de cuentas"
      acciones={<input className="campo w-64 py-1.5" placeholder="Buscar por código o nombre" value={buscar} onChange={(e) => setBuscar(e.target.value)} />}
    >
      <p className="px-4 pt-3 text-sm text-gris">
        Estructura tipo PUC para revisar con el contador. Solo las cuentas de 6 dígitos reciben movimientos; las demás agrupan.
      </p>
      <div className="max-h-[60vh] overflow-y-auto">
        <table className="tabla">
          <thead>
            <tr>
              <th>Código</th>
              <th>Nombre</th>
              <th>Naturaleza</th>
              <th>Activa</th>
            </tr>
          </thead>
          <tbody>
            {filtradas.map((c) => (
              <tr key={c.id} className={c.acepta_movimientos ? "" : "bg-fondo"}>
                <td className={c.acepta_movimientos ? "text-gris" : "font-semibold"}>{c.codigo}</td>
                <td className={c.acepta_movimientos ? "" : "font-semibold"} style={{ paddingLeft: `${0.75 + Math.max(0, c.codigo.length - 2) * 0.35}rem` }}>
                  {c.nombre}
                </td>
                <td className="text-gris">{c.naturaleza === "debito" ? "Débito" : "Crédito"}</td>
                <td>
                  <input type="checkbox" checked={c.activa} disabled={!editable} onChange={(e) => alternar(c.id, e.target.checked)} aria-label={`${c.nombre} activa`} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {editable && (
        <form onSubmit={agregar} className="flex flex-wrap gap-2 border-t border-linea px-4 py-3">
          <input className="campo w-32" placeholder="Código" inputMode="numeric" value={codigo} onChange={(e) => setCodigo(e.target.value)} required />
          <input className="campo max-w-sm" placeholder="Nombre de la cuenta" value={nombre} onChange={(e) => setNombre(e.target.value)} required />
          <button className="btn btn-secundario">Agregar cuenta</button>
        </form>
      )}
    </Seccion>
  );
}

function Centros() {
  const { catalogos, recargarCatalogos, puede } = useSesion();
  const avisar = useAvisar();
  const [nombre, setNombre] = useState("");
  const [tipo, setTipo] = useState("otro");

  async function agregar(e: FormEvent) {
    e.preventDefault();
    const { error } = await supabase.from("centros_costo").insert({ nombre: nombre.trim(), tipo });
    if (error) return avisar(mensajeError(error), "error");
    setNombre("");
    await recargarCatalogos();
    avisar("Centro de costo agregado");
  }

  const TIPO: Record<string, string> = { propiedad: "Casa", tours: "Tours", administracion: "Administración", otro: "Otro" };
  return (
    <Seccion titulo="Centros de costo">
      <table className="tabla">
        <thead>
          <tr>
            <th>Nombre</th>
            <th>Tipo</th>
          </tr>
        </thead>
        <tbody>
          {catalogos.centros.map((c) => (
            <tr key={c.id}>
              <td className="font-medium">{c.nombre}</td>
              <td className="text-gris">{TIPO[c.tipo]}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {puede("admin", "contador") && (
        <form onSubmit={agregar} className="flex flex-wrap gap-2 border-t border-linea px-4 py-3">
          <input className="campo max-w-xs" placeholder="Nombre" value={nombre} onChange={(e) => setNombre(e.target.value)} required />
          <select className="campo w-44" value={tipo} onChange={(e) => setTipo(e.target.value)}>
            <option value="tours">Tours</option>
            <option value="administracion">Administración</option>
            <option value="otro">Otro</option>
          </select>
          <button className="btn btn-secundario">Agregar centro</button>
        </form>
      )}
    </Seccion>
  );
}

function Cajas() {
  const { catalogos, recargarCatalogos, puede } = useSesion();
  const avisar = useAvisar();
  const [nombre, setNombre] = useState("");
  const [tipo, setTipo] = useState("banco");
  const [cuenta, setCuenta] = useState("");

  const usadas = new Set(catalogos.cuentasDinero.map((c) => c.cuenta_id));
  const disponibles = catalogos.cuentas.filter(
    (c) => c.acepta_movimientos && c.activa && (c.codigo.startsWith("11")) && !usadas.has(c.id)
  );

  async function agregar(e: FormEvent) {
    e.preventDefault();
    const { error } = await supabase.from("cuentas_dinero").insert({ nombre: nombre.trim(), tipo, cuenta_id: cuenta });
    if (error) return avisar(mensajeError(error), "error");
    setNombre("");
    setCuenta("");
    await recargarCatalogos();
    avisar("Caja o banco agregado");
  }

  const nombreCuenta = new Map(catalogos.cuentas.map((c) => [c.id, `${c.codigo} ${c.nombre}`]));
  return (
    <Seccion titulo="Cajas y bancos">
      <table className="tabla">
        <thead>
          <tr>
            <th>Nombre</th>
            <th>Tipo</th>
            <th>Cuenta contable</th>
          </tr>
        </thead>
        <tbody>
          {catalogos.cuentasDinero.map((c) => (
            <tr key={c.id}>
              <td className="font-medium">{c.nombre}</td>
              <td className="capitalize text-gris">{c.tipo}</td>
              <td className="text-gris">{nombreCuenta.get(c.cuenta_id)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {puede("admin", "contador") && (
        <form onSubmit={agregar} className="space-y-2 border-t border-linea px-4 py-3">
          <div className="flex flex-wrap gap-2">
            <input className="campo max-w-xs" placeholder="Nombre, p. ej. Bancolombia ahorros" value={nombre} onChange={(e) => setNombre(e.target.value)} required />
            <select className="campo w-36" value={tipo} onChange={(e) => setTipo(e.target.value)}>
              <option value="banco">Banco</option>
              <option value="caja">Caja</option>
              <option value="billetera">Billetera</option>
            </select>
            <select className="campo max-w-xs" value={cuenta} onChange={(e) => setCuenta(e.target.value)} required>
              <option value="">Cuenta contable libre</option>
              {disponibles.map((c) => (
                <option key={c.id} value={c.id}>{c.codigo} {c.nombre}</option>
              ))}
            </select>
            <button className="btn btn-secundario">Agregar</button>
          </div>
          <p className="text-xs text-gris">
            Cada caja o banco necesita su propia cuenta contable del grupo 11. Si no hay libres, créala en Plan de cuentas (por ejemplo 111010).
          </p>
        </form>
      )}
    </Seccion>
  );
}

function Terceros() {
  const { catalogos, recargarCatalogos, puede } = useSesion();
  const avisar = useAvisar();
  const [f, setF] = useState({ nombre: "", tipo: "proveedor", tipo_documento: "CC", numero_documento: "", obligado_facturar: true, telefono: "" });

  async function agregar(e: FormEvent) {
    e.preventDefault();
    const { error } = await supabase.from("terceros").insert({
      nombre: f.nombre.trim(),
      tipo: f.tipo,
      tipo_documento: f.numero_documento ? f.tipo_documento : null,
      numero_documento: f.numero_documento.trim() || null,
      obligado_facturar: f.obligado_facturar,
      telefono: f.telefono.trim() || null,
    });
    if (error) return avisar(mensajeError(error), "error");
    setF({ ...f, nombre: "", numero_documento: "", telefono: "" });
    await recargarCatalogos();
    avisar("Tercero agregado");
  }

  const TIPO: Record<string, string> = {
    cliente: "Cliente", proveedor: "Proveedor", propietario: "Propietario", plataforma: "Plataforma", empleado: "Empleado", otro: "Otro",
  };
  return (
    <Seccion titulo="Terceros">
      <table className="tabla">
        <thead>
          <tr>
            <th>Nombre</th>
            <th>Tipo</th>
            <th>Documento</th>
            <th>Factura electrónicamente</th>
          </tr>
        </thead>
        <tbody>
          {catalogos.terceros.map((t) => (
            <tr key={t.id}>
              <td className="font-medium">{t.nombre}</td>
              <td className="text-gris">{TIPO[t.tipo] ?? t.tipo}</td>
              <td className="text-gris">{t.numero_documento ? `${t.tipo_documento ?? ""} ${t.numero_documento}` : ""}</td>
              <td>{t.obligado_facturar ? "Sí" : <span className="font-medium text-[#7a5410]">No: requiere documento soporte</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {puede("admin", "contador", "operador") && (
        <form onSubmit={agregar} className="grid gap-2 border-t border-linea px-4 py-3 sm:grid-cols-3 lg:grid-cols-6">
          <input className="campo sm:col-span-2" placeholder="Nombre" value={f.nombre} onChange={(e) => setF({ ...f, nombre: e.target.value })} required />
          <select className="campo" value={f.tipo} onChange={(e) => setF({ ...f, tipo: e.target.value })}>
            {Object.entries(TIPO).filter(([k]) => k !== "plataforma").map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
          <select className="campo" value={f.tipo_documento} onChange={(e) => setF({ ...f, tipo_documento: e.target.value })}>
            <option value="CC">CC</option>
            <option value="NIT">NIT</option>
            <option value="CE">CE</option>
            <option value="PAS">Pasaporte</option>
          </select>
          <input className="campo" placeholder="Número" value={f.numero_documento} onChange={(e) => setF({ ...f, numero_documento: e.target.value })} />
          <input className="campo" placeholder="Teléfono" value={f.telefono} onChange={(e) => setF({ ...f, telefono: e.target.value })} />
          <label className="flex items-center gap-2 text-sm sm:col-span-2">
            <input type="checkbox" checked={f.obligado_facturar} onChange={(e) => setF({ ...f, obligado_facturar: e.target.checked })} />
            Expide factura electrónica
          </label>
          <button className="btn btn-secundario justify-center">Agregar tercero</button>
        </form>
      )}
    </Seccion>
  );
}

function InicioContabilidad() {
  const { catalogos, puede, recargarCatalogos } = useSesion();
  const avisar = useAvisar();
  const [fecha, setFecha] = useState(catalogos.inicioContabilidad);
  const [guardando, setGuardando] = useState(false);

  async function guardar(e: FormEvent) {
    e.preventDefault();
    setGuardando(true);
    const { error } = await supabase.rpc("fijar_inicio_contabilidad", { p_fecha: fecha });
    setGuardando(false);
    if (error) return avisar(mensajeError(error), "error");
    await recargarCatalogos();
    avisar("Fecha de inicio guardada");
  }

  return (
    <Seccion titulo="Inicio de la contabilidad" className="mb-6">
      <form onSubmit={guardar} className="flex flex-wrap items-end gap-3 px-4 py-3">
        <p className="w-full text-sm text-gris">
          Solo se contabilizan las reservas que llegan desde esta fecha. Las anteriores se cobraron antes de usar la app: siguen en el calendario y en la
          ocupación, pero no generan asientos.
        </p>
        <Campo etiqueta="Contabilizar reservas que llegan desde">
          <input className="campo" type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} disabled={!puede("admin")} required />
        </Campo>
        {puede("admin") && (
          <button className="btn btn-secundario" disabled={guardando || fecha === catalogos.inicioContabilidad}>
            {guardando ? "Guardando…" : "Guardar fecha"}
          </button>
        )}
      </form>
    </Seccion>
  );
}

function Periodos() {
  const { puede } = useSesion();
  const avisar = useAvisar();
  const { datos, recargar } = useConsulta(async () => {
    const r = await supabase.from("periodos").select("*");
    return datosDe(r) as { mes: string; cerrado: boolean; cerrado_en: string | null }[];
  }, []);

  const meses = Array.from({ length: 12 }, (_, i) => sumarMeses(hoyISO(), -i));
  const estado = new Map((datos ?? []).map((p) => [p.mes, p]));

  async function cambiar(mes: string, cerrar: boolean) {
    const { error } = await supabase.rpc(cerrar ? "cerrar_periodo" : "reabrir_periodo", { p_mes: mes });
    if (error) return avisar(mensajeError(error), "error");
    avisar(cerrar ? `${nombreMes(mes)} cerrado` : `${nombreMes(mes)} reabierto`);
    recargar();
  }

  return (
    <Seccion titulo="Cierre de meses">
      <p className="px-4 pt-3 text-sm text-gris">
        Un mes cerrado no acepta asientos nuevos. Ciérralo cuando el contador termine de revisarlo; las anulaciones posteriores quedan con fecha de hoy.
      </p>
      <table className="tabla mt-2">
        <tbody>
          {meses.map((m, i) => {
            const p = estado.get(m);
            return (
              <tr key={m}>
                <td className="font-medium">{nombreMes(m)}</td>
                <td className="text-gris">{p?.cerrado ? `Cerrado el ${fechaHora(p.cerrado_en)}` : i === 0 ? "Mes en curso" : "Abierto"}</td>
                <td className="text-right">
                  {i > 0 && !p?.cerrado && puede("admin", "contador") && (
                    <button className="btn btn-secundario py-1" onClick={() => cambiar(m, true)}>Cerrar mes</button>
                  )}
                  {p?.cerrado && puede("admin") && (
                    <button className="btn btn-peligro py-1" onClick={() => cambiar(m, false)}>Reabrir</button>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </Seccion>
  );
}

function Usuarios() {
  const { puede } = useSesion();
  const avisar = useAvisar();
  const [f, setF] = useState({ email: "", nombre: "", rol: "operador" });
  const { datos, cargando, recargar } = useConsulta(async () => {
    const r = await supabase.from("miembros").select("*").order("nombre");
    return datosDe(r) as Miembro[];
  }, []);

  const [enlace, setEnlace] = useState<{ nombre: string; url: string } | null>(null);
  const [invitando, setInvitando] = useState(false);

  async function agregar(e: FormEvent) {
    e.preventDefault();
    setInvitando(true);
    try {
      const { data, error } = await supabase.functions.invoke("bnb-usuarios", {
        body: { accion: "invitar", email: f.email.trim(), nombre: f.nombre.trim(), rol: f.rol, origen: window.location.origin },
      });
      if (error) {
        const detalle = await (error as any).context?.json?.().catch(() => null);
        throw new Error(detalle?.error ?? error.message);
      }
      if (data?.error) throw new Error(data.error);
      setEnlace({ nombre: f.nombre.trim(), url: data.enlace });
      setF({ email: "", nombre: "", rol: "operador" });
      avisar("Usuario invitado");
      recargar();
    } catch (err) {
      avisar(mensajeError(err), "error");
    } finally {
      setInvitando(false);
    }
  }

  async function desactivar(m: Miembro) {
    const { error } = await supabase.rpc("cambiar_miembro", { p_user_id: m.user_id, p_rol: m.rol, p_activo: !m.activo });
    if (error) return avisar(mensajeError(error), "error");
    recargar();
  }

  const ROL: Record<string, string> = { admin: "Administrador", contador: "Contador", operador: "Operador" };
  return (
    <Seccion titulo="Usuarios">
      {cargando && !datos ? (
        <Cargando />
      ) : (
        <table className="tabla">
          <thead>
            <tr>
              <th>Nombre</th>
              <th>Rol</th>
              <th>Estado</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {(datos ?? []).map((m) => (
              <tr key={m.user_id}>
                <td className="font-medium">{m.nombre}</td>
                <td>{ROL[m.rol]}</td>
                <td className="text-gris">{m.activo ? "Activo" : "Sin acceso"}</td>
                <td className="text-right">
                  {puede("admin") && (
                    <button className="text-xs font-medium text-puerta hover:underline" onClick={() => desactivar(m)}>
                      {m.activo ? "Quitar acceso" : "Devolver acceso"}
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div className="border-t border-linea px-4 py-3 text-sm text-gris">
        Operador: registra ingresos, gastos y cierres de caja. Contador: además anula, hace asientos manuales y cierra meses. Administrador: todo, incluida la configuración.
      </div>
      {puede("admin") && (
        <form onSubmit={agregar} className="flex flex-wrap gap-2 border-t border-linea px-4 py-3">
          <input className="campo max-w-xs" type="email" placeholder="Correo de su cuenta" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} required />
          <input className="campo max-w-xs" placeholder="Nombre" value={f.nombre} onChange={(e) => setF({ ...f, nombre: e.target.value })} required />
          <select className="campo w-40" value={f.rol} onChange={(e) => setF({ ...f, rol: e.target.value })}>
            <option value="operador">Operador</option>
            <option value="contador">Contador</option>
            <option value="admin">Administrador</option>
          </select>
          <button className="btn btn-secundario" disabled={invitando}>
            {invitando ? "Invitando…" : "Invitar usuario"}
          </button>
          <p className="w-full text-xs text-gris">
            Si la persona no tiene cuenta, se crea. Recibirás un enlace de un solo uso para que ella cree su contraseña.
          </p>
        </form>
      )}
      {enlace && (
        <div className="space-y-2 border-t border-linea px-4 py-3 text-sm">
          <p>
            Envíale este enlace a <strong>{enlace.nombre}</strong>. Sirve una sola vez y vence en unas horas.
          </p>
          <input className="campo" readOnly value={enlace.url} onFocus={(e) => e.target.select()} />
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn btn-secundario" onClick={() => navigator.clipboard.writeText(enlace.url).then(() => avisar("Enlace copiado"))}>
              Copiar enlace
            </button>
            <a
              className="btn btn-secundario"
              target="_blank"
              rel="noreferrer"
              href={`https://wa.me/?text=${encodeURIComponent(`Hola ${enlace.nombre}, este es tu acceso a Propertia. Ábrelo y crea tu contraseña: ${enlace.url}`)}`}
            >
              Enviar por WhatsApp
            </a>
          </div>
        </div>
      )}
    </Seccion>
  );
}

// ---------- Agente de IA ----------

interface EstadoAgente {
  conectado: boolean;
  conectado_en: string | null;
  termina_en: string | null;
  modelos: string[];
  modelo: string | null;
}

interface ConfigAgente {
  modelo: string | null;
  instrucciones: string;
  sugerir_automatico: boolean;
}

function Agente() {
  const { puede } = useSesion();
  const avisar = useAvisar();
  const [clave, setClave] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [f, setF] = useState<ConfigAgente | null>(null);

  const estado = useConsulta(async () => {
    const [e, p] = await Promise.all([
      invocarMensajes<EstadoAgente>({ accion: "agente_estado" }),
      supabase.from("parametros").select("valor").eq("clave", "agente").maybeSingle(),
    ]);
    const v = (datosDe(p) as { valor: Partial<ConfigAgente> } | null)?.valor ?? {};
    setF({ modelo: v.modelo ?? e.modelo ?? null, instrucciones: v.instrucciones ?? "", sugerir_automatico: v.sugerir_automatico !== false });
    return e;
  }, []);

  async function conectar(e: FormEvent) {
    e.preventDefault();
    setOcupado(true);
    try {
      const r = await invocarMensajes<{ modelo: string | null; modelos: string[] }>({ accion: "agente_conectar", clave });
      setClave("");
      avisar(r.modelo ? `Agente conectado con ${r.modelo}` : "Agente conectado");
      estado.recargar();
    } catch (err) {
      avisar(mensajeError(err), "error");
    } finally {
      setOcupado(false);
    }
  }

  async function desconectar() {
    setOcupado(true);
    try {
      await invocarMensajes({ accion: "agente_desconectar" });
      avisar("Agente desconectado. La clave se borró de la base de datos.");
      estado.recargar();
    } catch (err) {
      avisar(mensajeError(err), "error");
    } finally {
      setOcupado(false);
    }
  }

  async function guardar(e: FormEvent) {
    e.preventDefault();
    if (!f) return;
    setOcupado(true);
    const { error } = await supabase.rpc("guardar_parametro", {
      p_clave: "agente",
      p_valor: { modelo: f.modelo, instrucciones: f.instrucciones.trim(), sugerir_automatico: f.sugerir_automatico },
    });
    setOcupado(false);
    if (error) return avisar(mensajeError(error), "error");
    avisar("Ajustes del agente guardados");
  }

  if (estado.cargando && !estado.datos) return <Cargando />;
  const d = estado.datos;
  const admin = puede("admin");

  return (
    <div className="space-y-6">
      {estado.error && <Aviso tipo="error">{estado.error}</Aviso>}
      <Seccion titulo="Conexión con OpenAI">
        <div className="space-y-4 px-4 py-4 text-sm">
          <p className="max-w-2xl text-gris">
            El agente lee la conversación, la reserva, la guía de la casa y tus respuestas guardadas, y deja un borrador en el inbox. Nunca envía solo:
            alguien del equipo lo revisa y lo envía.
          </p>
          {d?.conectado ? (
            <Aviso tipo="ok">
              Conectado desde el {fechaHora(d.conectado_en)} con la clave que termina en {d.termina_en}
            </Aviso>
          ) : (
            <p className="text-gris">El agente no está conectado.</p>
          )}
          {admin ? (
            <form onSubmit={conectar} className="max-w-xl space-y-3">
              <ol className="list-decimal space-y-1 pl-5 text-gris">
                <li>
                  Entra a platform.openai.com con tu cuenta y activa la facturación (Settings, Billing). Es aparte de la suscripción de ChatGPT Plus: se paga
                  por uso, normalmente centavos de dólar por borrador.
                </li>
                <li>En API keys crea una clave nueva para Propertia.</li>
                <li>Pégala aquí. Queda guardada en la base de datos y solo la usa el servidor.</li>
              </ol>
              <Campo etiqueta="Clave de la API de OpenAI">
                <input className="campo" type="password" autoComplete="off" value={clave} onChange={(e) => setClave(e.target.value)} required />
              </Campo>
              <div className="flex flex-wrap gap-2">
                <button className="btn btn-primario" disabled={ocupado}>
                  {d?.conectado ? "Cambiar clave" : "Conectar agente"}
                </button>
                {d?.conectado && (
                  <button type="button" className="btn btn-secundario" disabled={ocupado} onClick={desconectar}>
                    Desconectar
                  </button>
                )}
              </div>
            </form>
          ) : (
            <p className="text-gris">Solo un administrador conecta o cambia la clave.</p>
          )}
        </div>
      </Seccion>

      {f && (
        <Seccion titulo="Cómo responde">
          <form onSubmit={guardar} className="max-w-2xl space-y-4 px-4 py-4 text-sm">
            <Campo etiqueta="Modelo" ayuda="Los modelos mini son rápidos y baratos, y alcanzan para responder huéspedes.">
              <select
                className="campo"
                value={f.modelo ?? ""}
                onChange={(e) => setF({ ...f, modelo: e.target.value || null })}
                disabled={!admin || !d?.modelos.length}
              >
                {!d?.modelos.length && <option value="">Conecta el agente para elegir</option>}
                {(d?.modelos ?? []).map((m) => (
                  <option key={m} value={m}>{m}</option>
                ))}
              </select>
            </Campo>
            <Campo
              etiqueta="Instrucciones para el agente"
              ayuda="Tono, cómo se presenta el equipo, políticas que siempre aplican (mascotas, visitas, entrada temprana). Lo de cada casa va en su guía."
            >
              <textarea
                className="campo min-h-36"
                value={f.instrucciones}
                onChange={(e) => setF({ ...f, instrucciones: e.target.value })}
                disabled={!admin}
                maxLength={4000}
              />
            </Campo>
            <label className="flex items-start gap-2">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={f.sugerir_automatico}
                onChange={(e) => setF({ ...f, sugerir_automatico: e.target.checked })}
                disabled={!admin}
              />
              <span>
                Dejar un borrador listo cuando escribe un huésped
                <span className="block text-xs text-gris">Si lo apagas, el borrador se pide con el botón en cada conversación.</span>
              </span>
            </label>
            {admin && (
              <button className="btn btn-primario" disabled={ocupado}>
                Guardar ajustes
              </button>
            )}
          </form>
        </Seccion>
      )}
    </div>
  );
}
