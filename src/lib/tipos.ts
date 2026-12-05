export type Rol = "admin" | "contador" | "operador";

export interface Miembro {
  user_id: string;
  nombre: string;
  rol: Rol;
  activo: boolean;
}

export interface Cuenta {
  id: string;
  codigo: string;
  nombre: string;
  clase: number;
  naturaleza: "debito" | "credito";
  acepta_movimientos: boolean;
  activa: boolean;
}

export interface CentroCosto {
  id: string;
  nombre: string;
  tipo: "propiedad" | "tours" | "administracion" | "otro";
  activo: boolean;
}

export interface Propiedad {
  id: string;
  nombre: string;
  habitaciones: number | null;
  camas: number | null;
  capacidad: number | null;
  beds24_property_id: number | null;
  beds24_room_id: number | null;
  hospitable_property_id: string | null;
  centro_costo_id: string | null;
  activa: boolean;
}

export interface CuentaDinero {
  id: string;
  nombre: string;
  tipo: "caja" | "banco" | "billetera";
  cuenta_id: string;
  activa: boolean;
}

export interface Tercero {
  id: string;
  nombre: string;
  tipo: string;
  tipo_documento: string | null;
  numero_documento: string | null;
  obligado_facturar: boolean;
  canal: string | null;
  telefono: string | null;
  email: string | null;
  activo: boolean;
}

export interface Reserva {
  id: string;
  propiedad_id: string | null;
  beds24_id: number | null;
  hospitable_id: string | null;
  codigo_plataforma: string | null;
  canal: string;
  estado: string;
  huesped: string | null;
  email: string | null;
  telefono: string | null;
  check_in: string;
  check_out: string;
  noches: number;
  adultos: number | null;
  ninos: number | null;
  total: number;
  comision: number;
  moneda: string;
  notas: string | null;
  asiento_id: string | null;
  asiento_reversa_id: string | null;
  sincronizado_en: string | null;
  fecha_reserva: string | null; // día en que se hizo la reserva: define la TRM
  trm: number | null; // tasa usada al contabilizar (1 para pesos)
  neto_cop: number | null; // cuenta por cobrar en pesos que dejó el asiento
  cobro_movimiento_id: string | null;
}

export interface Movimiento {
  id: string;
  tipo: "ingreso" | "gasto" | "transferencia" | "cobro";
  fecha: string;
  monto: number;
  cuenta_dinero_id: string;
  cuenta_dinero_destino_id: string | null;
  cuenta_id: string | null;
  centro_costo_id: string | null;
  tercero_id: string | null;
  descripcion: string;
  soporte_url: string | null;
  numero_documento: string | null;
  requiere_documento_soporte: boolean;
  anulado: boolean;
  motivo_anulacion: string | null;
  creado_en: string;
}

export interface SaldoCuenta {
  cuenta_id: string;
  codigo: string;
  nombre: string;
  clase: number;
  debitos: number;
  creditos: number;
  saldo: number;
}
