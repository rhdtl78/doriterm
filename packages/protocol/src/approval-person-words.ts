/**
 * The words, in English and Korean, by which a screen or a question asks for what only a person gives. They are wide on
 * purpose: one harmless prompt too many for a person rather than one purchase or one secret.
 * The lists are marked pure, so that the web app, which asks none of this, does not load them.
 */

const SECRET =
  "(?:passwords?|passwd|pass ?phrase|passcode|PIN|T?OTP|credentials?|mnemonic|CVV|CVC|card number|(?:seed|recovery|secret) phrase|(?:(?:API|access|auth|authentication|authorization|secret|private|encryption|decryption|signing|license|product|recovery|master|deploy|service|session|bearer|refresh|client|security|SSH|GPG|PGP)[ -])+(?:keys?|tokens?|secret)|(?:(?:2FA|MFA|two-factor|two-step|login|one-time|verification|security|confirmation|backup|recovery|access|auth|authentication|authorization|device|activation|SMS|\\d-digit)[ -])+codes?)";
/** Words that mean a secret only where one is typed: a token may also be a word a model counts. */
const TYPED = "(?:" + SECRET + "|tokens?|secrets?|keys?|codes?)";
// \b knows no Hangul, so what must not follow is named: 암호화 is encryption, 암호문 its result.
const SECRET_KO =
  "(?:비밀 ?번호|암호(?![화문])|패스워드|패스 ?프레이즈|핀 ?번호|PIN ?번호|시크릿|카드 ?번호|인증 ?(?:번호|코드|토큰|키)|보안 ?(?:번호|코드|키)|일회용 ?(?:번호|코드)|(?:2단계|이중) ?인증(?: ?(?:번호|코드))?|복구 ?(?:번호|코드|키|구문|문구)|시드 ?(?:구문|문구)|(?:API|SSH|액세스|접근|비밀|시크릿|개인|마스터|서명|암호화|라이선스|제품) ?(?:키|토큰))";
const TYPED_KO = "(?:" + SECRET_KO + "|토큰|OTP)";
/** What may stand behind the words that ask: `[input is hidden]`, `(hidden)`, `›`, stars. */
const REST = String.raw`(?:\s*[[(][^\])]*[\])])?[^\p{L}\p{N}]*$`;
/** Words behind a secret that make a heading of the line, or a report: `Password rules:`, `Token usage:`, `Password failed:`. */
const HEADING =
  "(?!digits)\\p{L}{3,5}(?<!s)s|used|left|total|count|usage|type|name|length|size|limit|hash|file|field|policy|format|path|table|list|store|parser?|part|line|rule|test|bucket|budget|cost|(?:reset|change)(?! (?:codes?|keys?|PIN)\\b)|cache|flow|scan|prompt|guard|lock|bump|config|module|item|event|kind|tab|hook|helper|shape|order|call|expiry|error|failed|sent|saved|found|lost|kept|given|typed|set|read";
/** Words behind a secret that make a sentence of it: `How the token is read:`. */
const SENTENCE =
  "is|are|was|were|be|been|being|has|had|can|cannot|could|may|must|will|would|should|did|and|or|but|in|out|per|that|which|it|its|as|with|when|if|so|not|never|the|this|an?|by|into|than|then|via|only|still";
const HEADING_KO =
  "규칙|목록|개수|수|사용량|길이|정책|종류|이름|크기|한도|합계|해시|파일|처리|계산|(?:변경|초기화)(?! ?(?:코드|번호|키))|관리|저장|오류|실패|만료|화면|필드|형식|검사|갱신|발급|삭제|교체|캐시|보관|테스트";
/**
 * What may stand between the secret and the colon: whose it is, how it came, a hint in brackets, or a short word, as in `Password please:`,
 * `PIN code:`, `Vault password here:`. Any short word counts, but for those above and the `=` of code.
 */
const BEHIND = String.raw`(?: (?:for|of|to|from|on|at|again)\b(?:[^?？,]|[?？,](?=\S)){0,300}| [[(][^\])]*[\])]|\[[^\]]* [^\]]*\]|, (?:please|now|(?:try )?again)\b| (?:sent|given|shown) (?:to|by|via|in|on)\b[^?？,]{0,300}| (?:via|by) (?:SMS|text|phone|(?:e-?)?mail|app)\b| in (?:hex|base64)\b| (?:required|confirmation|or option|\d+\/\d+)| (?!=|(?:${HEADING}|${SENTENCE}|${HEADING_KO})(?![\p{L}\p{N}]))\S{1,6}){0,2} ?[:：›»]${REST}`;
/** What is wrong with a secret, before it: `Error: invalid token:` is a report. */
const WRONG = "(?:invalid|unexpected|missing|unknown|wrong|incorrect|bad|expired|empty|no|잘못된|틀린|만료된|없는)";
const REPORT = String.raw`(?:\S+ ){0,6}${WRONG} (?:[^\s,.]+ ){0,2}(?:${TYPED}|${TYPED_KO})(?: [^\s,.]+){0,3} ?[:：]`;
/**
 * Where a prompt begins: with the line, or behind what ended before it, as in `Sorry, try again. Password:`. There, these
 * are none: a report, a value that opens behind the colon (`{ url: "", token: "" }`, `12: secrets: {`), a line of a file
 * (`src/a.ts:12: token:`) and a shell in a folder (`~/token ›`).
 */
const FILE_LINE = String.raw`(?<!\.(?:[cm]?[jt]sx?|py|rs|go|rb|java|kt|swift|cs|c|h|cpp|php|md|ya?ml|json|toml|sh|txt|env):\d{1,6}(?::\d{1,5})?)`;
const BEGIN = String.raw`(?:^|${FILE_LINE}[:：.!?;…)\]|] (?!${REPORT})(?!.*(?:[:：] ?["'\x60{]|[~/]\S* ?[›»])))[^\p{L}\p{N}]*`;
/** The last line of a program that takes a secret, or the name that goes with one: `[sudo] password for someone:`, `새 암호:`, `? Enter your token`, or the bare word. */
const SECRET_ENTRY = /* @__PURE__ */ (() => [
  new RegExp(
    String.raw`${BEGIN}(?:(?:\S+ )?(?:username|login|아이디)(?: for [^?？]*)?|e-?mail(?: address)?|이메일(?: ?주소)?) ?[:：]$`,
    "iu",
  ),
  new RegExp(String.raw`\bwhat(?:'s| is) your\b.{0,40}\b${TYPED}\b[?？:：]*$`, "iu"),
  new RegExp(
    String.raw`${BEGIN}(?:\S*[^\s:：] ){0,6}(?:\S*[^\p{L}\p{N}\s])?(?:${SECRET}|tokens?|secrets?|\S{0,8}${TYPED_KO}(?: ?번호)?)${BEHIND}`,
    "iu",
  ),
  // In capitals, as programs name what they ask for, it is one behind any number of words; so is a password by itself.
  new RegExp(String.raw`(?<= )(?:Pass(?:word|phrase|code)|PASSWORD|PIN|OTP)${BEHIND}`, "u"),
  new RegExp(
    String.raw`(?<!\b${WRONG} )(?<=[^\s:：] )pass(?:word|phrase|code)(?: for [^?？]{0,300})? ?[:：]${REST}`,
    "u",
  ),
  new RegExp(
    String.raw`^[^\p{L}\p{N}]*(?:please )?(?:enter|type|paste|input|insert|provide|confirm|repeat|retype)\b(?! keys?\b[^:：]*$).{0,60}\b${TYPED}\b(?: (?:to|for|from|of|on|in|at|and|below|here|again|now|sent|shown|displayed|received|that|you|we)\b.{0,260})?${REST}`,
    "iu",
  ),
  new RegExp(
    String.raw`^[^\p{L}\p{N}]*(?:(?:your|the|new|current|old|master|again) )*(?:${SECRET}|token)${REST}(?<![.…"'”’])`,
    "iu",
  ),
  new RegExp(
    String.raw`^[^\p{L}\p{N}]*(?:(?:새|새로운|현재|기존|이전|관리자|마스터) )*${SECRET_KO}${REST}(?<![.…"'”’])`,
    "iu",
  ),
  new RegExp(
    String.raw`^[^\p{L}\p{N}]*(?:\S+ ){0,4}${TYPED_KO}[을를]? ?(?:다시 )?(?:입력|붙여)\S*(?: \S{1,4})?${REST}`,
    "iu",
  ),
])();
const ACCOUNT = [
  /\b(?:which|what)(?: [^\s?]+){0,3} (?:account|organi[sz]ation)s?\b|\b(?:select|choose|pick|switch|use)\b.{0,60}\b(?:account|organi[sz]ation)s?\b/i,
  /(?:어느|어떤|무슨|다른) (?:\S+ )?(?:계정|조직)/,
  /(?:계정|조직)(?:[을를]|으?로)? ?(?:선택|고르|골라|고를|전환|바꾸|바꿀|변경|로그인|사용(?:할|하시)|쓸까|쓰시|할까|하시|할래)/,
];
const OTHERS = /* @__PURE__ */ (() => [
  /^(?:log|sign) ?in\b|\b(?:want|like|need) to (?:log|sign) ?in\b/i,
  /^로그인$|로그인 ?(?:할|하시|하겠|하세|합니|해 ?[주줘]|해야|이 필요)/,
  new RegExp(String.raw`\b(?:enter|paste|type|provide|share|give|use|what(?:'s| is))\b.{0,40}\b${SECRET}\b`, "i"),
  /\b(?:enter|paste|provide|share) (?:(?:the|your|a|an) )?(?:[\w.-]+ )?(?:token|secret|key|code)\b/i,
  new RegExp(String.raw`${SECRET_KO}.{0,12}(?:입력 ?[하해할]|붙여|알려|적어|보내|넣어|주세요|무엇|뭐|뭔)`, "i"),
  /토큰.{0,6}(?:입력 ?[하해할]|붙여|알려|보내)/,
])();
/** Code about payments is no payment: what the word names there, right behind it. */
const PART = String.raw`(?!\.\w| ?(?:tables?|modules?|schemas?|columns?|class(?:es)?|handlers?|components?|models?|tests?|folders?|files?|endpoints?|paths?|scripts?|names?)\b)`;
const PART_KO = "(?!별| ?(?:모듈|테이블|표|스키마|컬럼|열|클래스|핸들러|컴포넌트|모델|테스트|폴더|파일))";
/** Whatever can mean spending: money, a plan, a subscription, an upgrade, a renewal, credits, a top-up or an order. */
const SPENDING = /* @__PURE__ */ (() => [
  new RegExp(
    String.raw`(?<![\w/.])(?:buy(?:s|ing)?|purchas(?:e|es|ed|ing)|pay(?:s|ing|ments?)?(?! (?:a round|attention)\b)|paid|subscri(?:be|bes|bed|bing|ptions?)|(?<!\d\.\d\S* )upgrad(?:e|es|ing)(?! (?:\S+ ){0,3}(?:to|from) v?\d+\.\d)|renew(?:s|ed|al|als|ing)?|credits?|billing|billed|invoices?|top[ -]?up|recharge|refill|donat(?:e|ion)|membership|pricing|price|fees?|funds|overages?|trial|pay-as-you-go)\b${PART}`,
    "i",
  ),
  /\b(?:extra|additional|more) (?:usage|seats?|quota)\b|\badd\b.{0,20}\bseats?\b|\b(?:charge|charged) (?:me|you|my|your|the card|to)\b/i,
  /\b(?:change|switch|switching|downgrade|move|choose|select|pick|which|your|another|other|different|paid|free|pro|max|plus|team|business|enterprise|premium|basic|starter|monthly|annual|yearly|higher|bigger|better|larger)(?: to)?(?: (?:a|an|the|your|another|different|higher|bigger|better|larger|paid|pro|max|plus|team))* (?:plan|tier)\b(?! ?(?:files?|mode|above|below|names?)\b)/i,
  /\b(?:[Tt]o|[Gg]et|[Uu]se|[Tt]ry|[Gg]o|[Ww]ith) (?:the )?(?:Pro|Max|Plus|Premium|Enterprise)(?=[\s.!?]*$| (?:plan|tier|subscription)\b)/,
  /\bunlock (?:more|higher|all|full|the full|extra|additional|premium|pro|unlimited)\b|\bhigher limits?\b|\bextend\b.{0,20}\b\d+ (?:days?|weeks?|months?|years?)\b|\bmy balance\b/i,
  /잔액|카드로 ?(?:계속|진행|결제)/,
  /\b(?:place|confirm|submit|complete) (?:(?:the|your|this|my) )?(?:order|checkout)\b|\border now\b|\b(?:proceed|go|continue) to checkout\b/i,
  /[$€£₩¥]\s?\d|\b\d[\d,.]{0,20} ?(?:USD|EUR|GBP|KRW|JPY|dollars?|euros?|won)\b/i,
  new RegExp(
    `(?:결제|구독|구매|구입|업그레이드|유료|요금|크레딧|충전|환불|멤버십|좌석 ?(?:추가|구매|늘리)|추가 ?좌석|청구|납부|송금|후원|무료 ?체험|추가 ?사용량)${PART_KO}`,
  ),
  /(?:요금제|플랜|이용권|정기권|기간)[을를은는]? ?(?:바꾸|바꿀|바꿔|변경|전환|올리|올릴|올려|선택|고르|연장)|(?:상위|다른|높은|프로|맥스|프리미엄) ?(?:요금제|플랜)/,
  /(?:기간|계약|라이선스|이용권|요금제|플랜|자동|정기)[을를]? ?갱신|^(?:지금 |바로 )?갱신(?:하기|할게요?)?$/,
  /주문 ?(?:할|하시|하기|하겠|해 ?[주줘]|넣|완료|확정|을 (?:넣|완료|확정))/,
  /\d[\d,]{0,20} ?[만천]? ?(?:원|달러|유로|엔)(?=$|[\s.,?!/]|[을이에씩]|으로|입니다)/,
])();

/** One spelling of a text: a syllable may come as its letters, and a space may be any. */
const spelled = (text: string): string => text.normalize("NFC").replaceAll(/\s+/g, " ").trim();

/**
 * How much of a last line is read at once. The core joins the rows a line was wrapped to, so one can be as long as a screen
 * holds, and the patterns take time that grows with the square of it. Runs of signs or spaces are shortened first. Of a line
 * that is longer still, its end is read as it is, and again with every path and address in it shortened; where it ends as a
 * prompt does, its beginning and its end are read together too.
 */
const READ = 300;
const LONG_RUN = /[^\p{L}\p{N}]{41,}/gu;
const LONG_WORD = /\S{101,}/g;
const PROMPT_END = /* @__PURE__ */ new RegExp(`[:：›»]${REST}`, "u");
function readings(line: string): string[] {
  const whole = line.replaceAll(LONG_RUN, (run) => run.slice(0, 20) + run.slice(-20));
  if (whole.length <= READ) return [whole];
  const brief = whole.replaceAll(LONG_WORD, (word) => word.slice(0, 50) + word.slice(-50));
  const found = [whole.slice(-READ), brief.slice(-READ)];
  if (brief.length > READ && PROMPT_END.test(found[1] ?? ""))
    found.push(brief.slice(0, READ / 2) + brief.slice(-READ / 2));
  return found;
}

/** Whether this last line of a screen waits for a secret. */
export function asksSecret(line: string): boolean {
  const read = readings(spelled(line));
  return SECRET_ENTRY.some((words) => read.some((text) => words.test(text)));
}

/** Whether this text asks which account to use. */
export const asksAccount = (text: string): boolean => ACCOUNT.some((words) => words.test(spelled(text)));

/** Whether a question, or one of its answers, is about an account, a sign-in or a secret. */
export const isPersonsMatter = (text: string): boolean =>
  asksAccount(text) || OTHERS.some((words) => words.test(spelled(text)));

/** Whether this text can mean spending money, or changing what is paid for. */
export const canSpend = (text: string): boolean => SPENDING.some((words) => words.test(spelled(text)));
