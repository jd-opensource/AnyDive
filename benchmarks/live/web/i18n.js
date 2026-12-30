const chinese = {
  'AnyDive · Live RUA control': 'AnyDive · 实时具身操控台',
  'Live robot control': '实时机械臂操控台',
  'Decision model': '决策模型',
  'Observed frame rate': '实测帧率',
  'Last model request': '最近推理延迟',
  'Requests during motion': '运动中并发规划',
  'Live cameras': '实时相机画面',
  'LIBERO Franka': 'LIBERO 单臂 Franka',
  'RoboDojo Dual ARX-X5': 'RoboDojo 双臂 ARX-X5',
  'All views': '全部视图',
  'Four views': '同步四视图',
  'Workspace': '全局工作台',
  'Table focus': '桌面特写',
  'Wrist close-up': '手腕特写',
  'Left wrist': '左腕特写',
  'Right wrist': '右腕特写',
  'Workspace & wrist synchronized views': '左：全局工作台 · 右：手腕相机（同步双视图）',
  'Workspace, table focus, left wrist, right wrist': '左上工作台 · 右上桌面特写 · 左下左腕 · 右下右腕',
  'Waiting for simulation…': '正在初始化物理仿真…',
  'Camera feed disconnected': '相机画面已断开，正在重连…',
  'Send': '发送',
  'Use scene goal': '填入场景目标',
  'Start voice': '开始语音',
  'Stop voice': '关闭语音',
  'Reset scene': '重置场景',
  'Resetting…': '重置中…',
  'Stop motion': '停止动作',
  'Type or speak a new instruction to redirect mid-motion, or select Stop motion.': '输入文字或开启语音可随时中途改口抢占，或点击「停止动作」急停。',
  'Try “Pick up the orange juice and put it in the basket”': '例如：“把橙汁拿起来放进篮子” 或中途改口 “先移到左侧空篮子上方悬停”',
  'Current task': '当前任务',
  'Ready': '就绪待命',
  'Starting simulation…': '正在启动仿真…',
  'Instruction received': '已接收新指令',
  'Waiting for model…': '等待模型决策…',
  'Thinking during motion': '边运动边推理中',
  'Verifying hold…': '确认悬停保持…',
  'Holding position · Ready for next instruction': '已保持位姿 · 等待下一条指令',
  'Stopped': '已停止',
  'Resetting scene…': '正在重置场景…',
  'Controller disconnected': '控制服务未连接',
  'Instruction': '当前生效指令',
  'No active instruction': '暂无指令（可在左侧输入或语音下达）',
  'Scene default goal': '当前场景默认目标',
  'Latest model action': '最近模型动作',
  'No action yet': '暂无动作',
  'Latest result': '最近执行回执',
  'No result yet': '暂无回执',
  'Motion reached target': '动作已到位',
  'Motion stopped (contact / limit)': '动作碰阻或达步数上限停稳',
  'Holding steady': '稳定保持当前位姿',
  'Scene benchmark goal reached ✓': '已达成场景基准目标 ✓',
  'Session history': '会话记录',
  'Clear context': '清空上下文',
  'Instructions, actions and results appear here.': '指令、模型动作与执行回执会实时显示在这里。',
  'Context cleared. Send a new instruction.': '上下文已清空，请下达新指令。',
  'Session timeline': '实时交互时间轴',
  'Last 45 seconds · China time': '最近 45 秒 · 北京时间',
  'Interruption': '中途打断 / 抢占',
  'No session events yet': '暂无会话事件',
  'Instructions & stops': '指令与急停',
  'Model actions': '模型动作',
  'Results': '执行回执',
  'You': '你',
  'Model': '模型',
  'Result': '回执',
  'Error': '错误',
  'System': '系统',
  'Cancelled the remaining actions for the previous task.': '已实时取消上一任务的剩余动作并切换新目标。',
  'Stop requested.': '已请求紧急停止动作。',
  'Adjusted remaining motion to current robot pose.': '已根据机械臂当前实测位姿自动补偿剩余动作增量。',
  'Resetting simulation scene and robot pose.': '正在重置仿真场景与机械臂初始位姿。',
  'Robot holding position — waiting for your next instruction.': '机械臂已稳定停驻——随时可发送下一条指令。',
  'Scene shifted unexpectedly — reassessing…': '检测到场景突变——正在重新评估…',
  'Action request budget reached': '已达单条指令请求上限',
  'Voice input off': '语音输入已关闭',
  'Opening microphone…': '正在打开麦克风…',
  'Connecting to Realtime…': '正在连接 Realtime 语音流…',
  'Listening. Speak when ready.': '正在聆听，请直接说话下达或改口指令…',
  'Listening…': '正在听…',
  'Transcribing…': '正在转写…',
  'Browser speech active · Speak to send or interrupt': '浏览器实时语音已开启 · 说完即刻发送/打断',
  'Speech recognition not supported in this browser (use Chrome or Edge).': '当前浏览器不支持内置语音识别（请使用 Chrome 或 Edge）。',
  'Microphone disconnected': '麦克风已断开',
  'Voice connection closed. Restart voice input.': '语音连接已关闭，如需使用请重新开启。',
  'Voice session expired. Restart voice input.': '语音会话已超时，请重新开启。',
  'No speech detected. Still listening…': '未检测到有效语音，继续聆听中…',
  'Transcription failed. Continuing the current task.': '语音转写失败，继续执行当前任务。',
  'Paused · Resume or add instructions': '已暂停 · 发送「继续」或补充新指令',
  'Paused · Answering question': '已暂停 · 正在回答提问',
  'Paused · Say resume to continue': '已暂停 · 发送「继续」恢复原任务',
  'Listening · Motion held': '正在聆听 · 动作已悬停',
  'No active task to pause.': '当前没有正在执行的任务。',
  'No task is paused.': '当前没有已暂停的任务。',
  'Resumed task': '已恢复执行任务',
  'Task cancelled': '任务已取消',
  'Task cancelled.': '已取消当前任务。',
  'Idle · No active task.': '空闲待命 · 当前无任务。'
};

const locale = document.querySelector('#locale');
try {
  const saved = localStorage.getItem('anydive.rua.locale');
  if (saved === 'zh-CN' || saved === 'en') locale.value = saved;
} catch {}

function t(text) {
  if (!text || locale.value === 'en') return text;
  if (Object.hasOwn(chinese, text)) return chinese[text];
  const sepIdx = text.indexOf(': ');
  if (sepIdx > 0 && Object.hasOwn(chinese, text.slice(0, sepIdx))) {
    return chinese[text.slice(0, sepIdx)] + '：' + t(text.slice(sepIdx + 2));
  }
  return text;
}

function display(element, text, literal = false) {
  if (!element) return;
  if (literal) delete element.dataset.message;
  else element.dataset.message = text;
  element.textContent = literal ? text : t(text);
}

function localize() {
  document.documentElement.lang = locale.value;
  document.querySelectorAll('[data-message]').forEach(el => {
    el.textContent = t(el.dataset.message);
  });
  for (const attr of ['placeholder', 'title', 'aria-label']) {
    document.querySelectorAll(`[${attr}]`).forEach(el => {
      const key = `data-source-${attr}`;
      if (!el.hasAttribute(key)) el.setAttribute(key, el.getAttribute(attr));
      el.setAttribute(attr, t(el.getAttribute(key)));
    });
  }
}

export { display, locale, localize, t };
