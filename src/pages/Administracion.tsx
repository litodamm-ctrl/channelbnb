import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { datosDe, useConsulta, useSesion } from "../lib/sesion";
import { supabase, mensajeError } from "../lib/supabase";
import { descargarCSV, fecha, finMes, hoyISO, inicioMes, mismoDiaMeses, nombreMes, pesos, sumarDias, sumarMeses } from "../lib/formato";
import { estadoCompromiso, resumenAgenda, type Compromiso } from "../lib/administracion";
import { Aviso, Campo, Cargando, EncabezadoPagina, Modal, Monto, Pestanas, Seccion, Vacio, useAvisar } from "../components/ui";

export default function Administracion() {
  const [vista,setVista] = useState<"agenda"|"mensual">("agenda");
  return <div>
    <EncabezadoPagina titulo="Administración" descripcion="Anticipa pagos y compara la utilidad con el movimiento real de caja." />
    <Pestanas valor={vista} onCambio={setVista} opciones={[{valor:"agenda",etiqueta:"Agenda de pagos"},{valor:"mensual",etiqueta:"Comparativo mensual"}]} />
    {vista==="agenda" ? <Agenda /> : <Comparativo />}
  </div>;
}

function Cifra({etiqueta,valor}:{etiqueta:string;valor:number}) {
  return <div className="rounded-lg border border-linea bg-white p-4"><p className="text-sm text-gris">{etiqueta}</p><p className="mt-1 font-display text-2xl font-bold"><Monto valor={valor} signo /></p></div>;
}

function Agenda() {
  const {catalogos,puede} = useSesion();
  const avisar = useAvisar();
  const [nuevo,setNuevo] = useState(false);
  const [pago,setPago] = useState<Compromiso|null>(null);
  const [cancelar,setCancelar] = useState<Compromiso|null>(null);
  const [ocupado,setOcupado] = useState(false);
  const [centro,setCentro] = useState("");
  const [historico,setHistorico] = useState(false);
  const hoy=hoyISO(), limite=sumarDias(hoy,30);
  const q=useConsulta(async()=>{
    const [agenda,saldos]=await Promise.all([supabase.rpc("agenda_pagos"),supabase.rpc("saldos_dinero",{p_hasta:hoy})]);
    return {agenda:datosDe(agenda) as Compromiso[],saldos:datosDe(saldos) as {saldo:number}[]};
  },[hoy]);
  const scope=(q.datos?.agenda??[]).filter(c=>!centro||c.centro_costo_id===centro);
  const filas=scope.filter(c=>historico||(!c.cancelado&&Number(c.pendiente)>0));
  const resumen=resumenAgenda(scope,hoy,limite);
  const disponible=(q.datos?.saldos??[]).reduce((s,c)=>s+Number(c.saldo),0);
  const nombreCentro=(id:string|null)=>catalogos.centros.find(c=>c.id===id)?.nombre??"Sin centro de costo";

  function listo(){setNuevo(false);setPago(null);setCancelar(null);q.recargar();}
  async function confirmarCancelacion() {
    if(!cancelar)return;
    setOcupado(true);
    try {datosDe(await supabase.rpc("cancelar_compromiso",{p_id:cancelar.id}));avisar("Compromiso cancelado; historial conservado.");listo();}
    catch(e){avisar(mensajeError(e),"error");}
    finally{setOcupado(false);}
  }
  return <div className="space-y-5">
    <Aviso>Programa aquí nóminas, arriendos, servicios y proveedores que aún no has registrado como gastos. Programar no modifica la contabilidad; cada abono crea el gasto y la salida de caja una sola vez. Los gastos ya causados a crédito se pagan con su asiento contable correspondiente.</Aviso>
    <div className="flex flex-wrap items-end justify-between gap-3">
      <Campo etiqueta="Centro de costo"><select className="campo" value={centro} onChange={e=>setCentro(e.target.value)}><option value="">Toda la empresa</option>{catalogos.centros.map(c=><option key={c.id} value={c.id}>{c.nombre}{c.activo?"":" (inactivo)"}</option>)}</select></Campo>
      <label className="text-sm"><input type="checkbox" checked={historico} onChange={e=>setHistorico(e.target.checked)} className="mr-2" />Incluir pagados y cancelados</label>
      <button className="btn btn-primario" onClick={()=>setNuevo(true)}>Programar gasto</button>
    </div>
    {q.error&&<Aviso tipo="error">{q.error}</Aviso>}
    {q.cargando?<Cargando />:q.datos&&!q.error&&<>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Cifra etiqueta="Total pendiente" valor={resumen.total} />
        <Cifra etiqueta="Vencido" valor={resumen.vencido} />
        <Cifra etiqueta="Hasta 30 días · incluye vencidos" valor={resumen.hastaLimite} />
        <Cifra etiqueta={centro?"Pendiente después de 30 días":"Disponible en caja y bancos"} valor={centro?resumen.total-resumen.hastaLimite:disponible} />
      </div>
      {!centro&&<Aviso tipo={disponible<resumen.hastaLimite?"alerta":"info"}>
        Después de cubrir los pendientes hasta el {fecha(limite)} quedarían <strong>{pesos(disponible-resumen.hastaLimite)}</strong>, sin contar nuevos cobros ni gastos aún no programados.
      </Aviso>}
      <Seccion titulo="Pagos programados" acciones={<button className="text-sm text-puerta underline" disabled={!filas.length} onClick={()=>descargarCSV("agenda-pagos.csv",filas.map(c=>({descripcion:c.descripcion,vencimiento:c.vencimiento,centro:nombreCentro(c.centro_costo_id),monto:c.monto,pagado:c.pagado,pendiente:c.pendiente,estado:estadoCompromiso(c,hoy)})))}>Descargar CSV</button>}>
        {!filas.length?<Vacio>No hay pagos pendientes para este filtro. Programa el próximo arriendo, nómina o servicio.</Vacio>:<div className="overflow-x-auto"><table className="tabla"><thead><tr><th>Concepto</th><th>Vencimiento</th><th>Centro de costo</th><th className="num">Programado</th><th className="num">Pagado</th><th className="num">Pendiente</th><th>Estado</th><th>Acciones</th></tr></thead><tbody>
          {filas.map(c=><tr key={c.id}><td><span className="font-medium">{c.descripcion}</span>{c.numero_documento&&<span className="block text-xs text-gris">{c.numero_documento}</span>}</td><td>{fecha(c.vencimiento,true)}</td><td>{nombreCentro(c.centro_costo_id)}</td><td className="num">{pesos(c.monto)}</td><td className="num">{pesos(c.pagado)}</td><td className="num font-semibold">{pesos(c.pendiente)}</td><td>{estadoCompromiso(c,hoy)}</td><td>{!c.cancelado&&Number(c.pendiente)>0&&<div className="flex gap-3"><button className="text-puerta underline" onClick={()=>setPago(c)}>Abonar</button>{puede("admin","contador")&&Number(c.pagado)===0&&<button className="text-gris underline" onClick={()=>setCancelar(c)}>Cancelar</button>}</div>}</td></tr>)}
        </tbody></table></div>}
      </Seccion>
    </>}
    <p className="text-sm text-gris">Para corregir un pago, anúlalo en <Link to="/movimientos" className="text-puerta underline">Ingresos y gastos</Link>. El saldo pendiente se recupera automáticamente. Esta agenda no es el saldo contable de cuentas por pagar.</p>
    <Modal titulo="Programar gasto" abierto={nuevo} onCerrar={()=>setNuevo(false)}>{nuevo&&<FormCompromiso onListo={listo} />}</Modal>
    <Modal titulo="Registrar abono" abierto={!!pago} onCerrar={()=>setPago(null)}>{pago&&<FormPago compromiso={pago} onListo={listo} />}</Modal>
    <Modal titulo="Cancelar compromiso" abierto={!!cancelar} onCerrar={()=>!ocupado&&setCancelar(null)}>
      <p className="mb-4">Se cancelará “{cancelar?.descripcion}”. Se conservará en el historial y no generará movimientos contables.</p>
      <button className="btn btn-primario" disabled={ocupado} onClick={confirmarCancelacion}>{ocupado?"Cancelando…":"Confirmar cancelación"}</button>
    </Modal>
  </div>;
}

function FormCompromiso({onListo}:{onListo:()=>void}) {
  const {catalogos}=useSesion();
  const avisar=useAvisar();
  const [f,setF]=useState({descripcion:"",vencimiento:hoyISO(),monto:"",cuenta:"",centro:"",tercero:"",documento:"",repetir:"1"});
  const veces=Number(f.repetir);
  const [error,setError]=useState<string|null>(null);
  const [ocupado,setOcupado]=useState(false);
  const cambiar=(k:keyof typeof f)=>(e:{target:{value:string}})=>setF({...f,[k]:e.target.value});
  async function guardar(e:FormEvent){
    e.preventDefault();setError(null);setOcupado(true);
    try{
      const monto=Number(f.monto);
      if(!Number.isFinite(monto)||monto<=0)throw new Error("Escribe un monto mayor que cero.");
      // Repetición mensual: un compromiso por mes, mismo día (o último día si el mes es más corto)
      let creados=0;
      try{
        for(let i=0;i<veces;i++){
          datosDe(await supabase.rpc("programar_gasto",{p_descripcion:f.descripcion,p_vencimiento:mismoDiaMeses(f.vencimiento,i),p_monto:monto,p_cuenta_id:f.cuenta,p_centro_costo_id:f.centro||null,p_tercero_id:f.tercero||null,p_numero_documento:f.documento||null}));
          creados++;
        }
      }catch(e){
        if(creados>0){avisar(`Se programaron ${creados} de ${veces}.`,"error");onListo();return;}
        throw e;
      }
      avisar(veces>1?`${veces} gastos programados. Aún no afectan caja ni resultados.`:"Gasto programado. Aún no afecta caja ni resultados.");onListo();
    }catch(e){setError(mensajeError(e));}finally{setOcupado(false);}
  }
  return <form onSubmit={guardar} className="space-y-3">
    {error&&<Aviso tipo="error">{error}</Aviso>}
    <Campo etiqueta="Concepto"><input className="campo" required maxLength={500} placeholder="Arriendo Casa 915 · diciembre" value={f.descripcion} onChange={cambiar("descripcion")} /></Campo>
    <div className="grid gap-3 sm:grid-cols-2">
      <Campo etiqueta="Vencimiento"><input className="campo" required type="date" value={f.vencimiento} onChange={cambiar("vencimiento")} /></Campo>
      <Campo etiqueta="Monto (COP)"><input className="campo" required type="number" min="0.01" step="0.01" value={f.monto} onChange={cambiar("monto")} /></Campo>
    </div>
    <Campo etiqueta="Repetir" ayuda={veces>1&&f.vencimiento?`Del ${fecha(f.vencimiento,true)} al ${fecha(mismoDiaMeses(f.vencimiento,veces-1),true)}, un pago por mes.`:undefined}>
      <select className="campo" value={f.repetir} onChange={cambiar("repetir")}>
        <option value="1">Solo esta vez</option>
        <option value="3">Cada mes, por 3 meses</option>
        <option value="6">Cada mes, por 6 meses</option>
        <option value="12">Cada mes, por 12 meses</option>
      </select>
    </Campo>
    <Campo etiqueta="Categoría"><select required className="campo" value={f.cuenta} onChange={cambiar("cuenta")}><option value="">Elige una categoría</option>{catalogos.cuentas.filter(c=>c.activa&&c.acepta_movimientos&&[5,6,7].includes(c.clase)).map(c=><option key={c.id} value={c.id}>{c.codigo} · {c.nombre}</option>)}</select></Campo>
    <Campo etiqueta="Centro de costo"><select className="campo" value={f.centro} onChange={cambiar("centro")}><option value="">Sin asignar</option>{catalogos.centros.filter(c=>c.activo).map(c=><option key={c.id} value={c.id}>{c.nombre}</option>)}</select></Campo>
    <Campo etiqueta="Proveedor o empleado"><select className="campo" value={f.tercero} onChange={cambiar("tercero")}><option value="">Sin asignar</option>{catalogos.terceros.filter(t=>t.activo).map(t=><option key={t.id} value={t.id}>{t.nombre}</option>)}</select></Campo>
    <Campo etiqueta="Número de factura o documento"><input className="campo" value={f.documento} onChange={cambiar("documento")} /></Campo>
    <button className="btn btn-primario" disabled={ocupado}>{ocupado?"Guardando…":veces>1?`Programar ${veces} gastos`:"Programar gasto"}</button>
  </form>;
}

function FormPago({compromiso:c,onListo}:{compromiso:Compromiso;onListo:()=>void}) {
  const {catalogos}=useSesion();const avisar=useAvisar();
  const [monto,setMonto]=useState(String(c.pendiente));
  const [fechaPago,setFecha]=useState(hoyISO());
  const [cuenta,setCuenta]=useState("");
  const [solicitud]=useState(()=>crypto.randomUUID());
  const [error,setError]=useState<string|null>(null);
  const [ocupado,setOcupado]=useState(false);
  async function guardar(e:FormEvent){
    e.preventDefault();setOcupado(true);setError(null);
    try{
      const valor=Number(monto);
      if(!Number.isFinite(valor)||valor<=0||valor>Number(c.pendiente))throw new Error("El abono debe estar entre cero y el saldo pendiente.");
      datosDe(await supabase.rpc("pagar_compromiso",{p_compromiso_id:c.id,p_solicitud_id:solicitud,p_monto:valor,p_fecha:fechaPago,p_cuenta_dinero_id:cuenta}));
      avisar("Abono registrado en gastos y caja.");onListo();
    }catch(e){setError(mensajeError(e));}finally{setOcupado(false);}
  }
  return <form onSubmit={guardar} className="space-y-3">
    <p className="font-medium">{c.descripcion}</p><p className="text-sm">Pendiente: {pesos(c.pendiente)}</p>
    <Aviso>Registra aquí solo un pago que ya realizaste. Esto guarda el gasto en Propertia; no transfiere dinero al proveedor.</Aviso>
    {error&&<Aviso tipo="error">{error}</Aviso>}
    <Campo etiqueta="Abono (COP)"><input className="campo" required type="number" min="0.01" max={c.pendiente} step="0.01" value={monto} onChange={e=>setMonto(e.target.value)} /></Campo>
    <Campo etiqueta="Fecha del pago"><input className="campo" required type="date" max={hoyISO()} value={fechaPago} onChange={e=>setFecha(e.target.value)} /></Campo>
    <Campo etiqueta="Caja o banco de salida"><select className="campo" required value={cuenta} onChange={e=>setCuenta(e.target.value)}><option value="">Elige una cuenta</option>{catalogos.cuentasDinero.filter(d=>d.activa).map(d=><option key={d.id} value={d.id}>{d.nombre}</option>)}</select></Campo>
    <button className="btn btn-primario" disabled={ocupado}>{ocupado?"Registrando…":"Registrar abono"}</button>
  </form>;
}

interface MesGestion {mes:string;ingresos:number;gastos:number;utilidad:number;entradas:number;salidas:number;flujo_neto:number;}
function Comparativo(){
  const hoy=hoyISO();const [desde,setDesde]=useState(sumarMeses(inicioMes(hoy),-5));const [hasta,setHasta]=useState(finMes(hoy));
  const q=useConsulta(async()=>{
    if(!desde||!hasta||hasta<desde)throw new Error("Elige un rango de fechas válido.");
    return datosDe(await supabase.rpc("gestion_mensual",{p_desde:desde,p_hasta:hasta})) as MesGestion[];
  },[desde,hasta]);
  const sum=(key:keyof Omit<MesGestion,"mes">)=>(q.datos??[]).reduce((s,m)=>s+Number(m[key]),0);
  return <div className="space-y-5">
    <div className="flex flex-wrap gap-3"><Campo etiqueta="Desde"><input className="campo" type="date" value={desde} onChange={e=>setDesde(e.target.value)} /></Campo><Campo etiqueta="Hasta"><input className="campo" type="date" value={hasta} onChange={e=>setHasta(e.target.value)} /></Campo></div>
    <Aviso>La utilidad corresponde a ingresos y gastos contabilizados. El flujo muestra entradas y salidas reales de caja y bancos; las transferencias internas se excluyen. Los compromisos sin pagar todavía no forman parte de estas cifras.</Aviso>
    {q.error&&<Aviso tipo="error">{q.error}</Aviso>}
    {q.cargando?<Cargando />:q.datos&&!q.error&&<>
      <div className="grid gap-3 sm:grid-cols-3"><Cifra etiqueta="Ingresos contabilizados" valor={sum("ingresos")} /><Cifra etiqueta="Utilidad del periodo" valor={sum("utilidad")} /><Cifra etiqueta="Flujo neto de caja" valor={sum("flujo_neto")} /></div>
      <Seccion titulo="Evolución mensual · toda la empresa" acciones={<button className="text-sm text-puerta underline" onClick={()=>descargarCSV("gestion-mensual.csv",q.datos!.map(m=>({...m})))}>Descargar CSV</button>}>
        <div className="overflow-x-auto"><table className="tabla"><thead><tr><th>Mes</th><th className="num">Ingresos</th><th className="num">Costos y gastos</th><th className="num">Utilidad</th><th className="num">Margen</th><th className="num">Entradas de caja</th><th className="num">Salidas de caja</th><th className="num">Flujo neto</th></tr></thead><tbody>
          {q.datos.map(m=><tr key={m.mes}><td className="whitespace-nowrap">{nombreMes(m.mes)}</td><td className="num">{pesos(m.ingresos)}</td><td className="num">{pesos(m.gastos)}</td><td className="num"><Monto valor={m.utilidad} signo /></td><td className="num">{Number(m.ingresos)>0?(Number(m.utilidad)/Number(m.ingresos)*100).toFixed(1)+"%":"—"}</td><td className="num">{pesos(m.entradas)}</td><td className="num">{pesos(m.salidas)}</td><td className="num"><Monto valor={m.flujo_neto} signo /></td></tr>)}
        </tbody></table></div>
      </Seccion>
      <p className="text-sm text-gris">Los meses sin registros aparecen en cero. Los periodos inicial y final respetan las fechas seleccionadas. Revisa <Link to="/reportes" className="text-puerta underline">Estados financieros → Por casa</Link> para comparar propiedades.</p>
    </>}
  </div>;
}
