# Guía de inicio para organizadores

> Borrador (paso 6.3). Describe el producto tal como está hoy. Los nombres de botones y pestañas son los que ves en pantalla; el lector de entradas está en inglés.

Smart Entry te sirve para tres cosas: publicar tu evento con un link para compartir, confirmar los pagos que te llegan por transferencia, y dejar entrar a la gente leyendo códigos QR con un teléfono, aunque no haya señal.

**Lo que tenés que saber antes de empezar:**

- **La plata nunca pasa por Smart Entry.** Te pagan a tu cuenta. Vos mirás el comprobante y aprobás. Sin tu aprobación no hay entrada.
- **No hay nada que descargar de una tienda.** Todo se abre desde un link. El lector se agrega a la pantalla de inicio del teléfono.
- **Las devoluciones son tuyas.** Publicá tu política antes de vender (hay una plantilla en `docs/legal/refund-policy-template.es.md`).

## 1. Entrá

Tu organización la crea el equipo de Smart Entry y te manda un link de titular a tu email. Abrilo, pedí el código de 6 dígitos, escribilo y listo. No hay contraseña: siempre entrás con un código que llega a tu email.

## 2. Cargá tus datos bancarios

**Ajustes → Datos bancarios.** Banco, titular, cuenta o alias, y notas. Es lo que ve quien compra al momento de pagar.

- Revisalos dos veces. Un número mal escrito es plata que va a otra cuenta.
- Nunca escribas contraseñas, PIN ni números de tarjeta: lo ve cualquiera que compre.
- Si un evento cobra en otra cuenta, se puede cambiar solo para ese evento en sus Ajustes.

## 3. Armá tu equipo

**Equipo → Invitar a alguien.** Elegís el rol y, si querés, el email. Te da un link para mandar: copialo en el momento, porque no se vuelve a mostrar. Vale 7 días.

| Rol | Qué puede hacer |
|---|---|
| Titular | Todo, incluidos el equipo y los datos bancarios |
| Gestión | Crear y editar eventos, revisar pagos, leer entradas, manejar el equipo (menos a los titulares) |
| Revisión de pagos | Solo ver pedidos y aprobar o rechazar comprobantes |
| Puerta | Solo leer entradas, y solo de los eventos que tenga asignados |
| RRPP | Vender con su link personal y ver solo sus propias ventas |

**Una persona, un acceso.** Si dos personas de puerta comparten un email, no vas a poder saber quién dejó entrar a quién.

**Asignar la puerta a un evento.** Alguien con el rol Puerta solo ve en el lector los eventos que tiene asignados. Se asignan en cada evento: pestaña **Ajustes → Personal de puerta**, tildá a cada persona, escribí su puerta si querés ("Puerta A") y **Guardar personal de puerta**. Titular y Gestión pueden leer entradas en cualquier evento sin estar en esa lista.

## 4. Creá el evento

**Eventos → Nuevo evento.** Título, fecha y hora de inicio y fin, zona horaria, moneda, lugar. Se crea como borrador: nadie lo ve todavía.

Después, en la pestaña **Ajustes** del evento:

- **Portada.** Es la imagen que aparece cuando compartís el link por WhatsApp. Usá una horizontal.
- **Descripción.** Poné acá tu política de devoluciones y las condiciones (edad mínima, horario límite de ingreso).
- **Tiempo para pagar.** Cuánto se guarda el lugar mientras el comprador transfiere (24 horas por defecto). Pasado ese tiempo el pedido vence y el lugar vuelve a la venta.
- **Comprobante obligatorio**, **máximo de personas por pedido**, y **opciones de entrada** (ver punto 6).

## 5. Creá los tipos de entrada

Pestaña **Entradas**. Cada tipo tiene nombre, precio y cantidad. **Precio y cantidad son por persona.**

- **Visibilidad:** público (lo ve cualquiera), solo con link (para preventas o invitados), o solo RRPP.
- **Ventana de venta, mínimo y máximo por pedido, etiqueta** ("VIP", "Barra libre": se ve grande en la entrada y en la puerta).
- Podés ocultar un tipo sin borrarlo, y cambiar el orden.
- Bajar la cantidad por debajo de lo ya vendido no se puede. Cambiar el precio no toca los pedidos ya hechos.

## 6. Entradas separadas o pase grupal

Cuando alguien compra para varias personas puede elegir:

- **Entradas separadas:** un QR y un nombre por persona. Sirve cuando llegan por separado.
- **Pase grupal:** un solo QR para todo el grupo. En la puerta se puede hacer entrar a todos juntos o de a partes.

Un pase grupal lo usa quien tenga el QR. Si querés control por persona, permití solo entradas separadas en los Ajustes del evento.

## 7. Publicá y compartí

En **Ajustes**, **Publicar evento**. Desde ahí el link funciona. Compartilo con el botón de WhatsApp.

Si querés que aparezca en la agenda pública: **Ajustes → Agenda pública → Mostrar en la agenda**.

**Probalo antes de anunciarlo:** hacé un pedido vos mismo desde el teléfono, subí un comprobante cualquiera, aprobalo y fijate que te llegue la entrada al email. Después anulá ese pedido.

## 8. Revisá los pagos

Pestaña **Pedidos**. Los que esperan revisión aparecen primero. Para cada uno:

1. Abrí el comprobante.
2. **Fijate en tu banco que la plata haya llegado**, con el monto exacto y la referencia del pedido. El comprobante es una foto: se puede editar. Lo que vale es tu cuenta.
3. **Aprobar** (la entrada sale por email al instante) o **Rechazar** con un motivo (el comprador puede subir otro comprobante mientras no venza el plazo).

Si aparece el aviso de **comprobante repetido**, es que la misma imagen se usó en otro pedido. Miralo con cuidado.

Otras cosas que podés hacer desde un pedido: extender el plazo, reabrir uno vencido si queda lugar, reenviar las entradas, y **anular** un pedido aprobado (las entradas dejan de servir en la puerta).

**Efectivo y cortesías:** desde Pedidos podés crear un pedido de cortesía o en efectivo, sin comprobante. Sale la entrada igual.

## 9. RRPP

Invitá a cada RRPP por email con el rol RRPP. Cada uno tiene su link personal del evento; lo que se compre con ese link queda a su nombre. Ven solo sus ventas, sin comprobantes.

En la pestaña **Comisiones** podés poner una regla (monto fijo por persona o porcentaje) y bajar el resumen en CSV. Las comisiones cuentan solo ventas aprobadas. Si un pedido quedó mal atribuido, lo podés reasignar.

## 10. Antes del evento

Seguí la **lista del día del evento** (`event-day-checklist.es.md`). Lo esencial: cada teléfono de puerta se prepara **con internet, antes de salir**, y no en la puerta.

## 11. Después del evento

- Pestaña **Analítica**: ventas, puerta, personal e historial de lecturas. Todo se puede bajar en CSV.
- Si hay un **aviso de sobreadmisión** (entró más gente de la que permitía una entrada), abrilo: muestra qué teléfonos, quién y a qué hora. Se cierra con una nota tuya; nunca solo.
- Si un teléfono figura como **no sincronizado**, los totales están incompletos hasta que ese teléfono se conecte y sincronice.

## Lo que Smart Entry no hace

- No cobra ni devuelve plata.
- No verifica que la transferencia haya llegado: eso lo mirás vos en tu banco.
- No avisa a los compradores si cancelás el evento: cancelar solo detiene la venta. Avisales vos y anulá los pedidos que devuelvas.
- No hace facturas.
- No permite cambiar el titular de una entrada ni revenderla.

## Si algo falla

Escribí a soporte@smartentry.lat con el nombre del evento, la referencia del pedido si hay una, y una captura de pantalla.
