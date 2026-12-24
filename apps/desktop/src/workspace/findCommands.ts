// What a command is, and finding one by what's typed (the command palette).
export interface Command {
  /** Stays the same between versions: the ones used lately are remembered by it. */
  id: string;
  group: string;
  label: string;
  about?: string;
  keys?: string;
  checked?: boolean;
  /** Without it, it's only in the shortcut sheet: something the hands do, not a command. */
  run?: () => void;
}

/** The commands that fit what's typed: every word somewhere in it, those that start with it first. */
export function findCommands(list: Command[], typed: string): Command[] {
  const words = typed.toLowerCase().split(/\s+/).filter(Boolean);
  const run = list.filter((c) => c.run);
  if (!words.length) return run;
  const score = (c: Command) => {
    const label = c.label.toLowerCase(), all = `${label} ${c.group} ${c.about ?? ""}`.toLowerCase();
    if (!words.every((w) => all.includes(w))) return -1;
    const phrase = words.join(" ");
    return label === phrase ? 5 : label.startsWith(phrase) ? 4 : label.includes(phrase) ? 3 : words.every((w) => label.includes(w)) ? 2 : words.some((w) => label.includes(w)) ? 1 : 0;
  };
  return run.map((c) => ({ c, s: score(c) })).filter((x) => x.s >= 0).sort((a, b) => b.s - a.s).map((x) => x.c);
}
