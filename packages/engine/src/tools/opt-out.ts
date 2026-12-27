// spec/engine/index.md, "Story: Enforce outreach safety"
const QUOTED_LINE = /^\s*>/;
const QUOTE_INTRO = /\bwrote:\s*$/i;
const FORWARDED_HEADER = /^\s*(?:-{2,}\s*original message|_{10,}\s*$|from:\s)/i;
const OWN_FOOTER = /(?:reply|text|send) stop to (?:opt out|unsubscribe|end|stop)\.?/gi;

const ASKING = "(?:^|[.!,;:\\n]\\s*|\\b(?:please|pls|plz|kindly|just|and|so)\\s+)";
const MAIL = "(?:e-?mails?|messages?|texts?|sms|calls?|mails?|newsletters?|mailings?|spam)";
const SENTENCE_END = "(?=\\s*(?:[.!,;\\n]|$|please|pls|thanks|thank|now|immediately|from you|to me|to this|ever))";
const LEAVING = "(?:unsubscribe|opt out|be (?:removed|unsubscribed|taken off))";
const LATER = "(?! (?:until|till|before|by|on|via|at|during|after|about|unless)\\b)";
const MY_ADDRESS = "(?:my|our|this) (?:[\\w-]+ )?(?:address|e-?mail|name|number|phone)";
const REQUESTS = [
  "\\b(?:unsubscribe|remove|opt) (?:me|us)\\b",
  `\\bunsubscribe ${MY_ADDRESS}\\b`,
  "\\btake me off\\b",
  `\\b(?:take (?:us|${MY_ADDRESS}) off|remove ${MY_ADDRESS} from) (?:of )?(?:(?:your|the|this) )?(?:[\\w-]+ )?(?:lists?|database|mailings?|system|records)\\b`,
  "(?<!(?:don't|dont|not|never) )\\bleave (?:me|us) alone\\b",
  `\\b(?:i|we)(?:'d|'m| would| am| have)? (?:\\w+ )?(?:want|like|wish) to ${LEAVING}${SENTENCE_END}`,
  `\\b(?:i|we)(?:'d|'m| would| am| have)? (?:\\w+ )?(?:want|like|wish) to ${LEAVING} (?:of|from) (?:\\w+ ){0,3}(?:${MAIL}|lists?|communications?|outreach|campaigns?|database)\\b`,
  `\\b(?:how (?:do|can)|can|may) (?:i|we) (?:unsubscribe|opt out)\\b`,
  `${ASKING}(?:remove|delete|erase|scrub) (?:my|our) (?:[\\w-]+ )?(?:address|e-?mail|name|number|phone|contact|data|details|info|information)\\b`,
  "\\blose my (?:number|e-?mail|address)\\b",
  `\\bno (?:more|further) (?:of (?:your|these|those) )?${MAIL}${SENTENCE_END}`,
  `${ASKING}stop (?:with |sending )?(?:me |us )?(?:(?:all|any|of|these|those|this|the|your) ){0,3}${MAIL}\\b`,
  `${ASKING}stop (?:contacting|e-?mailing|messaging|texting|calling|writing|spamming|bothering|harassing)\\b`,
  "\\b(?:stop|quit|cease) (?:contacting|e-?mailing|messaging|texting|calling|writing(?: to)?|sending|spamming|bothering|harassing) (?:me|us)\\b",
  `\\b(?:(?:do not|don't|dont|no longer) (?:wish|want|care)|(?:wish|want) no longer) to (?:receive|get|see) (?:(?:any|more|further|your|these|those|such|of) ){0,3}${MAIL}\\b${LATER}`,
  `\\b(?:do not|don't|dont|no longer) want (?:(?:any|more|further|your|these|those|such|of) ){1,3}${MAIL}\\b${LATER}`,
  "\\b(?:do not|don't|dont|never)(?: ever)? reach out(?: to (?:me|us))?(?: ever)? (?:again|any ?more)\\b",
  `\\b(?:do not|don't|dont|never)(?: ever)? contact (?:me|us)\\b${LATER}`,
  "\\b(?:do not|don't|dont|never)(?: ever)? (?:e-?mail|message|text|call|write|write to) (?:me|us)(?: ever)? (?:again|any ?more)\\b",
].map((request) => new RegExp(request));
const ONLY_A_STOP =
  /^(?:(?:please|pls|plz|kindly|just|ok|okay|yes) )?(?:stop+|stopall|unsubscribe|opt ?out|remove|do not contact|arr[eê]t|parar|abmelden)(?: (?:stop|it|this|now|please|pls|all|e?mails?|thanks|thank you|immediately))*$/;
const ONLY_AN_END = /^(?:end|quit|cancel|revoke)$/;
const POSSIBLE_STOP = new RegExp(
  `\\b(?:stop|unsubscribed?|opt(?:ed|ing)? ?out|do not contact|not interested|no longer interested|no interest|cease|(?:fuck|piss|bugger) off|get lost|no,? thank(?:s| you)|go away|(?<!in (?:my |the |our )?)spam(?:ming|mers?)?|gdpr (?:request|complaint|violation|breach)|dsgvo|right to be forgotten|cease and desist|legal action|harass\\w*|report you|abmelden|austragen|de baja|(?:remove|delete|erase) (?:my|our)|no (?:more|further) ${MAIL}|(?:do not|don't|dont|never)(?: ever)? (?:contact|e-?mail|message|text|call|write)|keine (?:weiteren )?(?:e-?)?mails?)(?![\\p{L}\\p{N}])|\\b(?:d[ée]sabonn|d[ée]sinscri|cancell?ami|afmelden|uitschrijven)`,
  "u",
);

export function ownWords(body: string): string {
  const lines = body.split(/\r?\n/);
  const quotesAreMarked = lines.some((line) => QUOTED_LINE.test(line));
  const end = lines.findIndex((line) => FORWARDED_HEADER.test(line) || (!quotesAreMarked && QUOTE_INTRO.test(line)));
  return (end === -1 ? lines : lines.slice(0, end))
    .filter((line) => !QUOTED_LINE.test(line) && !QUOTE_INTRO.test(line))
    .join("\n")
    .replaceAll(OWN_FOOTER, "")
    .replaceAll("’", "'")
    .trim()
    .toLowerCase();
}

export function readOptOut(subject: string, words: string): "stop" | "unsure" | "no" {
  const texts = [subject, words, words.split("\n")[0] ?? ""];
  const plain = texts.map((text) => text.replaceAll(/[^\p{L}\s]/gu, " ").replaceAll(/\s+/g, " ").trim());
  if (plain.some((text) => ONLY_A_STOP.test(text)) || texts.some((text) => REQUESTS.some((request) => request.test(text)))) return "stop";
  return plain.some((text) => ONLY_AN_END.test(text)) || texts.some((text) => POSSIBLE_STOP.test(text)) ? "unsure" : "no";
}
