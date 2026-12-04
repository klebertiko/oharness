import { tr } from "@/i18n/store";
import { StudioNiloApiError } from "./api";

export interface Failure {
  text: string;
  link?: "providers";
}

/**
 * Error text for a person, always paired with a next action by the caller
 * (spec §3.2). Shared by the Nilo panel and field assist.
 */
export function describeFailure(err: unknown, kind: "plan" | "assist" = "plan"): Failure {
  if (err instanceof StudioNiloApiError) {
    const { error, detail } = err.body;
    if (err.status === 402) return { text: detail ?? tr("nilo.err.budget"), link: "providers" };
    if (error === "plan_invalid") return { text: tr("nilo.err.planInvalid") };
    if (error === "assist_invalid") return { text: tr("nilo.err.assistInvalid") };
    if (error === "payload_too_large") {
      return { text: kind === "plan" ? tr("nilo.err.tooLargePlan") : tr("nilo.err.tooLargeAssist") };
    }
    if (error === "provider_timeout") return { text: detail ?? tr("nilo.err.timeout") };
    if (error === "provider_unavailable") return { text: detail ?? tr("nilo.err.unavailable") };
    if (error === "provider_error") return { text: detail ?? tr("nilo.err.provider") };
    return { text: detail ?? tr("nilo.err.generic", { error: String(error) }) };
  }
  return { text: tr("nilo.err.backend") };
}
