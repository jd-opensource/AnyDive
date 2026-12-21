package app.anydive.phone;

/** Keep recording status quiet, but surface actual speech and requests for input. */
final class VoiceFeedback {
    static String message(String kind, String state, String text) {
        if (text == null || text.trim().isEmpty()) return "";
        if ("partial".equals(kind) || "caption".equals(kind)) {
            return "听到  " + text;
        }
        if ("notice".equals(kind)) return text;
        if ("status".equals(kind) && "listen".equals(state)
                && !text.startsWith("正在听") && !text.startsWith("实时语音已连接")) return text;
        return "";
    }

    private VoiceFeedback() {}
}
