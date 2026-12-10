# Hermaily para Node.js

Cliente oficial para Node.js y TypeScript de [Hermaily](https://hermaily.com), correo transaccional y masivo alojado
en la Unión Europea.

- `Hermaily` llama a la API nativa (`https://api.hermaily.com/v1`): envía un mensaje o un lote, sigue un mensaje,
  consulta el dominio de la clave y añade contactos con prueba de consentimiento.
- `verifyWebhook()` comprueba la firma `X-Hermaily-Signature` de un webhook y lee el evento.
- `hermaily/nodemailer` es un transporte de Nodemailer que envía por la API en lugar de por SMTP.

Escrito en TypeScript, con versiones ESM y CommonJS y sin dependencias en ejecución (usa el `fetch` global).

[Read in English](README.md)

## Requisitos

- Node.js 18 o posterior
- Una clave de API de Hermaily (`hm_...`) de un dominio verificado: https://app.hermaily.com/api-keys
- Nodemailer 6 o posterior, solo si usas el transporte de Nodemailer

## Instalación

```bash
npm install hermaily
```

## Enviar un mensaje

```js
import { Hermaily } from 'hermaily';

const hermaily = new Hermaily({ apiKey: process.env.HERMAILY_API_KEY, lang: 'es' });

const enviado = await hermaily.send({
  from: 'Acme <hola@acme.example>',
  to: ['lucia@example.com'],
  subject: 'Tu pedido va de camino',
  html: '<p>Hola, Lucía: tu pedido 48213 ha salido.</p>',
  text: 'Hola, Lucía: tu pedido 48213 ha salido.',
  tags: ['envios'],
  metadata: { order_id: '48213' },
});

console.log(enviado.id, enviado.status); // "0b5e0bd8-...", "queued"
```

Con CommonJS: `const { Hermaily } = require('hermaily');`.

La petición es el `SendRequest` de la propia API, con los mismos nombres de campo (ver
https://hermaily.com/openapi.yaml): `from`, `to`, `cc`, `bcc`, `reply_to`, `subject`, `html`, `text`, `headers`,
`attachments` (`filename`, `content` en base64, `content_type` y `content_id` para imágenes incrustadas), `tags`
(hasta 10), `metadata`, `stream` (`transactional` o `broadcast`), `track_opens` y `track_clicks`. Las direcciones
pueden ser una cadena, una cadena separada por comas o una lista, y se acepta `Nombre <correo>`.

Que `send()` se resuelva significa aceptado, no entregado. `status` es `queued` (se enviará), `held` (un envío
masivo retenido para revisión manual) o `suppressed` (todos los destinatarios están en la lista de supresión y no se
envía nada). Sigue el mensaje con `getMessage()` o con webhooks.

### Otras operaciones

```js
// Hasta 500 mensajes; un resultado por mensaje, en orden. La llamada va bien aunque fallen algunos.
import { isBatchError } from 'hermaily';

const { data } = await hermaily.sendBatch([mensaje1, mensaje2]);
for (const entrada of data) {
  if (isBatchError(entrada)) console.error(entrada.error.code, entrada.error.message);
  else console.log(entrada.id);
}

// Estado de un mensaje y todos sus eventos (entrega, rebote, apertura, clic...)
const mensaje = await hermaily.getMessage(enviado.id);
console.log(mensaje.status, mensaje.events);

// El dominio de la clave, si está verificado y si la cuenta puede enviar
const dominio = await hermaily.getDomain(); // { domain, verified, stream, account_status, can_send }

// Añadir o actualizar un contacto, con prueba de consentimiento
const contacto = await hermaily.upsertContact({
  email: 'lucia@example.com',
  first_name: 'Lucía',
  list_ids: ['5d9a3c1e-...'],
  consent_text: 'Quiero recibir el boletín mensual',
  consent_ip: '203.0.113.7',
  consent_source: 'formulario-alta',
});
```

| Método | Ruta |
| --- | --- |
| `send(message)` | `POST /v1/send` |
| `sendBatch(messages)` | `POST /v1/send/batch` |
| `getMessage(id)` | `GET /v1/messages/{id}` |
| `getDomain()` | `GET /v1/domain` |
| `upsertContact(contact)` | `POST /v1/contacts` |

Todos los métodos aceptan un último argumento opcional `{ signal, timeoutMs }`: un `AbortSignal` para cancelar la
petición y un tiempo máximo solo para esa llamada.

### Opciones

```js
new Hermaily({
  apiKey: process.env.HERMAILY_API_KEY, // obligatoria
  lang: 'es',          // idioma de los mensajes de error de la API: 'en' (por defecto) o 'es'
  timeoutMs: 10_000,   // 30000 por defecto; 0 espera indefinidamente
  baseUrl: 'https://api.hermaily.com', // por defecto
  fetch: miFetch,      // por defecto, el fetch global
});
```

La clave va en `Authorization: Bearer`. El cliente envía `User-Agent: hermaily-node/<versión>`.

## Errores

Cuando la API responde con un error, la promesa se rechaza con `HermailyError`:

```js
import { HermailyError } from 'hermaily';

try {
  await hermaily.send(mensaje);
} catch (err) {
  if (err instanceof HermailyError) {
    console.error(err.status, err.code, err.message, err.requestId);
  }
  throw err;
}
```

| Propiedad | |
| --- | --- |
| `status` | estado HTTP (`0` si no hubo respuesta) |
| `code` | `unauthorized`, `forbidden`, `not_found`, `validation`, `conflict`, `rate_limited`, `quota_exceeded`, `internal`, o `null` |
| `message` | el mensaje de Hermaily, en el idioma elegido con `lang` |
| `requestId` | el `x-request-id` de la respuesta, si viene; indícalo al pedir soporte |
| `retryAfter` | los segundos que hay que esperar antes de reintentar (la cabecera `Retry-After` de un `429`), o `null` |
| `body` | la respuesta, como JSON o como texto |

Programa contra `code`, no contra el texto. `code` es `null` cuando la respuesta no traía el objeto de error de
Hermaily: un cuerpo que la API no puede leer se rechaza con `400`, `415` o `422` y una explicación en texto plano, que
acaba en `message`.

`HermailyConnectionError` (una subclase, con `status` `0`) significa que no hubo respuesta: fallo de red o de DNS, o
se alcanzó `timeoutMs` (`timedOut` es `true`). El error original está en `cause`. Una petición cancelada con tu propio
`AbortSignal` se rechaza con el motivo de esa señal.

El cliente no reintenta. `rate_limited` (HTTP 429) es el límite por minuto del plan (o, durante el calentamiento de
una cuenta nueva, el diario) y llega con la cabecera `Retry-After`, con los segundos que hay que esperar, disponibles
en `err.retryAfter`. `internal` se puede reintentar sin problema. La guía
[Envíos idempotentes y reintentos seguros](https://hermaily.com/es/guias/idempotencia-y-reintentos/) explica cómo reintentar
sin enviar dos veces.

## Nodemailer

Si tu código ya usa Nodemailer, cambia el transporte y deja el resto como está:

```js
import nodemailer from 'nodemailer';
import { hermailyTransport } from 'hermaily/nodemailer';

const transporter = nodemailer.createTransport(hermailyTransport({ apiKey: process.env.HERMAILY_API_KEY }));

const info = await transporter.sendMail({
  from: '"Acme" <hola@acme.example>',
  to: 'lucia@example.com',
  subject: 'Tu pedido va de camino',
  html: '<p>Hola, Lucía: tu pedido 48213 ha salido.</p>',
  hermaily: { tags: ['envios'], metadata: { order_id: '48213' } },
});

console.log(info.messageId); // el id del mensaje en Hermaily
```

`hermailyTransport()` acepta las mismas opciones que `new Hermaily()`, o `{ client }` para reutilizar un cliente.
`transporter.verify()` llama a `GET /v1/domain` y falla con el motivo si la clave todavía no puede enviar.

| Opción de Nodemailer | Campo de Hermaily |
| --- | --- |
| `from`, `to`, `cc`, `bcc`, `replyTo` | `from`, `to`, `cc`, `bcc`, `reply_to` |
| `subject`, `text`, `html` | `subject`, `text`, `html` |
| `attachments` (`content`, `path`, `href`) | `attachments[]` con `filename`, `content` en base64 y `content_type` |
| adjuntos con `cid` | lo mismo, más `content_id` (refiérete a él como `cid:...`) |
| `headers`, `inReplyTo`, `references`, `list` | `headers` |
| cabecera `X-Hermaily-Tag` (una o varias) y `hermaily.tags` | `tags` (en ese orden, sin duplicados) |
| `hermaily.metadata` | `metadata` |
| cabecera `X-Hermaily-Stream` o `hermaily.stream` | `stream` |
| cabeceras `X-Hermaily-Track-Opens` / `X-Hermaily-Track-Clicks: true\|false`, o `hermaily.trackOpens` / `hermaily.trackClicks` | `track_opens` / `track_clicks` |

`info.messageId` es el id del mensaje en Hermaily, e `info.hermaily` la respuesta de la API (con su `status`). Los
errores llegan a `sendMail()` como `HermailyError`. La API no admite contenido `icalEvent`, `amp`, `watchHtml`,
`alternatives` ni `raw`, así que el transporte rechaza esos mensajes en lugar de quitarles partes; envíalos por SMTP.

En TypeScript, `hermaily` no es una opción de Nodemailer. Declara el mensaje como
`SendMailOptions & HermailyMailOptions` (de `hermaily/nodemailer`), o usa las cabeceras `X-Hermaily-*`.

### O por SMTP

Nodemailer también puede enviar por el relay SMTP de Hermaily, sin paquetes adicionales:

```js
const transporter = nodemailer.createTransport({
  host: 'smtp.hermaily.com',
  port: 587,        // STARTTLS; o 465 con secure: true
  secure: false,
  auth: { user: 'apikey', pass: process.env.HERMAILY_API_KEY },
});
```

Por SMTP, añade una cabecera `X-Hermaily-Tag` por etiqueta y `X-Hermaily-Stream: broadcast` para el flujo masivo. El
relay SMTP no tiene campo de metadatos y no reescribe enlaces (no hay seguimiento de clics); para eso, usa la API.

## Webhooks

Hermaily firma cada webhook con `X-Hermaily-Signature: t=<segundos unix>,v1=<hex de HMAC-SHA256(secreto, "<t>." + cuerpo)>`.
`verifyWebhook()` la comprueba sobre el cuerpo en crudo, en tiempo constante, rechaza firmas de hace más de 5 minutos
(configurable con `toleranceSec`; `0` desactiva la comprobación) y devuelve el evento. Todos los formatos de webhook
llevan esta cabecera, así que `verifyWebhookSignature()` sirve sea cual sea el formato elegido en el panel;
`verifyWebhook()` y `parseWebhookEvent()` leen el formato nativo.

La firma cubre exactamente los bytes recibidos: lee el cuerpo en crudo, nunca lo interpretes y lo vuelvas a
serializar.

**Express**

```js
import express from 'express';
import { verifyWebhook, WebhookSignatureError } from 'hermaily';

const app = express();

app.post('/webhooks/hermaily', express.raw({ type: 'application/json' }), (req, res) => {
  let event;
  try {
    event = verifyWebhook(req.body, req.headers, process.env.HERMAILY_WEBHOOK_SECRET);
  } catch (err) {
    if (err instanceof WebhookSignatureError) return res.sendStatus(401);
    throw err;
  }

  if (event.type === 'bounce') {
    // event.recipient, event.data.diagnostic, event.message.metadata.order_id ...
  }
  res.sendStatus(204);
});
```

**Next.js (App Router)**

```ts
// app/api/webhooks/hermaily/route.ts
import { verifyWebhook, WebhookSignatureError } from 'hermaily';

export async function POST(request: Request) {
  const body = await request.text();
  try {
    const event = verifyWebhook(body, request.headers, process.env.HERMAILY_WEBHOOK_SECRET!);
    // ...
  } catch (err) {
    if (err instanceof WebhookSignatureError) return new Response(null, { status: 401 });
    throw err;
  }
  return new Response(null, { status: 204 });
}
```

Las cabeceras pueden ser un objeto `Headers` de Fetch, el `req.headers` de Node, cualquier objeto (se busca sin
distinguir mayúsculas) o el propio valor de la cabecera. El cuerpo en crudo puede ser una cadena, un `Buffer` o un
`Uint8Array`. Las funciones de webhooks usan `node:crypto`, así que en Next.js deja la ruta en el runtime de Node.js
(el predeterminado).

| Función | |
| --- | --- |
| `verifyWebhook(rawBody, headers, secret, { toleranceSec })` | verifica y después lee; devuelve un `WebhookEvent` |
| `verifyWebhookSignature(rawBody, signatureHeader, secret, { toleranceSec })` | solo la firma, cualquier formato |
| `parseWebhookEvent(rawBody)` | solo lee el formato nativo |
| `signWebhook(rawBody, secret, timestamp?)` | la cabecera que enviaría Hermaily, para probar tu endpoint |

Una firma no válida lanza `WebhookSignatureError` (responde `401`); un cuerpo firmado que no es un evento nativo lanza
`WebhookPayloadError`.

Un `WebhookEvent` tiene `id`, `type`, `occurred_at`, `recipient`, `data` (detalles según el tipo: `smtp_response`,
`diagnostic`, `url`...) y `message` (`id`, `from`, `to`, `subject`, `tags`, `metadata`, `stream`). Tipos de evento:
`send`, `delivery`, `delivery_delay`, `bounce`, `complaint`, `reject`, `open`, `click`, `rendering_failure`,
`unsubscribe` (exportados como `EVENT_TYPES`). La entrega es «al menos una vez»: usa `event.id` para descartar
duplicados. Cualquier `2xx` en menos de 10 segundos cuenta como entregado; lo demás se reintenta con espera
exponencial durante un día y medio aproximadamente.

## Desarrollo

```bash
npm install
npm test           # compilación, pruebas de tipos (usuarios ESM y CommonJS) y pruebas de node:test
npm run typecheck  # tsc sobre el código fuente
node scripts/check-pack.cjs  # lo que publicaría npm
```

## Licencia

MIT. Ver [LICENSE](LICENSE).
