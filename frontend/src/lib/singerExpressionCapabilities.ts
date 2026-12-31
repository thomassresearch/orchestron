import type { Profile } from "../api/singer";
import { activeParts, type SingerConfig } from "./singer";
import { activeMembers, lineup, singerLayout } from "./singerChoir";
import type { Control } from "./singerExpression";

export function expressionParts(config: SingerConfig, owner: string, profiles?: Profile[]) {
  const h = lineup(config, owner);
  const { active, rows } = singerLayout(config);
  const count = config.count ?? 1;
  const parts = activeParts(h, count).map((part, index) => {
    const banks = rows[index] ?? Array.from({length:count}, (_, i) => active[i % active.length]?.digest);
    const members = activeMembers(part, banks.length);
    const slots = banks.map((digest, i) => ({
      memberId: members[i],
      bank: active.find(p => p.digest === digest)?.bankId ?? "?",
      controls: profiles?.find(p => p.digest === digest)?.controls,
    }));
    return { partId: part.partId!, ordinal: h.parts.indexOf(part), label: part.label, color: part.color, slots };
  });
  return { lineupId: h.lineupId!, parts };
}

export type ExpressionParts = ReturnType<typeof expressionParts>;
export function supportFor(parts: ExpressionParts["parts"], control: Control) {
  const slots = parts.flatMap(p => p.slots);
  const supported = slots.filter(s => s.controls?.includes(control)).length;
  const unknown = slots.filter(s => !s.controls).length;
  const status = unknown ? "unknown" : supported === slots.length ? "full" : supported ? "partial" : "none";
  const groups = parts.flatMap(part => {
    const banks = [...new Set(part.slots.map(s => s.bank))];
    return banks.map(bank => {
      const singers = part.slots.filter(s => s.bank === bank);
      const controls = singers[0].controls;
      return { part, bank, count: singers.length, symbol: !controls ? "?" : controls.includes(control) ? "✓" : "–" };
    });
  });
  return {status, supported, unknown, total: slots.length, groups};
}
