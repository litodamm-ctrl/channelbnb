export interface Compromiso {
  id: string; descripcion: string; vencimiento: string; monto: number;
  pagado: number; pendiente: number; cuenta_id: string; centro_costo_id: string | null;
  tercero_id: string | null; numero_documento: string | null; cancelado: boolean;
}

export function estadoCompromiso(c: Compromiso, hoy: string): string {
  if (c.cancelado) return "Cancelado";
  if (Number(c.pendiente) <= 0) return "Pagado";
  if (c.vencimiento < hoy) return Number(c.pagado) > 0 ? "Parcial · vencido" : "Vencido";
  return Number(c.pagado) > 0 ? "Parcial" : "Pendiente";
}

export function resumenAgenda(filas: Compromiso[], hoy: string, limite: string) {
  const pendientes = filas.filter(c => !c.cancelado && Number(c.pendiente) > 0);
  const suma = (cs: Compromiso[]) => cs.reduce((s,c) => s + Number(c.pendiente), 0);
  return {
    total: suma(pendientes),
    vencido: suma(pendientes.filter(c => c.vencimiento < hoy)),
    hastaLimite: suma(pendientes.filter(c => c.vencimiento <= limite)),
  };
}
