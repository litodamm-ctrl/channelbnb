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
  noches_cerradas_hospitable: string[]; // noches que Propertia cerró en Hospitable (reservas registradas a mano)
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

// Mensajería con huéspedes
export interface Conversacion {
  reserva_id: string;
  huesped: string | null;
  propiedad_id: string | null;
  propiedad: string | null;
  canal: string;
  estado: string;
  check_in: string;
  check_out: string;
  ultimo_cuerpo: string | null;
  ultimo_remitente: "huesped" | "anfitrion";
  ultimo_en: string;
  no_leidos: number;
  borrador_pendiente: boolean;
  archivada: boolean;
  destacada: boolean;
  ultimo_cuerpo_es?: string | null; // vista previa traducida al español, si ya se tradujo
}

export interface Mensaje {
  id: string;
  reserva_id: string;
  remitente: "huesped" | "anfitrion";
  origen: string | null;
  autor: string | null;
  cuerpo: string;
  adjuntos: { type?: string; url?: string }[];
  enviado_en: string;
  idioma: string | null; // idioma original detectado al traducir
  texto_es: string | null; // traducción al español (null si ya está en español o falta traducir)
  traducido_en: string | null;
}

export interface Borrador {
  id: string;
  reserva_id: string;
  texto: string;
  origen: "ia" | "plantilla";
  modelo: string | null;
  estado: "pendiente" | "enviado" | "descartado";
  creado_en: string;
}

export interface Guia {
  propiedad_id: string;
  direccion: string | null;
  como_llegar: string | null;
  acceso: string | null;
  wifi_red: string | null;
  wifi_clave: string | null;
  hora_check_in: string | null;
  hora_check_out: string | null;
  parqueo: string | null;
  reglas: string | null;
  casa_info: string | null;
  recomendaciones: string | null;
  emergencias: string | null;
  notas_agente: string | null;
}

export interface Plantilla {
  id: string;
  titulo: string;
  cuerpo: string;
  categoria: string | null;
  orden: number;
  activa: boolean;
}

export interface Automatizacion {
  id: string;
  nombre: string;
  momento: "al_confirmar" | "antes_llegada" | "dia_llegada" | "despues_llegada" | "antes_salida" | "dia_salida" | "despues_salida";
  dias: number;
  hora: string;
  cuerpo: string;
  cuerpo_es: string | null;
  canales: string[] | null;
  propiedades: string[] | null;
  activa: boolean;
  origen: string | null;
}

// Noche cuya estadía mínima Propertia bajó en Hospitable para que un hueco se pueda reservar
export interface HuecoAjuste {
  id: string;
  propiedad_id: string;
  fecha: string;
  min_original: number;
  min_nuevo: number;
  hueco_desde: string;
  hueco_noches: number;
  estado: "aplicado" | "no_aplicado" | "restaurado" | "cambiado_afuera";
  detalle: string | null;
  ajustado_en: string;
  actualizado_en: string;
}

// Reseña que el anfitrión deja al huésped de Airbnb (reglas copiadas de Hospitable)
export interface ReglaResena {
  id: string;
  nombre: string;
  cuerpo: string;
  dias: number;
  hora: string;
  calificacion: number;
  propiedades: string[] | null;
  activa: boolean;
  orden: number;
  origen: string | null;
}

export interface Resena {
  id: string;
  hospitable_id: string;
  propiedad_id: string | null;
  reserva_id: string | null;
  plataforma: string | null;
  huesped: string | null;
  calificacion: number | null;
  publica: string | null;
  privada: string | null;
  respuesta: string | null;
  respondida_en: string | null;
  publicada_en: string | null;
  puede_responder: boolean;
  borrador: string | null;
}

// Calendario y precios
export interface Tarifa {
  propiedad_id: string;
  fecha: string;
  precio: number | null;
  moneda: string | null;
  disponible: boolean;
  motivo: string | null;
  reserva_externa: string | null;
  min_noches: number | null;
  cerrado_llegada: boolean;
  cerrado_salida: boolean;
}

export interface PrecioCasa {
  propiedad_id: string;
  base: number;
  moneda: string;
  minimo: number | null;
  maximo: number | null;
  fin_semana_pct: number;
  temporadas: { nombre: string; desde: string; hasta: string; pct: number }[];
  ultima_hora: { dias?: number; pct?: number };
  estadia_larga: { noches?: number; pct?: number };
  dias_semana?: Record<string, number>; // "0" = domingo … "6" = sábado, % sobre la base
  anticipacion?: { hasta_dias: number; pct: number }[];
  ocupacion?: { objetivo?: number; ventana?: number; max_pct?: number; dentro_de_dias?: number };
  redondeo?: number;
  calibrado_en?: string | null;
  calibracion?: { error_mediano_pct?: number; muestras?: number } | null;
}

// Una noche de bnb.comparar_precios: precio publicado hoy frente al que calcula Propertia
export interface ComparacionPrecio {
  fecha: string;
  actual: number | null;
  sugerido: number | null;
  diferencia_pct: number | null;
  disponible: boolean;
  min_noches: number | null;
  detalle: Record<string, unknown> | null;
}
