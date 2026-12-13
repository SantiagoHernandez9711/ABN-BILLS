// Comandos de Telegram para ajustar el invoice abierto:
//   /horas 3 2.5     → cambia las horas del turno 3
//   /tarifa 3 40     → cambia la tarifa del turno 3 (queda fija, ya no se calcula sola)
//   /quitar 3        → elimina el turno 3
//   /agregar 13/11 2.5 Tooronga : Night Shift → agrega un turno (la tarifa se calcula sola)
import { editActive, getActiveLines, linesTable, money } from './flow.mjs';
import { makeLine, sortLines } from './invoice.mjs';
import { auDate } from './dates.mjs';
import { esc } from './telegram.mjs';

export const EDIT_HELP = `<b>Ajustes del invoice</b> (se aplican a la última vista previa)
<code>/horas 3 2.5</code> – el turno 3 pasa a 2.5 horas
<code>/tarifa 3 40</code> – el turno 3 pasa a $40/h
<code>/quitar 3</code> – elimina el turno 3
<code>/agregar 13/11 2.5 Tooronga : Night Shift</code> – agrega un turno (fecha, horas, nombre)

El número de turno es el de la lista de la vista previa. Después de cada ajuste te llega el invoice actualizado; toca 📎 <b>Ver archivos</b> para revisar el Excel y el Word.
⚠️ 🔄 <b>Regenerar</b> vuelve a leer el calendario y <b>borra los ajustes</b>.`;

export const EDIT_COMMANDS = ['/horas', '/tarifa', '/quitar', '/agregar', '/ajustes'];

// Devuelve el texto a responder, o null si ya se mandó la vista previa actualizada
export async function handleEdit(cmd, args) {
  if (cmd === '/ajustes') {
    const draft = await getActiveLines();
    return draft ? `${EDIT_HELP}\n\n<b>Turnos actuales:</b>\n<pre>${linesTable(draft.lines)}</pre>` : EDIT_HELP;
  }

  if (cmd === '/horas' || cmd === '/tarifa') {
    const value = num(args[1]);
    const isHours = cmd === '/horas';
    if (args.length !== 2 || value == null || value <= 0 || (isHours && value > 24) || (!isHours && value > 1000)) {
      return `Usa: <code>${isHours ? '/horas 3 2.5' : '/tarifa 3 40'}</code> (número de turno y ${isHours ? 'horas' : 'tarifa'})`;
    }
    return editActive((lines) => {
      const i = index(args[0], lines);
      if (typeof i === 'string') return i;
      const l = lines[i];
      const before = isHours ? `${l.hours}h` : `$${l.rate}/h`;
      lines[i] = isHours
        ? makeLine(l.date, l.building, value, l.manualRate ? l.rate : undefined)
        : makeLine(l.date, l.building, l.hours, value);
      lines[i].edited = true;
      const after = isHours ? `${value}h` : `$${value}/h`;
      return { lines, note: `Turno ${i + 1} (${auDate(l.date).slice(0, 5)} ${l.building}): ${before} → ${after} · ${money(lines[i].total)}` };
    });
  }

  if (cmd === '/quitar') {
    if (args.length !== 1) return 'Usa: <code>/quitar 3</code>';
    return editActive((lines) => {
      const i = index(args[0], lines);
      if (typeof i === 'string') return i;
      const [l] = lines.splice(i, 1);
      return { lines, note: `Eliminado el turno ${i + 1}: ${auDate(l.date).slice(0, 5)} ${l.building} (${l.hours}h, ${money(l.total)})` };
    });
  }

  if (cmd === '/agregar') {
    const hours = num(args[1]);
    const name = args.slice(2).join(' ').trim();
    if (!/^\d{1,2}\/\d{1,2}(\/\d{4})?$/.test(args[0] || '') || hours == null || hours <= 0 || hours > 24 || !name) {
      return 'Usa: <code>/agregar 13/11 2.5 Tooronga : Night Shift</code> (fecha, horas y nombre del turno)';
    }
    return editActive((lines, draft) => {
      const date = resolveDate(args[0], draft.period);
      if (!date) return `⚠️ ${args[0]} no está dentro del período ${auDate(draft.period.start)} – ${auDate(draft.period.end)}.`;
      const line = makeLine(date, name, hours);
      line.edited = true;
      return { lines: sortLines([...lines, line]), note: `Agregado: ${auDate(date).slice(0, 5)} ${name} · ${hours}h × $${line.rate} = ${money(line.total)}` };
    });
  }
  return null;
}

function num(s) {
  if (s == null) return null;
  const n = Number(String(s).replace(',', '.'));
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
}

function index(s, lines) {
  const n = Number(s);
  if (!Number.isInteger(n) || n < 1 || n > lines.length) {
    return lines.length
      ? `⚠️ No existe el turno ${esc(s)}. Los turnos van del 1 al ${lines.length} (escribe /ajustes para ver la lista).`
      : '⚠️ El invoice no tiene turnos. Usa /agregar.';
  }
  return n - 1;
}

// '13/11' o '13/11/2026' → 'YYYY-MM-DD' dentro del período (o null)
function resolveDate(text, period) {
  const [d, m, y] = text.split('/').map(Number);
  const years = y ? [y] : [...new Set([+period.start.slice(0, 4), +period.end.slice(0, 4)])];
  for (const year of years) {
    const iso = `${year}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const check = new Date(`${iso}T00:00:00Z`);
    if (check.getUTCDate() !== d || check.getUTCMonth() + 1 !== m) continue; // fecha inválida (31/02…)
    if (iso >= period.start && iso <= period.end) return iso;
  }
  return null;
}
