# Lista del día del evento

> Borrador (paso 6.3). El lector de entradas está en inglés; los nombres entre comillas son los que ves en pantalla.
> **Sin probar en teléfonos reales:** el paso 6.2 (prueba de campo en iPhone y Android) fue salteado. Hacé el ensayo del punto 2 con los teléfonos que vas a usar de verdad.

Una regla para todo el día: **el lector no se puede abrir por primera vez sin señal.** Todo lo de "antes" se hace con internet.

## 1. Dos o tres días antes

- [ ] Los datos bancarios del evento están bien (hacé una transferencia de prueba si podés).
- [ ] Cada persona de puerta tiene **su propia** invitación con el rol Puerta, y la aceptó con su propio email.
- [ ] Cada persona de puerta está **asignada a este evento**, con su puerta: pestaña Ajustes del evento → **Personal de puerta**. Sin eso, el evento no le aparece en el lector.
- [ ] Decidiste cuántas puertas hay y qué teléfono va en cada una. **Un teléfono por puerta.**
- [ ] Si hay tipos de entrada distintos (General, VIP), pensá si conviene una puerta por tipo.
- [ ] Hay al menos un teléfono con datos móviles por puerta, o un punto de acceso compartido, para sincronizar durante la noche.
- [ ] Cargadores y baterías externas. Leer con la cámara gasta mucha batería.
- [ ] Definiste quién es el supervisor de puerta (titular o administrador): es quien puede deshacer una admisión.

## 2. Ensayo (el día anterior, con los teléfonos reales)

En cada teléfono de puerta:

- [ ] Abrir el link del lector y **agregarlo a la pantalla de inicio**.
  - iPhone: en Safari, Compartir → «Ver más» → «Añadir a pantalla de inicio».
  - Android: tocar «Instalar app».
- [ ] Abrirlo **desde el ícono de la pantalla de inicio**, no desde el navegador.
- [ ] Entrar con el email de esa persona.
- [ ] En "Setup": elegir el evento, escribir el nombre de la puerta y tocar **"Prepare for offline"**.
- [ ] Esperar a que diga **"Ready to work offline"**. Todas las filas de la lista tienen que estar en verde, incluida "Added to the home screen". Si alguna dice que recargues una vez, recargá.
- [ ] Aceptar el permiso de cámara.
- [ ] **Poner el teléfono en modo avión** y leer una entrada de prueba: tiene que salir verde ("ADMITTED"). Leerla de nuevo: tiene que salir roja ("ALL ENTRIES USED").
- [ ] Sacar el modo avión y tocar **"Sync now"**.

Si algo de esto falla en un teléfono, ese teléfono no va a la puerta.

## 3. El día del evento, antes de abrir

- [ ] Cerraste las ventas o decidiste hasta qué hora se vende. Cada aprobación de último momento llega a los teléfonos cuando sincronizan.
- [ ] Revisaste todos los pedidos en espera. No dejes comprobantes sin mirar.
- [ ] Con internet, en cada teléfono: abrir el lector y tocar **"Prepare for offline"** otra vez, para bajar las entradas aprobadas desde el ensayo.
- [ ] Cada teléfono dice "Ready to work offline" y muestra la cantidad de entradas.
- [ ] Batería arriba del 80 %, brillo alto, sonido activado.
- [ ] Cada persona de puerta sabe qué significan los colores (punto 4) y a quién llamar.
- [ ] Nadie cierra sesión ni borra datos del navegador de acá en adelante (volver a entrar necesita señal y el código por email).

## 4. En la puerta

**Los tres colores**

| Pantalla | Qué significa | Qué hacer |
|---|---|---|
| Verde, "ADMITTED" | Entrada válida | Pasa |
| Ámbar, "NOT IN PACK" | Entrada válida, aprobada después de preparar el teléfono | Pasa. Sincronizá cuando puedas |
| Rojo | No pasa | Mirá el motivo abajo |

**Los rojos**

| Dice | Es |
|---|---|
| "ALL ENTRIES USED" | Ya se usó. Muestra cuándo, en qué puerta y quién la leyó |
| "VOIDED" | El organizador la anuló |
| "WRONG EVENT" | Entrada real, pero de otro evento |
| "FORGED" / "INVALID CODE" | No es una entrada de Smart Entry, o fue alterada |
| "NOT SAVED" | El teléfono no pudo guardar la lectura. **No dejes pasar** y avisá al supervisor |

**Pases grupales.** Al leer un pase con varias entradas se abre una hoja: elegí cuántos entran ahora (1, algunos o todos). Lo que queda sirve después, en cualquier puerta. Si entran todos juntos, tocá admitir todos y entregá las pulseras al grupo.

**Si el QR no se lee** (pantalla rota, poco brillo): pedile que suba el brillo; si no, "Manual lookup" y buscá por nombre o referencia del pedido.

**Si alguien dice "ya me la usaron".** La pantalla roja muestra a qué hora y en qué puerta se usó. No discutas en la fila: mandalo con el supervisor. El lector no puede saber quién es el dueño verdadero de una entrada copiada; solo que ya se usó.

**Si te equivocaste.** El supervisor puede deshacer la última admisión dentro de los 60 segundos ("Undo last admission").

**Durante la noche**

- [ ] Mirá el indicador de lecturas pendientes. Cuando haya señal, **"Sync now"**.
- [ ] No cierres el lector ni lo mandes a segundo plano por mucho tiempo: en iPhone solo sincroniza con el lector abierto.
- [ ] Si un teléfono se queda sin batería, las lecturas ya hechas están guardadas. Cargalo, abrilo y sincronizá. Poné otro teléfono **ya preparado** en esa puerta.

**Lo que tenés que saber sobre trabajar sin señal.** Dos teléfonos sin conexión no saben lo que leyó el otro. Una misma entrada copiada podría pasar una vez en cada puerta. Por eso: un teléfono por puerta, sincronizar seguido, y un grupo por una sola puerta. Si pasa, el sistema lo detecta después y te avisa; no lo puede evitar.

## 5. Al cerrar

- [ ] Con internet, en **cada** teléfono: abrir el lector y **"Sync now"** hasta que no queden lecturas pendientes.
- [ ] Recién ahí se puede cerrar sesión. Las lecturas pendientes quedan guardadas en el teléfono aunque cierres sesión, y suben cuando esa persona vuelve a entrar; **borrar los datos del navegador o desinstalar el lector sí las pierde**.
- [ ] En el panel, pestaña **Analítica**: ningún teléfono figura sin sincronizar.

## 6. Al día siguiente

- [ ] Revisá los **avisos de sobreadmisión** y cerralos con una nota.
- [ ] Bajá el reporte de lecturas y el listado de asistentes en CSV.
- [ ] Si hay comisiones de RRPP, bajá el resumen.
- [ ] Resolvé las devoluciones pendientes y anulá esos pedidos.

## Si todo falla

Si ningún teléfono funciona: bajá antes del evento el listado de asistentes en CSV y llevalo impreso o en otro dispositivo. Tachá a mano y cargá las admisiones manuales después. Es lento, pero la gente entra.

Soporte durante el evento: soporte@smartentry.lat.
