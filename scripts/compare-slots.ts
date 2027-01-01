/**
 * Compara, só em leitura, os horários que o cliente via ANTES (API antiga + filtros do site)
 * com os horários da agenda no backend (AppointmentService.computeAvailableSlots).
 *
 *   npx tsx scripts/compare-slots.ts             # próximos 60 dias, a partir de amanhã
 *   npx tsx scripts/compare-slots.ts --days 120
 *
 * Usa o MONGO_URI do ambiente. Correr depois do migrate-schedule.ts (com --apply).
 * Não grava nada.
 */
import "dotenv/config";
import mongoose from "mongoose";
import ProfessionalModel from "../src/models/professionalModel";
import ServiceModel from "../src/models/servicesModel";
import AppointmentModel from "../src/models/appointmentModel";
import AppointmentService from "../src/services/appointmentService";
import { addDays, nowInStudio } from "../src/utils/time";
import { legacyVisibleSlots } from "./legacy/legacyRules";

const daysArg = process.argv.indexOf("--days");
const DAYS = daysArg > -1 ? Number(process.argv[daysArg + 1]) : 60;

async function main() {
  const uri = process.env.MONGO_URI;
  if (!uri) throw new Error("MONGO_URI não definida.");
  await mongoose.connect(uri, { autoCreate: false, autoIndex: false });

  const start = addDays(nowInStudio().date, 1);
  const end = addDays(start, DAYS - 1);
  console.log(`→ A comparar ${start} → ${end} em ${new URL(uri).hostname} / ${mongoose.connection.db?.databaseName}\n`);

  const pros = await ProfessionalModel.find().lean();
  const services = new Map((await ServiceModel.find().lean()).map((s) => [String(s._id), s]));
  const appts = await AppointmentModel.find({ status: "CONFIRMED", date: { $gte: start, $lte: end } })
    .populate("serviceId")
    .lean();

  let combos = 0;
  const diffs: string[] = [];
  const summary = new Map<string, number>(); // tipo de diferença → contagem

  for (const pro of pros) {
    for (const serviceId of pro.services.map(String)) {
      const service = services.get(serviceId);
      if (!service) continue;
      for (let date = start; date <= end; date = addDays(date, 1)) {
        combos++;
        const dayAppts = appts
          .filter((a) => String(a.professionalId) === String(pro._id) && a.date === date)
          .map((a) => ({ time: a.time, duration: (a.serviceId as any)?.duration ?? 0 }));

        const before = legacyVisibleSlots(date, pro.name, service.duration, dayAppts);
        const after = await AppointmentService.computeAvailableSlots(String(pro._id), serviceId, date);

        const onlyBefore = before.filter((t) => !after.includes(t));
        const onlyAfter = after.filter((t) => !before.includes(t));
        if (onlyBefore.length || onlyAfter.length) {
          const key = `${service.duration} min · ${onlyBefore.length ? `perde ${onlyBefore.join(" ")}` : ""}${onlyAfter.length ? ` ganha ${onlyAfter.join(" ")}` : ""}`.trim();
          summary.set(key, (summary.get(key) ?? 0) + 1);
          diffs.push(`  ${date} ${pro.name.padEnd(9)} ${service.name} (${service.duration} min): ${onlyBefore.length ? `só antes [${onlyBefore.join(" ")}]` : ""}${onlyAfter.length ? ` só agora [${onlyAfter.join(" ")}]` : ""}`);
        }
      }
    }
  }

  console.log(`Combinações profissional × serviço × dia: ${combos}`);
  console.log(`Com diferenças: ${diffs.length}\n`);
  if (diffs.length) {
    console.log("Resumo por tipo de diferença:");
    for (const [key, n] of [...summary.entries()].sort((a, b) => b[1] - a[1])) console.log(`  ${String(n).padStart(4)}× ${key}`);
    console.log("\nPrimeiras 40:");
    for (const line of diffs.slice(0, 40)) console.log(line);
  } else {
    console.log("✔ Nenhuma diferença.");
  }
  await mongoose.disconnect();
}

main().catch(async (err) => {
  console.error("✖ Comparação falhou:", err);
  await mongoose.disconnect();
  process.exit(1);
});
