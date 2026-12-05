import test from "node:test";
import assert from "node:assert/strict";
import { estadoCompromiso, resumenAgenda, type Compromiso } from "../src/lib/administracion.ts";
const base:Compromiso={id:"1",descripcion:"Arriendo",vencimiento:"2026-12-01",monto:1000,pagado:250,pendiente:750,cuenta_id:"c",centro_costo_id:null,tercero_id:null,numero_documento:null,cancelado:false};
test("El saldo pendiente incluye vencidos y abonos, excluye pagados y cancelados",()=>{
 const r=resumenAgenda([base,{...base,id:"2",cancelado:true},{...base,id:"3",pagado:1000,pendiente:0},{...base,id:"4",vencimiento:"2027-02-01",pendiente:200}], "2026-12-05","2027-01-04");
 assert.deepEqual(r,{total:950,vencido:750,hastaLimite:750});
});
test("Vencimiento hoy no está vencido; un abono conserva el estado parcial",()=>{
 assert.equal(estadoCompromiso(base,"2026-12-01"),"Parcial");
 assert.equal(estadoCompromiso(base,"2026-12-05"),"Parcial · vencido");
 assert.equal(estadoCompromiso({...base,pendiente:0},"2026-12-05"),"Pagado");
});
