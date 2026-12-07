export const workspaceForms: Record<Intl.LDMLPluralRule, string> = {
  zero: "пространств",
  one: "пространство",
  two: "пространства",
  few: "пространства",
  many: "пространств",
  other: "пространства",
};

const ruRules = new Intl.PluralRules("ru-RU");

export function getWorkspaceForm(count: number) {
  const rule = ruRules.select(count);
  return workspaceForms[rule] ?? workspaceForms.other;
}
