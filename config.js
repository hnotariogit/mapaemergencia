// ============================================================
//  CONFIGURACIÓN — es el único archivo que tenés que editar
// ============================================================
//
//  Mientras SUPABASE_URL esté vacío, la app funciona en MODO PRUEBA:
//  los reportes se guardan solo en tu navegador y nadie más los ve.
//
//  Para activarla de verdad: pegá acá los datos de tu proyecto de Supabase
//  (Project Settings → API) y volvé a subir la carpeta.

window.CONFIG = {
  SUPABASE_URL: "https://izuvvevagwnwplcvwbpm.supabase.co",
  // clave publicable "sb_publishable_…" o la vieja "anon" (es pública por diseño; la seguridad está en las reglas de supabase.sql)
  SUPABASE_ANON_KEY: "sb_publishable_6NimzHqqD9AxS3Vj5ZPWsg__ZvP0O95",

  // Aviso manual arriba del mapa (dejá "" para no mostrar nada). Ej: "ANDE informa: 60% repuesto en zona sur"
  AVISO: "",

  // Modo liviano: en vez del canal "en vivo" de Supabase (pesado con miles de personas),
  // cada navegador pide solo los reportes nuevos cada POLL_SEGUNDOS. Recomendado con mucho tráfico.
  TIEMPO_REAL: false,
  POLL_SEGUNDOS: 90,

  // Mínimo de reportes para pintar un barrio (con menos queda en gris)
  MIN_REPORTES: 3,

  // Inicio del corte general (para "¿desde cuándo estás sin luz?" y el contador)
  CORTE_INICIO: "2026-12-08T21:00:00-03:00",
  CORTE_ETIQUETA: "el martes 21 h",

  // Pregunta opcional "¿Hay un árbol caído en tu cuadra?" en el reporte
  PREGUNTA_ARBOL: true,    // requiere supabase-parche-4.sql
  // Foto opcional del árbol (requiere también supabase-parche-5.sql)
  FOTOS_ARBOL: true,       // requiere supabase-parche-5.sql
  // "¿Dónde está el árbol?": en mi cuadra / en otro lugar (requiere supabase-parche-6.sql)
  UBICACION_ARBOL: true,
  // contador anónimo de visitas (requiere supabase-parche-7.sql)
  CONTAR_VISITAS: true,

  // Puntos de ayuda (locales con internet, carga, agua…). false = oculto
  PUNTOS_AYUDA: true,

  // Operadoras que se pueden elegir
  OPERADORAS: ["Tigo", "Personal", "Claro"],
  // Colores de cada operadora (solo identidad; la calidad de señal usa el semáforo)
  OPERADORA_COLOR: { Tigo: "#0033a0", Personal: "#6b2c91", Claro: "#da291c" },

  // Texto que se comparte por WhatsApp
  // Link oficial del sitio (el que se comparte) y repositorio público del código
  SITIO_URL: "https://hnotariogit.github.io/mapaemergencia",
  REPO_URL: "https://github.com/hnotariogit/mapaemergencia",
  // Novedades: en Info se muestran las 2 primeras. La lista completa está en CHANGELOG.md
  NOVEDADES: [
    { fecha: "12/12", texto: "Sumamos el área metropolitana: más de 4 de cada 10 reportes llegaban de fuera de Asunción. Ya se ven los barrios de Lambaré, Fernando de la Mora, Villa Elisa, Luque, San Lorenzo, Ñemby, Mariano Roque Alonso, San Antonio y Capiatá." },
    { fecha: "12/12", texto: "Árboles caídos: ahora se cuentan los confirmados por 2 o más vecinos. El mapa carga más liviano." }
  ],

  TEXTO_COMPARTIR: "Reportá si tenés luz, agua y señal en tu barrio. Mapa colaborativo del Gran Asunción (iniciativa ciudadana):",

  // WhatsApp de la Municipalidad para árboles caídos (botón en Info: marca el lugar y abre WhatsApp con la ubicación)
  ARBOLES_WA: "595985853144",

  // Info útil — editá libremente. tel: número para llamar · wa: número de WhatsApp · url: enlace
  // Números de la Municipalidad confirmados como oficiales el 11/12/2026. Revisá y actualizá a medida que las autoridades informen.
  // Fecha en que se verificaron los teléfonos de INFO (se muestra al pie de Info; "" para ocultarla)
  INFO_VERIFICADO: "11/12/2026",
  INFO: [
    { titulo: "Emergencias", items: [
      { nombre: "Emergencias (policía, bomberos, ambulancia)", tel: "911" },
      { nombre: "Bomberos Voluntarios", tel: "132" }
    ]},
    { titulo: "Luz — ANDE", items: [
      { nombre: "Reclamo por falta de energía", tel: "160", detalle: "Opción 1" },
      { nombre: "WhatsApp de ANDE (asistente «Luz»)", wa: "595962160160", detalle: "0962 160 160 · reclamos sin llamar" },
      { nombre: "Cables caídos", detalle: "No te acerques ni los toques. Llamá al 160." }
    ]},
    { titulo: "Agua — ESSAP", items: [
      { nombre: "Reclamos por app o portal web", url: "https://www.essap.com.py", detalle: "essap.com.py" }
    ]},
    { titulo: "Municipalidad de Asunción", items: [
      { nombre: "Atención ciudadana", wa: "595216273512", detalle: "WhatsApp 021 627 3512" },
      { nombre: "Atención ciudadana (llamadas)", tel: "0216273211", detalle: "021 627 3211" },
      { nombre: "Atención ciudadana (llamadas)", tel: "0216273510", detalle: "021 627 3510" }
    ]}
  ]
};
