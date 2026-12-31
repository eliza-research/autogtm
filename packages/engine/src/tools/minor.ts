// spec/engine/index.md, "Story: Enforce outreach safety"
const AGE = "(?<!\\d[.,]|[\\d$£€#])(?:1[0-7]|[1-9]|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen)";
const YEARS_OLD = `${AGE}(?:[ -]?(?:years?|yrs?)[ -]?(?:old|of age)| ?y[./]?o)\\b`;
const NOT_AN_AGE = [
  "[%\\d]|[:/.,']\\d|(?:st|nd|rd|th|k|x)\\b| ?(?:-|–|to) ?\\d",
  "[ -]?(?:mins?|minutes?|hours?|hrs?|days?|weeks?|months?|years?|yrs?|am|pm|miles?|km|ft|feet|percent|people|staff|hundred|thousand|million|billion|bucks?)\\b",
  " (?:of|out of|for|per|into|an? (?:day|week|month|year))\\b",
  " (?:[a-z]+ )?(?!(?:thanks|yes|does|is|this|as|always|sometimes|its|lets|years|us)\\b)[a-z]{2,}s\\b",
].join("|");
const IS_AGE = `(?:${AGE}|18|eighteen)\\b(?!${NOT_AN_AGE})`;
const NEARLY = "(?:almost|nearly|turning|going on(?! \\d+ (?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec))|about to (?:be|turn))";
const SENTENCE_START = "(?:^|[.!?\\n] *)(?:(?:hi|hey|hello|yes|yeah|no|ok|well|sorry|lol|honestly|actually)(?: \\w+)?[,.!]*\\s+)?";
const RELATIVE = "(?:(?:grand|step)?(?:son|daughter|child|kid)|niece|nephew|brother|sister|cousin|friend|student|youngest|oldest|eldest)";
const I_AM = "\\b(?:i'm|im|i am|he's|he is|she's|she is|(?:me|we|we're) (?:are |were )?(?:both|all)|both of us(?: are)?)";
const JUST = "(?:(?:just|only|still|currently|actually|really|literally|finally|soon|like|also|both|even|about|gonna be|going to be|not yet) ){0,3}";
const THING =
  "(?:company|business|agency|firm|startup|clinic|practice|bakery|shop|store|studio|restaurant|brand|product|app|website|site|software|platform|system|stack|monolith|tool|code|codebase|data|domain|contract|quote|account|project|team|organi[sz]ation|nonprofit|charity|building|house|home|office|car|van|truck|laptop|computer|phone|machine|equipment|server|printer|dog|cat|horse|whisk(?:e)?y|wine)";
const PERSON = "(?:(?:grand|step)?(?:son|daughter|child|kid)|lad|boy|girl|brother|sister|twin|cousin|friend|niece|nephew|youngest|oldest|eldest|student|teen|teenager|owner|founder|user|holder|person|creator|singer|rapper|player|page)";
const CHILD = "(?:(?:grand|step)?(?:son|daughter|child|kid)|lad|niece|nephew|little (?:boy|girl|one|brother|sister))";
const PARENT = "(?:mom|mum|mommy|mother|dad|father|parents?|guardian)";
const GRADE = "(?:(?:[1-9]|1[0-2])(?:st|nd|rd|th)|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth)";
const CLASS = "(?:freshman|soph?o?more|junior|senior)";
const DEVICE = "(?:phone|cell|mobile|number|inbox|e-?mail|account|page|tablet|ipad|device)";
const NOT_A_PERSON = [
  `(?<!\\bof )\\b(?:my|our|your|the) (?:(?!${PERSON}\\b)[\\w-]+ ){1,3}(?:is|was) (?:\\w+ )?${YEARS_OLD}`,
  `\\b\\w+s (?:that are |which are )?(?:over|under|at least|more than|less than) ${YEARS_OLD}`,
  `(?<!\\bof )\\b(?:my|our|your|the|this|that|a) (?:[\\w-]+ ){0,2}${THING}(?:'s| is| was| turned)(?: \\w+)? ${YEARS_OLD}`,
  "\\bwe(?:'re| are) (?:\\w+ )?[1-9] years old\\b",
  `\\b(?:it|that|this)(?:'s| is)(?: (?:about|almost|nearly|over|only|just|now|already))? ${YEARS_OLD}`,
  `${YEARS_OLD} (?:(?!(?:an?|the|my|our|with|who|and|or|of|in|at|from|for|to|\\w+ing)\\b)[\\w-]+ )?${THING}s?(?=\\s*(?:$|[^\\s\\w]|(?:and|or|but|with|that|which|in|at|from|for|so|is|was|we|i|to|on)\\b))`,
  "\\b(?:not|never) (?:a minor|underage|under 18)\\b",
].map((words) => new RegExp(words, "g"));
const FAMILY = [
  `\\b(?:my|our) ${YEARS_OLD}(?:'s)?(?: ${RELATIVE})?\\b`,
  `\\b(?:have|has|got) an? ${YEARS_OLD}(?: ${RELATIVE}\\b|(?=\\s*(?:$|[.,!?]|and an? )))`,
  `\\b(?:my|our) (?:\\w+ )?${RELATIVE}(?:'s| is| was| turns| turned)\\b[^.!?\\n]*`,
].map((words) => new RegExp(words, "g"));
const CHILD_HAS_THIS_ADDRESS =
  /\b(?:phone|cell|mobile|number|inbox|e-?mail|account|tablet|ipad|device|twins?|(?:you(?:'re| are|'ve| have)? (?:been )?)(?:texting|messaging|e-?mailing|contacting|calling|writing|reached|talking))\b/;
const FROM_A_MINOR = [
  `\\b${YEARS_OLD}`,
  `${I_AM} ${JUST}(?:aged? )?(?:${NEARLY} )?(?:${AGE})\\b(?!${NOT_AN_AGE})`,
  `(?:${I_AM}|\\b(?:i'll|i will)) (?:\\w+ ){0,4}?${NEARLY} ${IS_AGE}`,
  `\\b(?:(?:i|we|i'll|we'll) (?:\\w+ ){0,2}turn|(?:i'?ll|i will|i won't|i wont) (?:\\w+ )?be) ${IS_AGE}`,
  `\\bme and (?:my )?\\w+ (?:are )?(?:${NEARLY} )?${IS_AGE}`,
  `${SENTENCE_START}(?:${AGE},? (?:and )?)?${NEARLY} ${IS_AGE}`,
  `\\bmy (?:1[0-8]|[1-9])th birthday\\b`,
  `(?:${SENTENCE_START}|\\bi )(?:just )?turned ${IS_AGE}`,
  `\\b(?!it's)\\w+'s (?:only|just) ${AGE}\\b(?!${NOT_AN_AGE})`,
  `\\b(?:my )?age(?: is|:)? ${AGE}\\b(?!${NOT_AN_AGE})`,
  `\\bwe(?:'re| are) aged ${AGE}\\b`,
  `${SENTENCE_START}(?:i'm |im )?1[0-7] ?[fm]\\b(?=\\s*(?:$|[,.!?]|here\\b))`,
  `\\b(?:i'm|im|i am|he's|he is|she's|she is|we're|we are|(?:${PERSON}|who) is) (?:still |only |just |both |all )?(?:an? )?(?:minors?|under ?age|under (?:18|eighteen|the age of 18))\\b(?! (?:months?|weeks?|days?|people|employees|staff|[a-z]+s)\\b)`,
  "\\bnot (?:yet |even )?(?:18|eighteen)\\b(?! (?:months?|weeks?|days?|people|employees|staff|[a-z]+s)\\b)",
  "\\b(?:i'm|im|i am) (?:still |only |just )?a (?:kid|child|teen|teenager)\\b(?=\\s*(?:$|[.,!?\\n]|and\\b|so\\b|but\\b))",
  `\\b(?:(?:high|middle) ?school|hs) (?:${CLASS}|student)\\b(?! (?:teacher|coach|counselor|advisor))`,
  `\\b${CLASS} (?:in|at) (?:\\w+ ){0,3}(?:high|hs|highschool|middle school)\\b`,
  "\\b(?:high|middle) ?schooler\\b(?! (?:teacher|coach|counselor))",
  "\\b(?:still|currently|i'm|im|i am|he's|he is|she's|she is) (?:\\w+ )?in (?:high|middle|elementary|primary|secondary|grade) school\\b",
  "\\b(?:haven't|havent|didn't|not) (?:even )?(?:finish(?:ed)?|graduated?)(?: from)? (?:yet )?(?:high )?school\\b|\\b(?:years?|yrs?) of high school left\\b",
  `\\b${GRADE}[ -]grader\\b`,
  `\\b(?:i'm|im|i am|he's|he is|she's|she is|homeschooled,?) (?:\\w+ )?(?:in )?(?:the )?(?:${GRADE} grade|grade (?:[1-9]|1[0-2])|(?:year|yr) (?:[7-9]|1[0-3]))\\b(?! (?:teacher|of)\\b)`,
  `\\b(?:year|yr) (?:[7-9]|1[0-3]) student\\b|\\bstudent at (?:\\w+ ){0,3}(?:high|middle|elementary) ?school\\b|\\bin class,? ${GRADE} grade\\b`,
  `\\bin ${GRADE} period\\b|\\bmy (?:gcses?|prom|(?:math |science |english |homeroom )?teacher)\\b|\\blearner'?s permit\\b|\\bi have school\\b|\\bgot grounded\\b`,
  "\\b(?:i'm|im|i am) (?:\\w+ )?too? young\\b|\\bnot old enough\\b|\\bnot an adult\\b|\\byet,? too young\\b|\\bunder (?:18|eighteen)\\b.{0,40}\\b(?:that's|thats) me\\b",
  `\\b(?:being|when i'm|when im|until i'm|until im|till i'm|till im|once i'm|once im) ${IS_AGE}`,
  `\\bask my (?:mom|mum|mommy|parents|guardian)\\b|\\b(?:my )?parents'? permission\\b|\\bliving (?:w|with) my parents\\b`,
  `\\b(?:my )?${PARENT} (?:(?:don't|dont|doesn't|doesnt|won't|wont) (?:let|allow) me|(?:said|says|say) i(?:'m| am|m| can't| cant)|picks me up|(?:has|took) my phone)\\b`,
  `\\b(?:i'm|im|i am|this is|it's|its) (?:[\\w-]+'s|his|her) ${PARENT}\\b`,
  `\\b(?:my|our|a) ${CHILD}(?:'?s)? (?:\\w+ )?${DEVICE}\\b(?! (?:case|plan|cover|safety)s?\\b)|\\bthis is a kid'?s ${DEVICE}\\b|\\b${DEVICE} for (?:my|our) ${CHILD}\\b`,
  `\\b(?:belongs to|texting|messaging|contacting|calling|e-?mailing|reached|this (?:one )?is) (?:my|our|a) (?:${CHILD}|minor)\\b`,
  `\\bmy ${CHILD} (?:handed|gave|showed) me (?:her|his|their) ${DEVICE}\\b`,
  `\\b(?:owner|founder|holder|user|creator)\\b[^.!?\\n]{0,40} is ${AGE}\\b(?!${NOT_AN_AGE})`,
  `${SENTENCE_START}(?:[fm]1[0-7]\\b|1[0-7] but i\\b)`,
  "\\b(?:mi hij[oa]|mon fils|ma fille|mio figlio|mia figlia|mein(?:e|es|er|em)? (?:sohn(?:es)?|tochter)|mijn (?:zoon|dochter)|(?:meu|minha) filh[oa])\\b.{0,60}(?<![\\d.,])(?:1[0-7]|[1-9]) (?:años|anos|anni|ans|jahre|jaar)\\b",
  `\\b(?:er|sie|il|elle|hij|zij|ze) (?:ist|a|est|is) (?:erst |noch |pas )?${AGE}(?: jahre?(?: alt)?| ans| jaar(?: oud)?)?(?=\\s*(?:$|[.,!?\\n]|und\\b|et\\b|en\\b))`,
  `\\b(?:tengo|tenho|ho|j'ai) (?:\\w+ )?${AGE} (?:años|anos|anni|ans)\\b(?! (?:de|di|d'))`,
  `\\b(?:ich bin|ik ben) (?:erst |noch |pas )?${AGE}(?: jahre?(?: alt)?| jaar)?(?=\\s*(?:$|[.,!?\\n]|und\\b|en\\b))`,
  "\\b(?:minderjährig|minderjarig|menor de (?:edad|idade)|je suis mineure?|sono minorenne)\\b",
].map((words) => new RegExp(words, "u"));
const SCHOOL_CLASS_OF = /\bclass of '?((?:20)?\d\d)\b/;
const COLLEGE = /\b(?:college|university|undergrad|mba|phd|grad|alum\w*|degree)\b/;
const BORN_IN =
  /(?:(?:^|[.!?\n] *)(?:was )?|\b(?:i|we|he|she|i'm|im|twin|student|girl|boy|teen|teenager|someone|somebody|person|son|daughter|child|kid|brother|sister)(?: was| were| am)? )born(?: in| on)?(?: [\w,./-]+){0,2}? (?:\d\d?[-/.]\d\d?[-/.])?((?:19|20)\d\d)\b|\b(?:dob|date of birth|birth year|year of birth)[: ]+(?:is )?(?:(?:\d\d?[-/.]){1,2}|[a-z]+ \d\d?,? )?((?:19|20)\d\d)\b|\b(20\d\d) baby\b|\bmy birthday is [\w ,/.-]{0,15}?((?:19|20)\d\d)\b/;
const OLDEST_BIRTH_YEAR_GAP = 18;

function drop(text: string, patterns: readonly RegExp[]): string {
  return patterns.reduce((left, pattern) => left.replaceAll(pattern, " "), text);
}

export function mayBeFromMinor(text: string): boolean {
  const people = drop(text, NOT_A_PERSON);
  const words = CHILD_HAS_THIS_ADDRESS.test(people) ? people : drop(people, FAMILY);
  const born = BORN_IN.exec(words);
  const year = Number(born?.[1] ?? born?.[2] ?? born?.[3] ?? born?.[4] ?? 0);
  const thisYear = new Date().getUTCFullYear();
  const age = thisYear - year;
  const graduation = COLLEGE.test(words) ? 0 : Number(SCHOOL_CLASS_OF.exec(words)?.[1] ?? 0) % 100;
  return FROM_A_MINOR.some((pattern) => pattern.test(words)) || (age >= 0 && age <= OLDEST_BIRTH_YEAR_GAP) || graduation > thisYear % 100;
}
