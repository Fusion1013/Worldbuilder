/** Whether a fact still holds, and what makes it doubtful (PROSE-TO-STRUCTURE.md §4.3, §5.3). */

export type When = "now" | "past" | "unknown";

const PAST_NEAR = /\b(?:former|formerly|previous|previously|once|ex-|late|used to|no longer|retired|exiled|expelled)(?:\b|$)/i;
const NOW_NEAR = /\b(?:current|currently|now|newest|still|today|remains|present)\b/i;
const ENDED_AFTER = /\b(?:before (?:(?:he|she|they|it) )?(?:\w+ly )?(?:\w+ing|\w+ed|left|died|fell)\b|until\b|no longer\b|up to (?:his|her|their) (?:death|retirement)|for (?:some|a) time\b)/i;

/**
 * Read from the words around the cue. A past-tense word alone decides nothing: "was appointed" and "has served
 * for 30 years" are about now, so "served" by itself is unknown.
 */
export function whenOf(text: string, at: number, cue: string): When {
  const clause = text.slice(0, at).split(/[;:—–]|\bwhere\b|\bwhile\b/).pop()!;
  const near = clause.split(/,| and (?!the )/).pop()!.split(/\s+/).slice(-9).join(" ");
  const after = text.slice(at + cue.length);
  if (/\b(?:to|will|would|could|should) (?:\w+ )?$/i.test(clause)) return "unknown";
  if (PAST_NEAR.test(near) || ENDED_AFTER.test(after)) return "past";
  if (NOW_NEAR.test(near)) return "now";
  const verb = [...near.matchAll(/\b(is|are|was|were|has|have|had|being|became|original)\b/gi)].pop()?.[1].toLowerCase()
    ?? [...clause.matchAll(/\b(is|are|was|were|has|have|had|became|original)\b/gi)].pop()?.[1].toLowerCase();
  if (verb === "has" || verb === "have" || verb === "is" || verb === "are") return /\boriginal\b/i.test(near) && !/\b(?:is|are)\b/i.test(clause) ? "unknown" : "now";
  if (/^(?:served|joined|led|ruled|headed|governed|lived|resided|based|operated)\b/i.test(cue) && !/\bby\b|\bbased\b/i.test(cue)) return "unknown";
  if (verb) return "unknown";
  return "now";
}

/** Is it denied, or only asked? "never joined", "not a member". */
export const isDenied = (text: string, at: number): boolean => text.trimEnd().endsWith("?") || /\b(?:not|never|nor|neither|refused|declined|isn't|wasn't|aren't|doesn't|didn't|without|failed|denied|wants?|wished|hopes?|tried|plans?|planned|attempted|if)\b[^.;⟦]{0,40}$/i.test(text.slice(0, at));

/** Is it said to be uncertain? */
export const isHedged = (text: string): boolean => /\b(?:could be|could have|might|may be|may have|perhaps|possibly|probably|presumably|thought (?:to|that)|believed|rumou?rs?|rumou?red|said to|says? to be|claims?|claimed|allegedly|supposedly|suspected|legends?|legend has it|some say|seems?|appears? to)\b/i.test(text);

/** Is it about a part of the subject? "A smaller branch operates out of …". */
export const isPartial = (text: string, at: number): boolean => /\b(?:branch|branches|chapter|chapters|cell|cells|some|many|most|several|few|part|parts|wing|members|outpost|outposts)\b[^.;,⟦]{0,40}$/i.test(text.slice(0, at));

/** Is it said of somebody else: "a letter from a member of …", "a quarrel with the leader of …"? */
export const isAside = (text: string, at: number, cue: string): boolean => /^(?:members?|leaders?|heads?|rulers?|chief|founders?|native|sons?|daughters?|child|children|father|mother|parents?|capital(?: city| and only city)? of)\b/i.test(cue)
  && /\b(?:from|by|with|against|for|to|of|between|under|among|behind|near|in|at|towards?|outside|around|beyond|his|her|their|its|whose)(?: (?!(?:who|as|and|is|was)\b)[\p{L}'-]+){0,3} ?$/iu.test(text.slice(0, at).replace(/\bone of (?:the|its|their) /gi, ""));
