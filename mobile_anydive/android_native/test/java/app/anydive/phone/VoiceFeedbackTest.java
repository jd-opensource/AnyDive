package app.anydive.phone;

public final class VoiceFeedbackTest {
    private static void check(boolean pass) {
        if (!pass) throw new AssertionError();
    }
    public static void main(String[] args) {
        check(VoiceFeedback.message("partial", "", "").isEmpty());
        check(VoiceFeedback.message("caption", "", "打开相机").contains("打开相机"));
        check(VoiceFeedback.message("partial", "", "打开").contains("打开"));
        check(!VoiceFeedback.message("notice", "", "待核对收件人").isEmpty());
        check(!VoiceFeedback.message("status", "listen", "未识别到指令，请重说").isEmpty());
        check(VoiceFeedback.message("status", "listen", "正在听，随时可以说话").isEmpty());
        check(VoiceFeedback.message("status", "think", "正在理解语音和画面").isEmpty());
    }
}
