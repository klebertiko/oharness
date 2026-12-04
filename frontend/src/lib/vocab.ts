import { knownKey, type MessageKey, type Vars } from "@/i18n/translate";

type T = (key: MessageKey, vars?: Vars) => string;

/** A port's label in the person's language; the English label stays the identity everywhere else. */
export function portName(t: T, label: string): string {
  const key = knownKey(`canvas.port.${label}`);
  return key ? t(key) : label;
}

/** A block kind's name in the person's language, falling back to the template's own label. */
export function typeName(t: T, type: string, fallback: string): string {
  const key = knownKey(`nilo.type.${type}`);
  return key ? t(key) : fallback;
}