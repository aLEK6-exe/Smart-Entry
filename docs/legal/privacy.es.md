# Política de privacidad de Smart Entry

> **Borrador para revisión profesional. No publicado.** Vigencia prevista: [FECHA].
> Tres afirmaciones de este texto todavía no son ciertas en el producto (plazos de conservación, lista de países, monitoreo de errores). Están detalladas en `README.md`.

## 1. Quién responde por tus datos

Smart Entry es un servicio de [RAZÓN SOCIAL], RUC [RUC], con domicilio en [DOMICILIO], República del Paraguay. Para cualquier pedido sobre tus datos: [EMAIL DE PRIVACIDAD].

Hay dos situaciones distintas:

- **Datos de compradores y asistentes de un evento.** El **Organizador** del evento decide para qué se usan: es el responsable. Smart Entry los guarda y procesa por encargo del Organizador, para que el evento funcione.
- **Datos de organizadores y sus equipos, y datos de uso del servicio.** El responsable es [RAZÓN SOCIAL].

## 2. Qué datos tratamos

### Si comprás entradas

| Dato | Para qué |
|---|---|
| Nombre, email, teléfono o WhatsApp | Crear tu pedido, enviarte las entradas y que el Organizador pueda contactarte por el evento |
| Número de documento, solo si el Organizador lo pide | Control de acceso del evento |
| Nombres de las personas para quienes comprás | Poner un nombre en cada entrada, para la puerta |
| Comprobante de pago (foto o PDF) | Que el Organizador confirme tu pago |
| Dirección IP con la que hiciste el pedido | Limitar pedidos abusivos y automatizados |
| Estado del pedido, motivo de un rechazo, entradas emitidas o anuladas | Gestionar tu pedido |
| Registro de los emails que te enviamos (fecha, tipo, si llegó) | Saber si recibiste tus entradas y reenviarlas |

No pedimos ni guardamos datos de tarjetas ni claves bancarias. El pago ocurre fuera de Smart Entry.

### Si entrás a un evento

Cada lectura de una entrada queda registrada: qué entrada, a qué hora, en qué puerta, con qué teléfono, quién la leyó y cuántas personas entraron. El código QR no contiene datos personales.

### Si organizás eventos o trabajás en un equipo

| Dato | Para qué |
|---|---|
| Email | Entrar con el código que te enviamos y recibir avisos del servicio |
| Rol y organización | Mostrarte solo lo que te corresponde |
| Datos bancarios de la organización (banco, titular, cuenta o alias) | Mostrarlos a quienes compran. **Son públicos para cualquier comprador** |
| Registro de actividad (aprobaciones, rechazos, anulaciones, cambios de rol, admisiones manuales) | Seguridad y control dentro de la organización |
| Identificador del teléfono usado para leer entradas, y su última sincronización | Operar la puerta y detectar conflictos |
| Código y enlace personal de un RRPP, y los pedidos que se le atribuyen | Calcular sus ventas y comisiones |

### De todas las personas que visitan el sitio

- Datos técnicos mínimos que cualquier servidor recibe (dirección IP, tipo de navegador, fecha y hora), en registros de seguridad.
- Una verificación contra bots al hacer un pedido (Cloudflare Turnstile), que evalúa señales del navegador.

## 3. Cookies y almacenamiento en tu dispositivo

- **Sesión:** si sos parte de un equipo, una cookie mantiene tu sesión iniciada. Es necesaria.
- **Tema:** si elegís el tema claro u oscuro, la elección se guarda en tu navegador. No sale de tu dispositivo.
- **Lector de entradas:** el teléfono de quien lee guarda el listado de entradas del evento y las lecturas hechas, para funcionar sin conexión.

No usamos cookies de publicidad ni herramientas de analítica o seguimiento.

## 4. Con qué fundamento

- **Para cumplir lo que pediste:** tramitar tu pedido, emitir y enviar tus entradas, dejarte entrar.
- **Por interés legítimo:** prevenir fraude y abuso (dirección IP, límites, registro de actividad, detección de comprobantes repetidos), y mantener el servicio seguro.
- **Por obligación legal:** cuando una ley o una autoridad competente lo exige.
- **Con tu consentimiento:** cuando te lo pidamos expresamente para algo que no esté en esta lista.

## 5. Quién ve tus datos

- **El Organizador del evento y las personas de su equipo, según su rol.** Los comprobantes de pago solo los ven quienes revisan pagos. El personal de puerta ve nombre y tipo de entrada, no tu comprobante ni tu teléfono. Un RRPP ve solo los pedidos hechos con su enlace, sin comprobantes.
- **Proveedores que nos prestan servicio**, solo para prestarlo:
  - Supabase (base de datos, inicio de sesión y archivos).
  - Resend (envío de emails).
  - Cloudflare (verificación contra bots).
  - [PROVEEDOR DE ALOJAMIENTO] (donde corre la aplicación).
  - Sentry (registro de errores), si está activado.
- **Autoridades**, cuando la ley lo exige.

No vendemos datos personales ni los usamos para publicidad.

## 6. Otros países

Algunos de esos proveedores guardan o procesan datos fuera del Paraguay: [LISTA DE PAÍSES O REGIONES]. Les exigimos por contrato que protejan los datos con un nivel adecuado.

## 7. Cuánto tiempo los guardamos

| Dato | Plazo |
|---|---|
| Comprobantes de pago | Se borran 90 días después del evento |
| Pedidos, entradas, nombres y lecturas | 24 meses después del evento, y luego se borran o se vuelven anónimos |
| Dirección IP del pedido | 90 días después del evento |
| Registro de actividad de la organización | Mientras la organización exista y 24 meses más |
| Cuenta de un miembro del equipo | Hasta que pida su cierre |

El Organizador puede necesitar conservar parte de estos datos por más tiempo por sus propias obligaciones legales o impositivas.

## 8. Cómo los protegemos

- Conexión cifrada (HTTPS) en todo el sitio.
- Cada organización solo puede acceder a sus propios datos, y cada rol solo a lo que necesita.
- Los comprobantes de pago están en un almacenamiento privado; se muestran con enlaces que vencen en poco tiempo.
- Las entradas van firmadas digitalmente; la clave que firma nunca sale del servidor.
- Copias de seguridad diarias.

Ningún sistema es infalible. Si ocurre un incidente que afecte tus datos, avisaremos a quienes corresponda según la ley.

## 9. Tus derechos

Podés pedir: saber qué datos tuyos tenemos y recibir una copia; corregirlos; que se borren cuando ya no hagan falta; oponerte a un uso, o pedir que se limite.

- Si compraste entradas, podés pedirlo al Organizador del evento o escribirnos a [EMAIL DE PRIVACIDAD]; nosotros le pasamos el pedido al Organizador y lo ayudamos a cumplirlo.
- Si sos parte de un equipo, escribinos directamente.

Respondemos dentro del plazo que fija la ley. Podemos pedirte que confirmes tu identidad (por ejemplo, respondiendo desde el email del pedido). Si no quedás conforme, podés reclamar ante la autoridad de protección de datos personales del Paraguay.

## 10. Menores

Smart Entry no está dirigido a menores de edad. Los eventos pueden tener su propia edad mínima, que fija el Organizador. Si sos madre, padre o tutor y creés que un menor nos dio datos, escribinos.

## 11. Cambios

Si cambiamos esta política publicaremos la nueva versión con su fecha. Si el cambio es importante, avisaremos por email a los organizadores.

## 12. Contacto

[RAZÓN SOCIAL] · [DOMICILIO] · [EMAIL DE PRIVACIDAD]
