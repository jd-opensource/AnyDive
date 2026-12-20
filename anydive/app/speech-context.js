// Recognition hints are vocabulary, never replacement transcripts or commands.
// Keep them in memory for this application session. Nothing here is persisted
// or logged.
const defaults = [
  "AnyDive",
  "DeepSeek",
  "OpenAI",
  "ChatGPT",
  "Google Scholar",
  "Google Chrome",
  "Safari",
  "Firefox",
  "GitHub",
  "arXiv",
  "PDF",
  "API",
];
const maxTerms = 96;
const maxStored = 320;
const maxBytes = 16000;
const surnames = new Set(
  "王李张刘陈杨黄赵吴周徐孙马朱胡郭何高林罗郑梁谢宋唐许韩冯邓曹彭曾肖田董袁潘于蒋蔡余杜叶程苏魏吕丁任沈姚卢姜崔钟谭陆汪范金石廖贾夏韦付方白邹孟熊秦邱江尹薛闫段雷侯龙史陶黎贺顾毛郝龚邵万钱严覃武戴莫孔向汤".split(
    "",
  ),
);
const boundaries = [
  "目前",
  "现在",
  "当前",
  "此前",
  "之前",
  "后来",
  "近日",
  "今天",
  "昨天",
  "教授",
  "博士",
  "老师",
  "导师",
  "同学",
  "先生",
  "女士",
  "院士",
  "研究员",
  "团队",
  "论文",
  "主页",
  "引用",
  "发表",
  "研究",
  "工作",
  "任职",
  "任教",
  "城市",
  "学院",
  "大学",
  "实验室",
  "公司",
  "机构",
  "显示",
  "表示",
  "介绍",
  "说",
  "指出",
  "认为",
  "担任",
  "负责",
  "来自",
  "毕业",
  "获",
  "的",
  "是",
  "在",
  "有",
  "于",
  "与",
  "和",
  "及",
  "等",
  "将",
  "把",
  "被",
  "对",
  "向",
  "为",
  "了",
  "吗",
  "呢",
  "呀",
];
const commonNameFalsePositives = new Set([
  "任教",
  "任何",
  "任务",
  "认为",
  "人员",
  "人工",
  "任职",
  "报告",
  "高管",
]);
const englishStopwords = new Set([
  "a",
  "an",
  "and",
  "are",
  "as",
  "at",
  "be",
  "by",
  "can",
  "do",
  "for",
  "from",
  "has",
  "have",
  "how",
  "i",
  "if",
  "in",
  "is",
  "it",
  "its",
  "me",
  "my",
  "no",
  "not",
  "of",
  "on",
  "or",
  "our",
  "so",
  "that",
  "the",
  "their",
  "them",
  "then",
  "there",
  "these",
  "they",
  "this",
  "those",
  "to",
  "too",
  "up",
  "us",
  "was",
  "we",
  "were",
  "what",
  "when",
  "where",
  "which",
  "who",
  "why",
  "will",
  "with",
  "would",
  "you",
  "your",
]);
const cjk = /[\u3400-\u9fff]/u;
function isCjk(char) {
  return typeof char === "string" && cjk.test(char);
}
function clean(value) {
  return value
    .slice(0, 12000)
    .replace(/```[\s\S]*?```/gu, " ")
    .replace(/https?:\/\/\S+/giu, " ")
    .replace(/\b\S+@\S+\b/gu, " ")
    .replace(/\b(?:sk|ghp|github_pat|hf|AKIA|ASIA)[-_A-Za-z0-9]{4,}\b/gu, " ");
}
function addUnique(list, value) {
  if (!list.includes(value)) list.push(value);
}
function safeTerm(value) {
  if (typeof value !== "string") return "";
  const text = value
    .trim()
    .replace(/^[\s"'“”‘’`]+|[\s"'“”‘’`.:：,，;；]+$/gu, "")
    .replace(/\s+/gu, " ");
  if (text.length < 2 || text.length > 64 || /[\p{Cc}]/u.test(text)) return "";
  if (/\b\w{28,}\b|\d{5,}/u.test(text)) return "";
  return text;
}
function usefulLatin(value) {
  const words = value.toLowerCase().split(/\s+/u).filter(Boolean);
  return words.some((word) => !englishStopwords.has(word));
}
function quoted(value) {
  const found = [];
  const text = clean(value);
  for (const match of text.matchAll(/"([^"\n]{2,64})"/gu)) {
    const item = safeTerm(match[1]);
    if (!item || /[:：=]/u.test(item)) continue;
    if (!usefulLatin(item)) continue;
    if (/\s/u.test(item) && item.split(/\s+/u).length > 4) continue;
    addUnique(found, item);
  }
  for (const match of text.matchAll(
    /(?:“([^”\n]{2,64})”|「([^」\n]{2,64})」|『([^』\n]{2,64})』|`([^`\n]{2,64})`)/gu,
  )) {
    const item = safeTerm(match.slice(1).find(Boolean) || "");
    if (!item || /[:：=]/u.test(item)) continue;
    if (/^[\x00-\x7f]+$/u.test(item) && !usefulLatin(item)) continue;
    if (/\s/u.test(item) && item.split(/\s+/u).length > 4) continue;
    addUnique(found, item);
  }
  return found;
}
function phrases(value) {
  if (typeof value !== "string") return [];
  const text = clean(value);
  const found = quoted(text);
  for (const span of text.match(
    /[A-Za-z][A-Za-z0-9]*(?:['’-][A-Za-z]+)*(?:[ \t]+[A-Za-z][A-Za-z0-9]*(?:['’-][A-Za-z]+)*)*/gu,
  ) || []) {
    // Chinese sentences naturally delimit names such as "Wenqi Shao".
    if (span.split(/\s+/u).length <= 4) {
      const phrase = safeTerm(span);
      if (phrase && usefulLatin(phrase)) addUnique(found, phrase);
      continue;
    }
    // In full English replies, retain capitalized names rather than whole
    // sentences. Apple recommends short domain terms, not generic sentences.
    for (const name of span.match(
      /\b[A-Z][a-z]+(?:[ '-][A-Z][a-z]+){1,3}\b|\b[A-Z]{2,8}\b|\b[A-Z][a-z]+[A-Z][A-Za-z]*\b/gu,
    ) || []) {
      const phrase = safeTerm(name);
      if (phrase && usefulLatin(phrase)) addUnique(found, phrase);
    }
  }
  return found.slice(-40);
}
function trimCjkName(value) {
  let text = value.trim();
  const quotedAccessory = text.match(
    /["“”'‘’`]([\u3400-\u9fff]{2,6})["“”'‘’`]/u,
  );
  if (quotedAccessory) text = quotedAccessory[1];
  text = text.replace(/(?:吗|呢|呀|啊|吧|哦|嘛)+$/u, "");
  return text.length >= 2 && text.length <= 6 && [...text].every(isCjk)
    ? text
    : "";
}
function cjkNames(value) {
  if (typeof value !== "string") return [];
  const text = clean(value);
  const found = [];
  const add = (name) => {
    const trimmed = trimCjkName(name);
    if (
      trimmed &&
      !commonNameFalsePositives.has(trimmed) &&
      !found.includes(trimmed)
    ) {
      found.push(trimmed);
    }
  };
  for (const match of text.matchAll(
    /(?:指的是|说的是|提到的是|名叫|叫做|名为|(?:她|他|作者|导师|老师|用户)(?:是|叫))([^，。！？!?；;\n]{1,24})/gu,
  )) {
    let tail = match[1].trim();
    const pos = tail.lastIndexOf("的");
    if (pos >= 0) tail = tail.slice(pos + 1);
    let cjkRun = tail.match(/^[\u3400-\u9fff]{2,8}/u)?.[0] || "";
    if (cjkRun.length > 4) {
      const tailAfterSurname = cjkRun.slice(1);
      let cut = Infinity;
      for (const boundary of boundaries) {
        const position = tailAfterSurname.indexOf(boundary);
        if (position >= 0 && position <= 2) cut = Math.min(cut, position);
      }
      if (cut === Infinity) continue;
      cjkRun = cjkRun.slice(0, 1 + cut);
    }
    if (cjkRun && surnames.has(cjkRun[0])) add(cjkRun);
  }
  for (const match of text.matchAll(
    /["“”'‘’`]([\u3400-\u9fff]{2,6})["“”'‘’`]/gu,
  )) {
    add(match[1]);
  }
  for (const sentence of text.split(/[。！？!?\n。；;]+/u)) {
    const start = sentence.trim().replace(/^[-*•\d.、\s]+/u, "");
    const first = start[0];
    if (!first || !surnames.has(first)) continue;
    let run = "";
    for (const char of start) {
      if (!isCjk(char) || run.length >= 4) break;
      run += char;
    }
    if (run.length < 2) continue;
    let name = "";
    for (let len = 2; len <= run.length; len++) {
      const rest = start.slice(len, len + 8);
      if (!rest || boundaries.some((boundary) => rest.startsWith(boundary))) {
        name = run.slice(0, len);
        break;
      }
    }
    if (!name && !isCjk(start[run.length] || "")) name = run;
    if (name.length >= 2 && name.length <= 4) add(name);
  }
  return found.slice(-12);
}
function titleCase(value) {
  return value.replace(/\b[a-z]/gu, (letter) => letter.toUpperCase());
}
function variants(value) {
  const term = safeTerm(value);
  if (!term) return [];
  const found = [];
  const add = (item) => {
    const safe = safeTerm(item);
    if (safe) addUnique(found, safe);
  };
  add(term);
  if (!/^[A-Za-z][A-Za-z0-9'’-]*(?: [A-Za-z][A-Za-z0-9'’-]*)*$/u.test(term))
    return found;
  const words = term.split(" ");
  if (words.length > 1) {
    const lower = words.map((word) => word.toLowerCase());
    const reversed = [...words].reverse();
    const reversedLower = [...lower].reverse();
    add(words.join(" "));
    add(lower.join(" "));
    add(reversed.join(" "));
    add(reversedLower.join(" "));
    add(words.join(""));
    add(lower.join(""));
    add(reversed.join(""));
    add(reversedLower.join(""));
    return found;
  }
  add(term.toLowerCase());
  const camel = term.match(/[A-Z]+(?=[A-Z][a-z]|\b)|[A-Z]?[a-z]+|[0-9]+/gu);
  if (camel && camel.length > 1) {
    const lower = camel.map((word) => word.toLowerCase());
    add(camel.join(" "));
    add(lower.join(" "));
    add(camel.join(""));
    add(lower.join(""));
    add([...camel].reverse().join(" "));
    add([...lower].reverse().join(" "));
  }
  return found;
}
function pinyinAliases(syllables) {
  if (!Array.isArray(syllables)) return [];
  const cleanSyllables = syllables
    .filter((part) => typeof part === "string" && /^[a-z]{1,12}$/iu.test(part))
    .map((part) => part.toLowerCase());
  if (!cleanSyllables.length) return [];
  const output = [];
  const add = (value) => {
    const safe = safeTerm(value);
    if (safe) addUnique(output, safe);
  };
  const joined = cleanSyllables.join("");
  const family = cleanSyllables[0];
  const given = cleanSyllables.slice(1).join("");
  add(joined);
  add(titleCase(joined));
  add(cleanSyllables.join(" "));
  if (given) {
    add(`${family} ${given}`);
    add(`${given} ${family}`);
    add(titleCase(`${given} ${family}`));
    add(`${family}${given}`);
    add(`${given}${family}`);
  }
  return output.slice(0, 8);
}
class SpeechContext {
  constructor({ romanize } = {}) {
    this.terms = new Map();
    this.romanize = typeof romanize === "function" ? romanize : null;
    this.romanized = new Map();
  }
  remember(term) {
    const text = safeTerm(term);
    if (!text) return;
    this.terms.delete(text);
    this.terms.set(text, text);
    while (this.terms.size > maxStored)
      this.terms.delete(this.terms.keys().next().value);
  }
  add(text) {
    for (const phrase of phrases(text))
      for (const variant of variants(phrase)) this.remember(variant);
    for (const name of cjkNames(text)) {
      this.remember(name);
      if (!this.romanize) continue;
      let syllables = this.romanized.get(name);
      if (syllables === undefined) {
        try {
          syllables = this.romanize(name);
        } catch {
          syllables = [];
        }
        this.romanized.set(name, syllables);
        while (this.romanized.size > 120)
          this.romanized.delete(this.romanized.keys().next().value);
      }
      for (const alias of pinyinAliases(syllables)) this.remember(alias);
    }
    return this.values();
  }
  values() {
    const output = [];
    const seen = new Set();
    const add = (term) => {
      if (!term || seen.has(term)) return;
      seen.add(term);
      output.push(term);
    };
    for (const term of [...this.terms.values()].reverse()) {
      if (output.length >= maxTerms) break;
      add(term);
    }
    for (const term of defaults) {
      if (output.length >= maxTerms) break;
      add(term);
    }
    while (
      output.length > 1 &&
      Buffer.byteLength(JSON.stringify(output)) > maxBytes
    )
      output.pop();
    return output;
  }
}
module.exports = {
  SpeechContext,
  phrases,
  cjkNames,
  variants,
  pinyinAliases,
  maxTerms,
  maxBytes,
};
