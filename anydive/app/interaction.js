// Recognize explicit requests for an explanation before offering desktop tools.
// Imperative actions keep their existing path, including polite questions such
// as "can you open…?". Other wording is left to the model's intent instructions.
function readOnly(text) {
  if (typeof text !== "string") return false;
  let value = text
    .trim()
    .replace(/[。.!！?？]+$/gu, "")
    .trim();
  if (
    /(?:然后|并且|顺便|再|and then|then)\s*(?:帮我)?(?:打开|点击|搜索|排序|删除|输入|open\b|click\b|delete\b)/iu.test(
      value,
    )
  )
    return false;
  if (
    /^(?:为什么|如何|怎么|怎样|what\b|why\b|how\b|who\b|which\b|where\b|when\b)/iu.test(
      value,
    )
  )
    return true;
  for (let i = 0; i < 3; i++)
    value = value.replace(
      /^(?:请你?|麻烦你?|帮我|能不能|能否|可以|你能|你可以|please\s+|(?:can|could|would) you\s+)\s*/iu,
      "",
    );
  if (
    /^(?:(?:只|就|仅)?(?:说|念|读|告诉我)(?:一下|出)?(?:文章|页面|这篇文章的)?(?:标题|题目|名字|答案|结论|重点|摘要)(?:就行|即可|就好|就可以了)?|简短一点|再短点|只要标题|(?:(?:read|say|tell me) )?(?:just |only )?(?:the )?(?:title|headline|answer|summary)(?: only)?)$/iu.test(
      value,
    )
  )
    return true;
  if (
    /^(?:打开|进入|点击|双击|搜索|查找|筛选|排序|按.{0,20}排序|关闭|保存|发送|删除|输入|滚动|切换|继续|返回|刷新|open\b|go to\b|click\b|search\b|find\b|sort\b|filter\b|close\b|save\b|send\b|delete\b|type\b|scroll\b|switch\b|continue\b|resume\b)/iu.test(
      value,
    )
  )
    return false;
  return (
    /^(?:解释|介绍|说明|总结|分析|概括|评价|比较|告诉我|说说|explain\b|summari[sz]e\b|describe\b|tell me\b|compare\b)/iu.test(
      value,
    ) ||
    /(?:是什么|什么意思|做什么|研究什么|有哪些|有什么|哪一|哪年|多少|多久|区别|原因|为什么|如何|怎么样|谁|了吗|了么|有没有|是否|吗$|么$|呢$)/u.test(
      value,
    )
  );
}
function resume(text) {
  return (
    typeof text === "string" &&
    /^(?:继续(?:吧|啊|执行|任务|刚才的任务)?|接着做|continue(?: task)?|resume|go on)[。.!！?？]*$/iu.test(
      text.trim(),
    )
  );
}
function replyKind(text, { readOnly = false, acted = false } = {}) {
  if (readOnly) return "answer";
  // A model reply is conversational speech unless it is a routine completion
  // notice or actions were actually executed for this turn. A clarification
  // round is still an answer when no follow-up action ran.
  const completion =
    /^(?:(?:已|已经|操作已|任务已|处理已)(?:完成|打开|关闭|保存|发送|删除|切换|点击|输入|执行)|(?:操作|任务|处理)(?:完成|结束)|(?:完成|打开|关闭|保存|发送|删除|切换|点击|输入|执行)(?:了|完毕|成功)|已结束|预览|已暂停|done\b|completed\b|opened\b|closed\b|saved\b|sent\b|deleted\b|switched\b|preview\b|paused\b|(?:I(?:'ve| have)?\s+)(?:opened|closed|saved|sent|deleted|completed)\b)/iu;
  const value =
    typeof text === "string" ? text.trim().replace(/^[*_]+/u, "") : "";
  const plain = value.replace(/[。.!！?？]+$/u, "");
  if (
    !value ||
    /^(?:完成|结束|搞定|done|completed|ok)$/iu.test(plain) ||
    completion.test(value) ||
    acted
  )
    return "result";
  return "answer";
}
const instructions =
  " When a user narrows an answer (for example, “说标题就行”), use the prior answer and reply only with the requested detail. Voice and text can be either conversation or a request to act. For questions, explanations, summaries or comparisons about the current page or previous result, answer using the current screenshot and conversation. Do not click, type, navigate or continue an earlier task just to answer. Explain when the visible evidence is insufficient. Only use desktop tools when the latest user request calls for an action.";
const answerOnly =
  "Honor concise follow-ups such as “说标题就行” by returning only the requested title. Answer the user's current question using the conversation and current screenshot when available. This is a read-only conversation turn: do not operate the desktop or resume earlier actions. Keep any unfinished task paused. If the visible evidence is insufficient, say so or ask one clarifying question. Use the user's language.";
module.exports = {
  readOnly,
  resume,
  replyKind,
  instructions,
  answerOnly,
};
