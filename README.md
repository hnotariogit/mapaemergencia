> **Copia (fork) de [guidoboselli/mapaemergencia](https://github.com/guidoboselli/mapaemergencia)**, licencia MIT, código de Guido Boselli. No es el sitio oficial mapaemergencia.org.
> Esta copia corre en **modo prueba** (sin base de datos): los reportes quedan solo en el navegador. Para activarla, ver TECNICO.md → Instalar desde cero, con un proyecto de Supabase propio.
> El resto de este README es el original: las cifras y los enlaces son del sitio oficial.

# Mapa de emergencia · Gran Asunción

**👉 https://mapaemergencia.org**

Un mapa para saber, entre todos, qué barrios de Asunción y del Gran Asunción siguen sin luz, sin agua o sin señal. Cada vecino cuenta cómo está en su casa y el mapa arma una foto en tiempo real de la ciudad: qué barrios están peor, cuáles se van recuperando y cuánta gente sigue esperando.

Es una **iniciativa ciudadana**: no es un sitio oficial, no tiene fines de lucro y todo lo que hay acá, el código y los datos, es abierto.

Al 12 de diciembre de 2026, más de **25.000 vecinos** habían enviado unos **35.000 reportes**, con picos de más de **1.100 personas** conectadas al mismo tiempo. Las cifras actualizadas están en el [informe en vivo](https://mapaemergencia.org/informe.html), y los cambios del sitio en [CHANGELOG.md](CHANGELOG.md).

Cubre Asunción y 9 ciudades vecinas: Lambaré, Fernando de la Mora, Villa Elisa, Luque, San Lorenzo, Ñemby, Mariano Roque Alonso, San Antonio y Capiatá.

---

## Cómo se usa

1. Entrá a **mapaemergencia.org** desde el celular.
2. Tocá **Reportar**, marcá dónde estás y contá si tenés **luz**, **agua** y **señal**. Tarda menos de un minuto y no hace falta registrarse.
3. Cuando algo cambie, por ejemplo que volvió la luz, tocá **Actualizar** y avisalo con un toque. Si tus vecinos reportan cambios, la app te va a preguntar si a vos también te pasó.

Cada barrio se pinta como un semáforo:

- 🔴 **Rojo:** la mayoría de los vecinos no tiene los servicios.
- 🟡 **Amarillo:** situación complicada o mezclada.
- 🟢 **Verde:** la mayoría está bien.
- ⚪ **Gris:** todavía hay pocos reportes. ¡Sumá el tuyo!

Arriba del mapa elegís qué ver: **Barrios** (el semáforo), **Puntos** (cada reporte), **Árboles** y **Ayuda**. Abajo, en **Resumen**, están las cifras de la ciudad, la **evolución** hora por hora, los barrios más críticos y el **progreso**: cuántos vecinos avisaron que volvió la luz o el agua.

El **[informe en vivo](https://mapaemergencia.org/informe.html)** junta todo en una página para compartir con prensa o autoridades: cifras, evolución, rankings de barrios y uso del sitio. Se actualiza solo.

Si ves un **árbol caído**, marcalo en el mismo reporte con su nivel de urgencia, dónde está (en tu cuadra o en otro lugar) y, si querés, una foto. Y si tenés un local con luz, internet o agua para compartir, cargalo en **Ayuda → Quiero ayudar**.

> ⚠️ **Esto no es un servicio de emergencias.** Reportar acá no avisa a nadie. Ante una emergencia, llamá al **911**. Para reclamos de luz, ANDE atiende en el **160**.

## Los datos son de todos

Los reportes son **anónimos**: no pedimos nombre ni teléfono, y la ubicación se guarda aproximada. Para saber cuánta gente usa el mapa contamos visitas con un identificador aleatorio, sin cookies de terceros ni IP. Se publican como **datos abiertos** (licencia CC BY 4.0) para que cualquiera pueda usarlos: vecinos, periodistas, investigadores, ANDE, ESSAP o la Municipalidad.

Desde el mapa, en **Resumen → Datos abiertos**, se descargan en planillas (CSV, se abren en Excel) o en formato de mapa (GeoJSON, para QGIS). También hay una API pública: los detalles están en [TECNICO.md](TECNICO.md).

Son reportes de vecinos, **sin verificar**. Sirven para ver tendencias y ayudar a priorizar, no reemplazan la información oficial.

## Cómo ayudar

- **Reportá y compartí el link** en el grupo de WhatsApp de tu barrio. Un barrio necesita al menos 3 reportes para tomar color.
- **Actualizá tu estado** cuando algo cambie: así sabemos cómo avanza la reposición.
- **¿Sabés programar?** El código es libre (MIT). Proponé mejoras con un *issue* o un *pull request*. Empezá por [TECNICO.md](TECNICO.md).
- **¿Querés hacerlo en otra ciudad?** Está pensado para copiarse: [TECNICO.md](TECNICO.md) explica cómo armarlo en una tarde.

## Contacto

Desarrollado por [Guido Boselli](https://www.linkedin.com/in/guidoboselli/), con los reportes de miles de vecinos de Asunción.

¿Viste un error o tenés una sugerencia? Escribinos en [Issues](https://github.com/guidoboselli/mapaemergencia/issues).
