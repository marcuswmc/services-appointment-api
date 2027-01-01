import AppointmentModel, { IAppointment } from "../models/appointmentModel";

const CANDIDATES_LIMIT = 30;

// Ignora maiúsculas/minúsculas no email: "Ana@x.pt" e "ana@x.pt" são o mesmo cliente
const EMAIL_COLLATION = { locale: "en", strength: 2 };

const ACCENT_GROUPS = ["aáàâãä", "eéèêë", "iíìîï", "oóòôõö", "uúùûü", "cç", "nñ"];

/** Data de hoje (yyyy-MM-dd) em Lisboa; o servidor corre em UTC. */
const todayInLisbon = (): string =>
  new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Lisbon" }).format(new Date());

/** Texto literal → regex que ignora acentos ("jose" encontra "José"). */
const toTextPattern = (text: string): string =>
  Array.from(text.toLowerCase())
    .map((char) => {
      const group = ACCENT_GROUPS.find((g) => g.includes(char));
      if (group) return `[${group}]`;
      return char.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    })
    .join("");

/** Nome, email ou telefone (o telefone ignora espaços e indicativo). */
const buildCustomerSearch = (search: string) => {
  const text = new RegExp(toTextPattern(search), "i");
  const conditions: Record<string, RegExp>[] = [
    { customerName: text },
    { customerEmail: text },
  ];

  const digits = search.replace(/\D/g, "");
  if (digits.length >= 3 && /^[\d\s()+.-]+$/.test(search)) {
    conditions.push({ customerPhone: new RegExp(digits.split("").join("\\D*")) });
  }
  return conditions;
};

class MissedAppointmentService {
  /** Todas as marcações com falta, da mais recente para a mais antiga. */
  getAll = async (): Promise<IAppointment[]> => {
    return AppointmentModel.find({ isMissed: true })
      .select("-cancelToken")
      .sort({ date: -1, time: -1 })
      .populate("serviceId professionalId");
  };

  /** Marcações até hoje, ainda sem falta, de clientes que correspondem à pesquisa. */
  findCandidates = async (search: string): Promise<IAppointment[]> => {
    return AppointmentModel.find({
      isMissed: { $ne: true },
      date: { $lte: todayInLisbon() },
      $or: buildCustomerSearch(search),
    })
      .select("-cancelToken")
      .sort({ date: -1, time: -1 })
      .limit(CANDIDATES_LIMIT)
      .populate("serviceId professionalId");
  };

  /** Uma marcação só pode ter falta a partir do próprio dia. */
  isInFuture = (appointment: IAppointment): boolean =>
    appointment.date > todayInLisbon();

  setMissed = async (
    id: string,
    isMissed: boolean
  ): Promise<IAppointment | null> => {
    return AppointmentModel.findByIdAndUpdate(id, { isMissed }, { new: true })
      .select("-cancelToken")
      .populate("serviceId professionalId");
  };

  countByEmail = async (email: string): Promise<number> => {
    return AppointmentModel.countDocuments({
      customerEmail: email,
      isMissed: true,
    }).collation(EMAIL_COLLATION);
  };

  /** Remove todas as faltas de um cliente. */
  resetByEmail = async (email: string): Promise<number> => {
    const result = await AppointmentModel.updateMany(
      { customerEmail: email, isMissed: true },
      { isMissed: false }
    ).collation(EMAIL_COLLATION);
    return result.modifiedCount;
  };
}

export default new MissedAppointmentService();
