# Guía técnica

Todo lo necesario para entender, mejorar o replicar el mapa en otra ciudad. Para la presentación general, ver el [README](README.md).

## Cómo está armado

| Parte | Servicio | Costo aproximado |
|---|---|---|
| Página | Archivos estáticos (HTML + JS, sin frameworks) en Cloudflare, con dominio propio. También funciona en Netlify o GitHub Pages | Gratis (dominio ~10 USD/año) |
| Base de datos | Supabase (Postgres), región São Paulo | Gratis para empezar; con tráfico alto, plan Pro (25 USD/mes por organización + ~10 a 15 USD por proyecto) |
| Mapa base | OpenStreetMap, con respaldo de OSM Humanitario (HOT) | Gratis |
| Barrios | 68 de Asunción y 221 de 9 ciudades de Central, del INE (Censo 2022), simplificados | — |

### Archivos

- `index.html` y `app.js`: la app completa.
- `config.js`: lo único que hay que editar (claves, textos, teléfonos, operadoras, hora del corte, avisos).
- `barrios.js`: barrios de Asunción y del Gran Asunción (213 KB, 43 KB comprimido), con propiedades `id` (código INE), `nombre`, `ciudad`, `pob` y `viv` (población y viviendas, solo para Asunción). Para otra ciudad, reemplazalo por sus polígonos.
- `ciudades.js`: límites de las ciudades, que se dibujan con línea marcada y nombre.
- `CHANGELOG.md`: registro de cambios. Las dos últimas novedades se muestran en Info (`NOVEDADES` en `config.js`).
- `informe.html`: informe público en vivo (cifras, evolución, rankings y uso del sitio).
- `terminos.html`: términos y privacidad.
- `supabase.sql`: base de datos (tablas, permisos, antiabuso y vistas). Los `supabase-parche-5.sql` a `supabase-parche-9.sql` suman fotos, ubicación del árbol, visitas, informe en vivo y cachés: en una instalación nueva se corren después, en orden.
- `reporte-maestro.sql`, `visitas.sql`, `diagnostico.sql`, `cifras-prensa.sql`: consultas de solo lectura para sacar cifras y revisar el rendimiento desde el SQL Editor.
- `_headers`: caché del navegador en Cloudflare.
- `vendor/`: Leaflet 1.9.4 y supabase-js 2.45.4, incluidos para no depender de otros servidores.
- Íconos y `og.png`: favicon y vista previa al compartir.

## Probar sin instalar nada

Abrí `index.html` con doble clic. Con `SUPABASE_URL` vacío arranca en **modo prueba**: los reportes quedan solo en ese navegador. "Datos de ejemplo" carga datos inventados y "Ver aviso" muestra el aviso de cambios.

## Instalar desde cero (~30 min)

1. **Supabase:** creá un proyecto en São Paulo. En **SQL Editor**, pegá todo `supabase.sql` y tocá **Run**. Después corré, en orden, `supabase-parche-5.sql` a `supabase-parche-11.sql`. Los parches 8 y 9 usan pg_cron, que Supabase trae incluido.
2. **Claves:** en **Project Settings → API Keys**, copiá la *Project URL* y la clave **anon** (legacy, empieza con `eyJ…`) en `config.js`. La clave anon es pública por diseño: la seguridad está en las reglas de `supabase.sql`.
3. **Publicar:** en Cloudflare, **Workers & Pages → Create application → Upload your static files**, y arrastrá la carpeta. Conectá tu dominio en **Settings → Domains & Routes → Custom domain**.
4. **Ajustar** en `config.js`: hora de inicio del corte, teléfonos útiles, operadoras, colores y enlace al repo.

## Datos abiertos y API

Descargas desde la app (Resumen → Datos abiertos): resumen por barrio (CSV/GeoJSON), todos los reportes (CSV/GeoJSON) y cambios de estado de las últimas 24 h (CSV). Los CSV usan `;` y UTF-8, para Excel en español.

API REST (Power BI, Python, R, Excel → Datos → Desde web), con el encabezado `apikey: <SUPABASE_ANON_KEY de config.js>`:

```
GET https://whllvpsufbhwyethggkf.supabase.co/rest/v1/reportes?select=id,created_at,device_id,lat,lng,barrio_id,luz,agua,senal,senal_nivel,operadora,sin_luz_desde,recorte,arbol,arbol_lat,arbol_lng,foto&order=created_at.desc
GET https://whllvpsufbhwyethggkf.supabase.co/rest/v1/ultimos?select=*
GET https://whllvpsufbhwyethggkf.supabase.co/rest/v1/cambios?select=*
GET https://whllvpsufbhwyethggkf.supabase.co/rest/v1/estadisticas
POST https://whllvpsufbhwyethggkf.supabase.co/rest/v1/rpc/informe     (cuerpo: {})
```

`rpc/informe` devuelve en JSON todo lo que muestra el informe en vivo: totales, porcentajes, árboles por urgencia, series por hora, rankings de barrios y uso del sitio. Se recalcula cada 5 min.

En `reportes`, pedí las columnas por nombre: `select=*` falla porque incluye la columna privada de comentarios. Admite filtros (`&barrio_id=eq.0000067`, `&created_at=gte.2026-12-11T00:00:00Z`) y devuelve 1000 filas por pedido. Para más, usá el encabezado `Range: 1000-1999`.

**Campos de `reportes`:** `created_at` (UTC), `lat` y `lng` (redondeados a ~100 m), `barrio_id` (código INE), `luz`, `agua`, `senal` (tiene algo de señal), `senal_nivel` (0 sin · 1 va y viene · 2 buena), `operadora`, `sin_luz_desde` (inicio del corte general, si sigue sin luz desde entonces), `recorte` (volvió la luz y se cortó otra vez), `arbol` (árbol caído en la cuadra: 0 no hay · 1 en la vereda · 2 ocupa un carril · 3 corta todo el paso · 4 sobre cables), `arbol_lat` / `arbol_lng` (dónde está el árbol, si el vecino lo marcó fuera de su cuadra; ~10 m), `foto` (ruta de la foto opcional del árbol en el bucket público `arboles` de Supabase Storage) y `device_id` (identificador aleatorio del navegador). Los comentarios **no son públicos**.

**`evolucion`:** por hora (48 h), cantidad de reportes y cuántos dicen sin luz o sin agua. **`ultimos`:** el último reporte de cada dispositivo en 24 h. **`cambios`:** transiciones entre reportes del mismo dispositivo (volvió o se cortó la luz y el agua; mejoró o empeoró la señal), de las últimas 48 h.

## Cómo se calcula el semáforo

- Cuenta solo el **último reporte de cada dispositivo** dentro del período elegido: 30 min, 1 h, 2 h (por defecto), 3 h, 6 h, 12 h o 24 h.
- Problemas de señal = (sin señal + ½ × va y viene) / reportes.
- Índice crítico = 50% × sin luz + 35% × sin agua + 15% × problemas de señal.
- Umbrales: 60% o más es rojo, de 30% a 59% es amarillo, menos de 30% es verde. Con menos de 3 reportes, el barrio queda gris.

## Privacidad y antiabuso

- Sin registro, sin nombre ni teléfono. La ubicación se redondea en la base y la hora la pone el servidor.
- Comentarios privados: solo los ven los organizadores.
- Límite de 1 reporte por minuto por dispositivo (la app encola los toques rápidos) y un freno general si entran más de 400 reportes por minuto.
- Desde la web nadie puede editar ni borrar. La moderación se hace en Supabase → Table Editor.

## Lecciones de escala (aprendidas en vivo)

Con unas 2000 personas en una tarde, la base se cayó. Lo que lo resolvió:

- **No usar el canal "en tiempo real" de Supabase con miles de usuarios.** Por cada reporte que entra, la base hace un chequeo por cada persona conectada. La app usa **modo liviano** (`TIEMPO_REAL: false`): cada navegador pide solo los reportes nuevos una vez por minuto.
- **No quedarse en la máquina más chica:** un proyecto que viene del plan gratis queda en Nano. Para este tráfico conviene, como mínimo, Small.
- **Aviso automático** si la base no responde, con reintentos escalonados para no golpearla todos a la vez al volver.
- Cada visita pide solo el período que está mirando (mínimo 3 h), no las 24 h completas.
- La página (archivos estáticos en Cloudflare) nunca fue el problema: las visitas a archivos estáticos son gratis e ilimitadas.

## Contribuir

No hay que compilar nada: son archivos planos. Abrí un *issue* o mandá un *pull request*. Si cambiás la base, actualizá `supabase.sql` y agregá un `supabase-parche-N.sql` para quienes ya la tienen instalada.

Licencias: código MIT · datos CC BY 4.0 · barrios INE, Censo 2022 · mapa © OpenStreetMap.

## Contador de visitas (parche 7)
Tabla `visitas`, privada: la página solo puede insertar, nadie puede leerla por la API. Cada vez que se abre el mapa se guarda un registro `inicio` con el identificador aleatorio del navegador, un id de pestaña y si es la primera visita. Mientras el mapa está en pantalla, se suma un `ping` cada 5 min. No guarda IP ni ubicación. Un freno limita a 3 registros por minuto por navegador. Las cifras se sacan con `visitas.sql`. Para apagarlo: `CONTAR_VISITAS: false` en `config.js`.

## Informe en vivo y caché (parche 8)
- `informe.html`: página pública con cifras, evolución por hora, rankings de barrios y uso del sitio. Pide `rpc/informe` y se actualiza cada 5 min.
- La base calcula todo en `informe_calcular()` y guarda el resultado en `informe_cache`. Un reloj interno (pg_cron, cada 5 min) lo recalcula; si el reloj fallara, se recalcula al pedirlo cuando la copia tiene más de 20 min. La página nunca dispara el cálculo pesado.
- Los contadores de la barra superior del mapa salen de `rpc/estadisticas_rapidas` (la misma copia). Si el parche 8 no está, la app vuelve sola a la vista `estadisticas`.
- La consulta de reportes nuevos usa un intervalo con variación al azar y se espacia sola, hasta 5 min, si la base responde lento o con error.
- `_headers`: caché del navegador de un año para `vendor/`, un día para `barrios.js` y una semana para imágenes. HTML y JS se revisan en cada visita.

## Optimización día 2 (parche 9)
Según `pg_stat_statements` del primer día, el 80% del tiempo de la base se iba en la vista `ultimos`: la carga inicial pedía tandas de 1.000 filas y en cada tanda la vista recalculaba el último reporte de todos los vecinos de las últimas 24 h, a unos 116 ms por tanda.
- Ahora la carga inicial lee la tabla `reportes` por su índice de fecha y el navegador se queda con el último reporte de cada vecino. El resultado es el mismo.
- `cambios` (8%) se sirve desde `cambios_cache` vía `rpc/cambios_rapidos`, que pg_cron recalcula cada 2 min. Si el parche no está, la app usa la vista como antes.
- La vista `ultimos` sigue disponible para la API pública.
- El informe muestra como cifra principal de árboles las zonas de ~100 m donde 2 o más vecinos distintos reportaron un árbol (`arboles.confirmados` y `arboles.conf_urg` en `rpc/informe`). El conteo bruto de reportes vigentes queda como dato secundario, porque la pregunta del árbol es obligatoria y repite árboles. Para ver todas las variantes: `arboles-conservador.sql`.
- Parche 10: en todo el sitio los árboles se cuentan igual, como puntos confirmados. Eso incluye las barras por urgencia (`arboles.conf_niv`, cada punto en su nivel más urgente), el ranking de barrios del informe, el Resumen, la lista y los recuadros de barrio del mapa, y el total de la ciudad en `stats.arb_conf`. El mapa sigue mostrando también los puntos con un solo reporte.

## Gran Asunción (parche 11)
- Códigos de barrio del INE: Asunción `00` + 5 dígitos; Central `11` + distrito + área + barrio (8 dígitos). El parche 11 habilita los dos formatos en `reportes` y `puntos`.
- Los reportes viejos de esas ciudades se guardaron sin barrio. El mapa los ubica al cargarlos, con un índice por zonas de ~1 km, sin tocar la base. Los rankings del informe en vivo siguen usando el barrio guardado en la base, así que esos reportes viejos todavía no entran en ellos.
- Rendimiento medido con 30 mil reportes y el procesador del celular simulado 4 veces más lento: carga en 2,1 s y repinta en ~75 ms. Para lograrlo, la lista de barrios se arma solo al abrirla y los nombres de barrio se crean solo con zoom 14 o más, para los barrios que están en pantalla.
