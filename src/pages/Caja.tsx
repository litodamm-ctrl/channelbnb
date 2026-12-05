import { useEffect, useState, type FormEvent } from "react";
import { datosDe, useConsulta, useSesion } from "../lib/sesion";
import { mensajeError, supabase } from "../lib/supabase";
import { fecha, hoyISO, pesos } from "../lib/formato";
import { Aviso, Campo, Cargando, EncabezadoPagina, Monto, Seccion, Vacio, useAvisar } from "../components/ui";

interface SaldoDinero {
  cuenta_dinero_id: string;
  nombre: string;
  tipo: string;
  codigo: string;
  saldo: number;
}

interface Cierre {
  id: string;
  cuenta_dinero_id: string;
  fecha: string;
  saldo_sistema: number;
  saldo_contado: number;
  diferencia: number;
  notas: string | null;
}

export default function Caja() {
  const { catalogos } = useSesion();
  const avisar = useAvisar();

  const { datos, cargando, error, recargar } = useConsulta(async () => {
    const [saldos, cierres] = await Promise.all([
      supabase.rpc("saldos_dinero"),
      supabase.from("cierres_caja").select("*").order("fecha", { ascending: false }).order("creado_en", { ascending: false }).limit(60),
    ]);
    return { saldos: datosDe(saldos) as SaldoDinero[], cierres: datosDe(cierres) as Cierre[] };
  }, []);

  const dinero = new Map(catalogos.cuentasDinero.map((c) => [c.id, c.nombre]));
  const total = datos?.saldos.reduce((s, x) => s + Number(x.saldo), 0) ?? 0;

  return (
    <div>
      <EncabezadoPagina
        titulo="Caja"
        descripcion="Saldos de cada caja y cuenta bancaria según la contabilidad. Al cierre del día, cuenta el efectivo y regístralo: si no cuadra, la diferencia queda como faltante o sobrante."
      />
      {error && <Aviso tipo="error">{error}</Aviso>}
      {cargando && !datos && <Cargando />}

      {datos && (
        <div className="grid gap-6 xl:grid-cols-[1fr_24rem]">
          <div className="space-y-6">
            <Seccion titulo="Saldos" acciones={<span className="font-display text-xl font-bold"><Monto valor={total} /></span>}>
              <table className="tabla">
                <thead>
                  <tr>
                    <th>Cuenta</th>
                    <th>Tipo</th>
                    <th>Código contable</th>
                    <th className="num">Saldo</th>
                  </tr>
                </thead>
                <tbody>
                  {datos.saldos.map((s) => (
                    <tr key={s.cuenta_dinero_id}>
                      <td className="font-medium">{s.nombre}</td>
                      <td className="capitalize text-gris">{s.tipo}</td>
                      <td className="text-gris">{s.codigo}</td>
                      <td className="num">
                        <Monto valor={s.saldo} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Seccion>

            <Seccion titulo="Cierres de caja">
              {datos.cierres.length === 0 ? (
                <Vacio>Todavía no hay cierres registrados.</Vacio>
              ) : (
                <div className="overflow-x-auto">
                  <table className="tabla">
                    <thead>
                      <tr>
                        <th>Fecha</th>
                        <th>Cuenta</th>
                        <th className="num">Según sistema</th>
                        <th className="num">Contado</th>
                        <th className="num">Diferencia</th>
                        <th>Notas</th>
                      </tr>
                    </thead>
                    <tbody>
                      {datos.cierres.map((c) => (
                        <tr key={c.id}>
                          <td className="whitespace-nowrap">{fecha(c.fecha, true)}</td>
                          <td>{dinero.get(c.cuenta_dinero_id)}</td>
                          <td className="num">{pesos(c.saldo_sistema)}</td>
                          <td className="num">{pesos(c.saldo_contado)}</td>
                          <td className="num">
                            {Number(c.diferencia) === 0 ? <span className="text-entrada">Cuadra</span> : <Monto valor={c.diferencia} signo />}
                          </td>
                          <td className="text-gris">{c.notas}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Seccion>
          </div>

          <Seccion titulo="Cerrar caja" className="self-start">
            <FormCierre
              onListo={(dif) => {
                avisar(dif === 0 ? "Caja cerrada: cuadra" : `Caja cerrada con ${dif < 0 ? "faltante" : "sobrante"} de ${pesos(Math.abs(dif))}`);
                recargar();
              }}
            />
          </Seccion>
        </div>
      )}
    </div>
  );
}

function FormCierre({ onListo }: { onListo: (diferencia: number) => void }) {
  const { catalogos } = useSesion();
  const cajas = catalogos.cuentasDinero.filter((c) => c.activa);
  const [cuenta, setCuenta] = useState(cajas.find((c) => c.tipo === "caja")?.id ?? cajas[0]?.id ?? "");
  const [dia, setDia] = useState(hoyISO());
  const [contado, setContado] = useState("");
  const [notas, setNotas] = useState("");
  const [sistema, setSistema] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);

  useEffect(() => {
    if (!cuenta || !dia) return;
    supabase.rpc("saldo_cuenta_dinero", { p_cuenta_dinero_id: cuenta, p_hasta: dia }).then(({ data }) => setSistema(Number(data ?? 0)));
  }, [cuenta, dia]);

  const valorContado = Number(contado.replace(/\./g, "").replace(",", "."));
  const diferencia = contado !== "" && sistema !== null ? valorContado - sistema : null;

  async function guardar(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!Number.isFinite(valorContado) || contado === "") return setError("Escribe el saldo que contaste.");
    setGuardando(true);
    const { error: err } = await supabase.rpc("cerrar_caja", {
      p_cuenta_dinero_id: cuenta,
      p_fecha: dia,
      p_saldo_contado: valorContado,
      p_notas: notas || null,
    });
    setGuardando(false);
    if (err) {
      const msg = mensajeError(err);
      return setError(/duplicate key|unique/i.test(msg) ? "Esa cuenta ya tiene un cierre para esa fecha." : msg);
    }
    const dif = diferencia ?? 0;
    setContado("");
    setNotas("");
    onListo(dif);
  }

  return (
    <form onSubmit={guardar} className="space-y-3 px-4 py-4">
      {error && <Aviso tipo="error">{error}</Aviso>}
      <Campo etiqueta="Caja o cuenta">
        <select className="campo" value={cuenta} onChange={(e) => setCuenta(e.target.value)}>
          {cajas.map((c) => (
            <option key={c.id} value={c.id}>{c.nombre}</option>
          ))}
        </select>
      </Campo>
      <Campo etiqueta="Fecha del cierre">
        <input className="campo" type="date" value={dia} max={hoyISO()} onChange={(e) => setDia(e.target.value)} />
      </Campo>
      <div className="rounded-md bg-fondo px-3 py-2 text-sm">
        <span className="text-gris">Saldo según el sistema: </span>
        <span className="font-semibold">{sistema === null ? "…" : pesos(sistema)}</span>
      </div>
      <Campo etiqueta="Saldo contado (COP)">
        <input className="campo num text-left" inputMode="decimal" value={contado} onChange={(e) => setContado(e.target.value)} />
      </Campo>
      {diferencia !== null && (
        <p className={`text-sm font-semibold ${diferencia === 0 ? "text-entrada" : "text-salida"}`}>
          {diferencia === 0
            ? "Cuadra exacto."
            : `${diferencia < 0 ? "Faltan" : "Sobran"} ${pesos(Math.abs(diferencia))}; se registrará el ajuste.`}
        </p>
      )}
      <Campo etiqueta="Notas">
        <textarea className="campo" rows={2} value={notas} onChange={(e) => setNotas(e.target.value)} />
      </Campo>
      <button className="btn btn-primario w-full justify-center" disabled={guardando}>
        {guardando ? "Cerrando…" : "Cerrar caja"}
      </button>
    </form>
  );
}
