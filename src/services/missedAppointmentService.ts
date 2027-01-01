import AppointmentModel, { IAppointment } from "../models/appointmentModel";
import { nowInStudio } from "../utils/time";

const CANDIDATES_LIMIT = 30;

// Ignora maiúsculas/minúsculas no email: "Ana@x.pt" e "ana@x.pt" são o mesmo cliente
const EMAIL_COLLATION = { locale: "en", strength: 2 };

const ACCENT_GROUPS = ["aáàâãä", "eéèêë", "iíìîï", "oóòôõö", "uúùûü", "cç", "nñ"];

/** Texto literal → regex que ignora acentos ("jose" encontra "José"). */
const toTextPattern = (text: string): string =>
  Array.from(text.toLowerCase())
    .map((char) => {
      const group = ACCENT_GROUPS.find((g) => g.includes(char));
      if (group) return `[${group}]`;
      return char.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    })
    .join("");

/** Só os dígitos, sem o indicativo de Portugal (+351, 00351 ou 351 + 9 dígitos). */
const toPhoneDigits = (search: string): string =>
  search
    .replace(/[^\d+]/g, "")
    .replace(/^(?:(?:\+|00)351|351(?=\d{9}$))/, "")
    .replace(/\D/g, "");

/**
 * Nome, email ou telefone. Mesmas regras da pesquisa do backoffice (customer-search.ts):
 * todas as palavras têm de aparecer no nome ou no email, por qualquer ordem.
 */
const buildCustomerSearch = (search: string) => {
  const words = search.split(/\s+/).map((word) => new RegExp(toTextPattern(word), "i"));
  const conditions: object[] = [
    {
      $and: words.map((word) => ({
        $or: [{ customerName: word }, { customerEmail: word }],
      })),
    },
  ];

  const digits = toPhoneDigits(search);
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
      date: { $lte: nowInStudio().date },
      $or: buildCustomerSearch(search),
    })
      .select("-cancelToken")
      .sort({ date: -1, time: -1 })
      .limit(CANDIDATES_LIMIT)
      .populate("serviceId professionalId");
  };

  /** Uma marcação só pode ter falta a partir do próprio dia. */
  isInFuture = (appointment: IAppointment): boolean =>
    appointment.date > nowInStudio().date;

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
