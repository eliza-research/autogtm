// spec/engine/index.md, "Story: Enforce outreach safety"
import { plainText } from "../core/recipients.ts";
import { mayBeFromMinor } from "./minor.ts";

export interface Mail {
  subject: string | null;
  body: string;
}

const QUOTED_LINE = /^\s*>/;
const QUOTE_INTRO = /\bwrote:\s*$/;
const FORWARDED_HEADER = /^\s*(?:-{2,}\s*original message|_{10,}\s*$|from:\s)/;
const OWN_FOOTER = /(?:reply|text|send)\s+stop\s+to\s+(?:opt\s+out|unsubscribe|end|stop)\.?/g;
const REPLY_PREFIX = /^(?:(?:re|aw|antw|sv|vs|tr|wg|fwd?)(?:\[\d+\])?\s*:\s*)+/;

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
  /^(?:(?:please|pls|plz|kindly|just|ok|okay|yes) )?(?:stop+|stopall|unsub|unsubscribe|opt ?out|remove|do not contact|arr[eê]t|parar|abmelden)(?: (?:stop|it|this|now|please|pls|all|e?mails?|thanks|thank you|immediately))*$/;
const ONLY_AN_END = /^(?:end|quit|cancel|revoke|baja|no|nope|hard no|pass|enough|enough already)$/;
const NEVER = "(?:do not|don't|dont|never)(?: ever)?";
const POSSIBLE_WORDS = [
  `stop|unsub|unsubscribed?|opt(?:ed|ing)? ?out|do not contact|not interested|no longer interested|no interest|cease|refrain from|discontinue|knock it off`,
  `(?:fuck|piss|bugger) off|get lost|no,? thank(?:s| you)|go away|leave (?:me|us) (?:alone|be)`,
  `(?<!in (?:my |the |our )?)spam(?:ming|mers?)?|unsolicited|harass\\w*|report you|blocked you|you(?: are|'re) blocked`,
  `gdpr (?:request|complaint|violation|breach)|dsgvo|right to be forgotten|cease and desist|legal action|cancel (?:my|our) subscription`,
  `(?:remove|delete|erase) (?:my|our|me|us)|(?:remove|delete|erase|drop|strike|exclude|take) (?:(?:me|us|this address) )?(?:from|off) (?:(?:your|the|this|all) )?(?:[\\w-]+ )?(?:lists?|database|mailings?|system|records)`,
  `(?:withdraw|revoke) (?:my|our) consent|not consent|permission to (?:contact|e-?mail|message|text|call|write)`,
  `no (?:more|further) ${MAIL}|no more,? please|${NEVER} (?:contact|e-?mail|message|text|call|write|follow up|bother)`,
  `abmelden|austragen|verteiler|lösch(?:en sie|t|e) (?:bitte )?(?:meine|unsere|mich|uns)|(?:hören sie|hör) (?:bitte )?auf|kein(?:e|en)? interesse|keine (?:weiteren )?(?:e-)?mails?|nicht (?:mehr|länger) (?:kontaktieren|anschreiben|schreiben|anrufen)`,
  `de baja|no me (?:interesa|escriban?|contacten?|llamen?|env[ií]en?)|dej(?:e|en|a) de (?:enviar\\w*|escribir\\w*|contactar\\w*|llamar\\w*)`,
  `ne (?:me|nous) (?:contactez|écrivez|appelez|envoyez)|pas intéressée?s?|(?:me|nous) retirer|retirez[- ](?:moi|nous)`,
  `não me (?:contacte|contate|envie|escreva|ligue)m?|(?:sem|não tenho) interesse|non (?:mi|ci) (?:contattate|contatti|scrivete|interessa)|smett(?:a|ete|etela) di`,
  `geen interesse|niet ge[iï]nteresseerd|geen (?:e-?)?mails? meer|hou(?:d)? op|не пишите|не звоните|не интересно`,
];
const POSSIBLE_STOP = new RegExp(
  `(?<![\\p{L}\\p{N}])(?:${POSSIBLE_WORDS.join("|")})(?![\\p{L}\\p{N}])|(?<![\\p{L}\\p{N}])(?:d[ée]sabonn|d[ée]sinscri|cancell?ami|afmelden|uitschrijven|отпис)|停止|退订|退訂|やめて|不要再`,
  "u",
);

function clean(text: string): string {
  return plainText(text).replaceAll("’", "'").replaceAll(OWN_FOOTER, "");
}

function flat(text: string): string {
  return text.replaceAll(/\s+/g, " ").trim();
}

function splitReply(body: string): { own: string; belowQuote: string } {
  const lines = clean(body).split(/\r?\n/);
  const quotesAreMarked = lines.some((line) => QUOTED_LINE.test(line));
  const start = lines.findIndex((line) => FORWARDED_HEADER.test(line) || (!quotesAreMarked && QUOTE_INTRO.test(line)));
  const end = start === -1 ? lines.length : start;
  const join = (part: readonly string[]) => part.filter((line) => !QUOTED_LINE.test(line) && !QUOTE_INTRO.test(line)).join("\n").trim();
  return { own: join(lines.slice(0, end)), belowQuote: join(lines.slice(end)) };
}

function readWish(subject: string, words: string): "stop" | "unsure" | "no" {
  const texts = [subject, words, flat(words), words.split("\n")[0] ?? ""];
  const plain = texts.map((text) => flat(text.replaceAll(/[^\p{L}\s]/gu, " ")));
  if (plain.some((text) => ONLY_A_STOP.test(text)) || texts.some((text) => REQUESTS.some((request) => request.test(text)))) return "stop";
  return plain.some((text) => ONLY_AN_END.test(text)) || texts.some((text) => POSSIBLE_STOP.test(text) || mayBeFromMinor(text)) ? "unsure" : "no";
}

export function readOptOut(reply: Mail, sentToThem: readonly Mail[]): { optOut: "stop" | "unsure" | "no"; words: string } {
  const { own, belowQuote } = splitReply(reply.body);
  const readSubject = (subject: string | null) => flat(clean(subject ?? "").replace(REPLY_PREFIX, ""));
  const subject = readSubject(reply.subject);
  const optOut = readWish(sentToThem.some((mail) => readSubject(mail.subject) === subject) ? "" : subject, own);
  if (optOut !== "no") return { optOut, words: own };
  const ourTexts = sentToThem.flatMap((mail) => [flat(clean(mail.body)), readSubject(mail.subject)]);
  const theirsBelow = ourTexts.reduce((text, ours) => text.replaceAll(ours || " ", " "), flat(belowQuote));
  return { optOut: readWish("", theirsBelow) === "no" ? "no" : "unsure", words: own };
}
