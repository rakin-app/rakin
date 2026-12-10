# Member requests that reach the company

What the company does when a member writes to `soporte@` or `hola@` to see, fix, delete, block or take away their data. This is the procedure #375 asked for, next to the [breach runbook](incident-response.md). The duty it carries out is clause 11 of the [Términos de encargo](legal/terminos-de-encargo.md#11-solicitudes-de-los-titulares). The gap it closes is the [audit's "A member's request that reaches the company"](compliance-audit.md#a-members-request-that-reaches-the-company).

The company is the **processor**. The gym is the **controller**, and only the gym answers the request. The company does not answer it, does not decide it, and does not change anyone's data on its own. It passes the request on and helps the gym answer.

## 1. Which gym

Ask the member. Never look them up.

- **Do not search** by RUT, email, phone or name across gyms, in the database, the logs or the app. A search would tell the company, and through its reply the member, which gyms hold them. Nobody asked for that.
- **Reply** with the first template below, asking them to name the gym (or gyms) they want to ask. If they already named it, skip that reply.
- **A gym the company does not host.** Say that Rakin does not host that gym's data, and that they should write to the gym itself. Which gyms use Rakin is not personal data; whether a person is in one is.
- **No gym named, after the reply.** Nothing more to do. Close the row (§3) as `no gym named`.

The first reply, when the gym is not named:

```text
Asunto: Tu solicitud sobre tus datos personales

Hola:

Recibimos tu mensaje. Rakin es el sistema que usan academias y clubes para administrar
sus alumnos; cada academia es la responsable de los datos de sus alumnos, y es ella la
que responde tu solicitud. Nosotros se la hacemos llegar.

¿A qué academia o club quieres dirigirla? Con su nombre se la reenviamos hoy o el
próximo día hábil, y te avisamos.

Si prefieres, también puedes escribirle directamente: su correo para solicitudes sobre
datos personales está en su política de privacidad, enlazada desde su página en Rakin.

Equipo Rakin
soporte@rakin.app
```

## 2. Forwarding

**Within 1 business day** of receiving it, or of the member naming the gym (clause 11).

1. **Find the gym's privacy email.** It is on the gym's public privacy notice, `https://<slug>.rakin.app/privacidad`, which shows what the owner set in **Ajustes › Gimnasio › Datos de privacidad** (*Correo para solicitudes sobre datos personales*). The Gimnasio tab is named with the gym's own word, so it may read Academia, Club or Dojo. If the gym has not set one, use its titular's email, and its breach contact from the password manager ([incident response](incident-response.md#gym-breach-contacts)) as a copy.
2. **Forward the member's whole message**, as received, with the template below. Do not summarise it or leave parts out: what they asked is the gym's to read.
3. **Tell the member**, with the second template. Name the gym and the date it was forwarded, and nothing else about it.
4. **Open the row** (§3).

To the gym:

```text
Asunto: Solicitud de datos personales de un alumno — recibida por Rakin el <fecha>

Hola <nombre>:

Una persona nos escribió a <soporte@ / hola@>rakin.app el <fecha> con una solicitud sobre
sus datos personales en <academia>. Te la reenviamos completa abajo. Como responsable de
esos datos, la academia es quien la responde; nosotros no le respondimos por ustedes.

Plazos (Ley 19.628, art. 11):
- La academia la responde dentro de 30 días corridos desde que la recibe hoy, prorrogables
  una vez por 30 si avisa a la persona.
- Si pide un bloqueo temporal de sus datos, dentro de 2 días hábiles.

Lo que tienes en Rakin para responderla:
- Ver o llevarse sus datos: "Mis datos" en su página (Mi página › Mis datos), con
  "Descargar mis datos" en un archivo. Lo abre la persona misma, o su apoderado.
- Corregir un dato: su ficha, en "Datos".
- Eliminar sus datos: "Eliminar" al pie de su ficha, o "Anonimizar" si la academia
  recibió pagos suyos.
- Lo que Rakin todavía no hace (por ejemplo, un bloqueo temporal): escríbenos y lo
  hacemos nosotros a mano, dentro del plazo.

Cuando la hayas respondido, cuéntanos en este mismo hilo, para cerrarla de nuestro lado.

Equipo Rakin
soporte@rakin.app

---------- Mensaje reenviado ----------
<el mensaje completo>
```

To the member:

```text
Asunto: Re: Tu solicitud sobre tus datos personales

Hola:

Reenviamos hoy, <fecha>, tu solicitud a <academia>, que es la responsable de tus datos y
quien te responderá. La ley le da 30 días corridos para hacerlo, prorrogables una vez por
30, y 2 días hábiles si pediste un bloqueo temporal.

Si no tienes respuesta en ese plazo, escríbenos de nuevo a este correo.

Equipo Rakin
soporte@rakin.app
```

A request about a minor comes from the guardian: forward it the same way. A request that names several gyms is one forward per gym, each with only the message.

## 3. Deadlines and tracking

| From → to | Deadline | Source |
| --- | --- | --- |
| Company → gym | 1 business day from receipt, or from the member naming the gym | DPA clause 11 ("dentro de 1 día hábil") |
| Gym → member | 30 calendar days from when it reaches the gym, extendable once by 30 | Ley 19.628 art. 11, as amended by Ley 21.719 ([legal research](legal-research.md#what-changes-in-the-gap-issues)) |
| Gym → member, a temporary block | 2 business days | art. 11 |
| Company → gym, work Rakin cannot do yet | within the gym's own deadline | DPA clause 11 |

The gym's clock starts when the request lands with it, not when it reached the company, which is why the company forwards at once.

**Track each request** until the gym says it answered, in the private `rakin-app/ops` repo, as an issue labelled `member-request`. Never in this public repo. Like the [breach record](incident-response.md#7-the-record), it holds the gym's slug, dates and kinds, never the member's name, RUT or email (the mailbox thread has those):

```markdown
## Request <yyyy-mm-dd>-<n>

- **Received**: <date>, at <soporte@ / hola@>
- **Gym**: <slug>, named by the member on <date>; or `no gym named` / `not hosted`
- **Kind**: <access, rectification, deletion, opposition, portability, temporary block>
- **Forwarded**: <date>, to <the gym's privacy email / titular>. Deadline: <forward + 1 business day>
- **Member told**: <date>
- **Gym's deadline**: <forwarded + 30 days> (block: <forwarded + 2 business days>); extended to: <…>
- **Work asked of the company**: <none / what, done on date>
- **Closed**: <date the gym confirmed it answered>
```

Look at the open ones each Monday. Two days before a gym's deadline with no word, write to the gym once more; on the deadline, ask whether it extended it. A gym that asks the company to do the work by hand gets it done inside its own deadline.
