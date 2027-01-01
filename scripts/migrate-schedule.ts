/**
 * Migra a agenda que estava no código do site (dateUtils.ts) para a base de dados.
 *
 *   npx tsx scripts/migrate-schedule.ts            # simulação: mostra o que faria
 *   npx tsx scripts/migrate-schedule.ts --apply    # grava
 *
 * - Cria o StudioSchedule com o horário atual se ainda não existir (não mexe num que já exista).
 * - Importa só exceções de hoje em diante (Europe/Lisbon). Datas seguidas do mesmo tipo
 *   juntam-se num intervalo.
 * - Idempotente: não duplica exceções iguais já existentes.
 * Usa o MONGO_URI do ambiente (.env). Em produção, correr primeiro sem --apply.
 */
import "dotenv/config";
import mongoose, { Types } from "mongoose";
import StudioScheduleModel from "../src/models/studioScheduleModel";
import ScheduleExceptionModel from "../src/models/scheduleExceptionModel";
import ProfessionalModel from "../src/models/professionalModel";
import { DEFAULT_WEEKLY } from "../src/services/scheduleService";
import { addDays, nowInStudio, toMinutes, toTimeString } from "../src/utils/time";
import {
  ALLOWED_MONDAY,
  BLOCKED_DAYS,
  GLOBAL_TIME_RULES,
  PROFESSIONAL_BLOCKED_DAYS,
  PROFESSIONAL_TIME_RULES,
} from "./legacy/legacyRules";

const APPLY = process.argv.includes("--apply");
const REASON = "Migrado do site (dateUtils.ts)";

type Planned = {
  professionalName: string | null;
  type: "CLOSED" | "OPEN" | "BLOCK";
  startDate: string;
  endDate: string;
  ranges?: { from: string; to: string }[];
};

/** No site as faixas eram horas de início inclusivas; aqui são intervalos [from, to). */
const exclusiveEnd = (to: string) => toTimeString(Math.ceil((toMinutes(to) + 1) / 15) * 15);

/** Junta datas seguidas em intervalos. */
function toIntervals(dates: string[]): { startDate: string; endDate: string }[] {
  const sorted = [...new Set(dates)].sort();
  const out: { startDate: string; endDate: string }[] = [];
  for (const d of sorted) {
    const last = out[out.length - 1];
    if (last && addDays(last.endDate, 1) === d) last.endDate = d;
    else out.push({ startDate: d, endDate: d });
  }
  return out;
}

function plan(today: string): Planned[] {
  const future = (dates: string[]) => dates.filter((d) => d >= today);
  const planned: Planned[] = [];

  for (const iv of toIntervals(future(BLOCKED_DAYS))) planned.push({ professionalName: null, type: "CLOSED", ...iv });
  for (const iv of toIntervals(future(ALLOWED_MONDAY))) planned.push({ professionalName: null, type: "OPEN", ...iv });
  for (const [name, dates] of Object.entries(PROFESSIONAL_BLOCKED_DAYS)) {
    for (const iv of toIntervals(future(dates))) planned.push({ professionalName: name, type: "CLOSED", ...iv });
  }

  const timeRules = [
    ...GLOBAL_TIME_RULES.map((r) => ({ name: null as string | null, rule: r })),
    ...Object.entries(PROFESSIONAL_TIME_RULES).flatMap(([name, rules]) => rules.map((r) => ({ name, rule: r }))),
  ];
  for (const { name, rule } of timeRules) {
    const ranges = (rule.blockRanges ?? []).map((r) => ({ from: r.from, to: exclusiveEnd(r.to) }));
    for (const iv of toIntervals(future(rule.days ?? []))) {
      planned.push({ professionalName: name, type: "BLOCK", ...iv, ranges });
    }
  }
  return planned;
}

async function main() {
  const uri = process.env.MONGO_URI;
  if (!uri) throw new Error("MONGO_URI não definida.");
  await mongoose.connect(uri, { autoCreate: APPLY, autoIndex: APPLY });
  console.log(`${APPLY ? "→ A GRAVAR" : "→ SIMULAÇÃO (usa --apply para gravar)"} em ${new URL(uri).hostname} / ${mongoose.connection.db?.databaseName}`);

  const today = nowInStudio().date;
  console.log(`  Hoje (Europe/Lisbon): ${today}. Datas anteriores são ignoradas.\n`);

  // 1. Horário semanal do estúdio
  const studio = await StudioScheduleModel.findOne();
  if (studio) {
    console.log("• StudioSchedule já existe: não foi alterado.");
  } else {
    console.log("• StudioSchedule: criar com terça a sábado 09:30–12:30 e 14:30–19:45 (última marcação; 19:30 para serviços com mais de 45 min).");
    if (APPLY) await StudioScheduleModel.create({ weekly: DEFAULT_WEEKLY });
  }

  // 2. Exceções
  const pros = await ProfessionalModel.find().select("name").lean();
  const idByName = new Map(pros.map((p) => [p.name, p._id as Types.ObjectId]));

  let created = 0;
  let skipped = 0;
  for (const item of plan(today)) {
    const label = `${item.type.padEnd(6)} ${item.startDate}${item.endDate !== item.startDate ? `→${item.endDate}` : ""}  ${item.professionalName ?? "estúdio"}${item.ranges ? `  ${item.ranges.map((r) => `${r.from}–${r.to}`).join(", ")}` : ""}`;

    let professionalId: Types.ObjectId | null = null;
    if (item.professionalName) {
      professionalId = idByName.get(item.professionalName) ?? null;
      if (!professionalId) {
        console.log(`  ⚠ ${label}: profissional "${item.professionalName}" não existe nesta BD, ignorado`);
        skipped++;
        continue;
      }
    }

    const exists = await ScheduleExceptionModel.exists({
      professionalId,
      type: item.type,
      startDate: item.startDate,
      endDate: item.endDate,
      ...(item.ranges ? { ranges: item.ranges } : {}),
    });
    if (exists) {
      console.log(`  = ${label}: já existe`);
      skipped++;
      continue;
    }

    console.log(`  + ${label}`);
    created++;
    if (APPLY) {
      await ScheduleExceptionModel.create({
        professionalId,
        type: item.type,
        startDate: item.startDate,
        endDate: item.endDate,
        ranges: item.ranges ?? [],
        periods: [],
        reason: REASON,
      });
    }
  }

  console.log(`\n${APPLY ? "Criadas" : "A criar"}: ${created} · ignoradas: ${skipped}`);
  await mongoose.disconnect();
}

main().catch(async (err) => {
  console.error("✖ Migração falhou:", err);
  await mongoose.disconnect();
  process.exit(1);
});
