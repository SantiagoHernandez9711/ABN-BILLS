// Recibe los mensajes y botones del bot de Telegram
import { upcomingPeriod, periodFromStart, todayLocal, formatInvoiceNo, isPeriodStart } from './lib/invoice.mjs';
import { createPreview, approve, sendNow, undo, cancel, getMeta, setMeta, getRecord, money, sendTimeText, sendFiles } from './lib/flow.mjs';
import { handleEdit, EDIT_COMMANDS } from './lib/edits.mjs';
import { victorianHolidays } from './lib/holidays.mjs';
import { tg, esc } from './lib/telegram.mjs';
import { config as settings } from './lib/config.mjs';
import { auDate } from './lib/dates.mjs';

const HELP = `<b>Comandos</b>
/preview – genera la vista previa del próximo invoice
/preview AAAA-MM-DD – vista previa del período que empieza ese día
/estado – próximo período y número de invoice
/numero 13 – cambia el próximo número de invoice
/feriados – feriados de Victoria de este año (tarifa doble)

<b>Ajustar el invoice abierto</b>
/horas 3 2.5 – cambia las horas del turno 3
/tarifa 3 40 – cambia la tarifa del turno 3
/quitar 3 – elimina el turno 3
/agregar 13/11 2.5 Nombre – agrega un turno
/ajustes – ayuda y lista de turnos
/ayuda – este mensaje`;

export default async (req) => {
  if (req.method !== 'POST') return new Response('ok');
  if (req.headers.get('x-telegram-bot-api-secret-token') !== process.env.TELEGRAM_WEBHOOK_SECRET) {
    return new Response('forbidden', { status: 403 });
  }

  const update = await req.json();
  const allowed = String(process.env.TELEGRAM_CHAT_ID || '');

  try {
    if (update.callback_query) {
      const cq = update.callback_query;
      if (String(cq.message?.chat?.id) !== allowed) {
        await tg.answer(cq.id, 'No autorizado');
        return new Response('ok');
      }
      const [action, start] = cq.data.split(':');
      let reply = '';
      if (action === 'approve' || action === 'now') {
        await tg.answer(cq.id, action === 'now' ? 'Enviando…' : 'Aprobando…');
        reply = action === 'now' ? await sendNow(start, cq.message.message_id) : await approve(start, cq.message.message_id);
        if (/^(ℹ️|⚠️|⏳|Ese|Esa|Ya)/.test(reply)) await tg.send(allowed, esc(reply));
        return new Response('ok');
      }
      if (action === 'regen') {
        await tg.answer(cq.id, 'Regenerando…');
        await createPreview(periodFromStart(start), { reason: 'manual' });
        return new Response('ok');
      }
      if (action === 'files') {
        await tg.answer(cq.id, 'Enviando archivos…');
        await sendFiles(start);
        return new Response('ok');
      }
      if (action === 'cancel') reply = await cancel(start);
      if (action === 'undo') reply = await undo(start);
      await tg.answer(cq.id, reply);
      return new Response('ok');
    }

    const msg = update.message;
    if (!msg?.text) return new Response('ok');
    const chat = String(msg.chat.id);
    const [cmd, ...args] = msg.text.trim().split(/\s+/);
    const arg = args[0];

    // /start funciona para cualquiera: sirve para descubrir tu chat id durante la configuración
    if (cmd === '/start') {
      await tg.send(chat, chat === allowed
        ? `👋 Listo, este chat está conectado.\n\n${HELP}`
        : `Tu chat id es <code>${chat}</code>.\nPonlo en la variable TELEGRAM_CHAT_ID de Netlify y vuelve a escribir /start.`);
      return new Response('ok');
    }
    if (chat !== allowed) return new Response('ok');

    const command = cmd.split('@')[0].toLowerCase();
    if (EDIT_COMMANDS.includes(command)) {
      const reply = await handleEdit(command, args);
      if (reply) await tg.send(chat, reply);
      return new Response('ok');
    }

    switch (command) {
      case '/preview': {
        let period;
        if (arg) {
          if (!/^\d{4}-\d{2}-\d{2}$/.test(arg)) { await tg.send(chat, 'Usa el formato /preview 2026-11-09'); break; }
          if (!isPeriodStart(arg)) {
            await tg.send(chat, `⚠️ ${arg} no es inicio de una quincena (empiezan cada ${settings.periodDays} días desde ${settings.periodAnchor}).`);
            break;
          }
          period = periodFromStart(arg);
        } else {
          period = upcomingPeriod(todayLocal());
        }
        await tg.send(chat, '⏳ Leyendo el calendario…');
        await createPreview(period, { reason: 'manual' });
        break;
      }
      case '/estado': {
        const p = upcomingPeriod(todayLocal());
        const meta = await getMeta();
        const rec = await getRecord(p.start);
        const status = { pending: 'esperando aprobación', approved: `aprobado, sale el ${sendTimeText(p)}`, sent: 'enviado', cancelled: 'cancelado', sending: 'enviando' }[rec?.status] || 'sin generar';
        await tg.send(chat, [
          `<b>Próximo período:</b> ${auDate(p.start)} → ${auDate(p.end)}`,
          `<b>Vista previa:</b> ${auDate(p.notifyDay)} a las ${settings.notifyHour}:00`,
          `<b>Envío:</b> ${sendTimeText(p)}`,
          `<b>Estado:</b> ${status}${rec?.draft ? ` (${esc(rec.draft.invoice)}, ${money(rec.draft.totalAmount)})` : ''}`,
          `<b>Próximo número:</b> ${formatInvoiceNo(meta.nextNumber)}`,
        ].join('\n'));
        break;
      }
      case '/numero': {
        const n = parseInt(arg, 10);
        if (!n || n < 1) { await tg.send(chat, 'Usa: /numero 13'); break; }
        const meta = await getMeta();
        meta.nextNumber = n;
        await setMeta(meta);
        await tg.send(chat, `✓ El próximo invoice será <b>${formatInvoiceNo(n)}</b>.\n(Si ya hay una vista previa pendiente, toca 🔄 Regenerar.)`);
        break;
      }
      case '/feriados': {
        const year = parseInt(arg, 10) || +todayLocal().slice(0, 4);
        const list = [...victorianHolidays(year)].sort().map(([d, n]) => `${auDate(d)}  ${esc(n)}`);
        await tg.send(chat, `<b>Feriados de Victoria ${year}</b> (tarifa ×${settings.holidayMultiplier})\n<pre>${list.join('\n')}</pre>`);
        break;
      }
      default:
        await tg.send(chat, HELP);
    }
  } catch (err) {
    console.error(err);
    if (allowed) await tg.send(allowed, `❌ Error:\n<code>${esc(err.message)}</code>`).catch(() => {});
  }
  return new Response('ok');
};
