package app.anydive.phone;

import android.text.InputType;

/** Uses only inlined Android constants. Run on a host JVM without a device. */
public final class EditorGuardTest {
    private static final int TEXT = InputType.TYPE_CLASS_TEXT;

    private static void check(boolean value) {
        if (!value) throw new AssertionError();
    }

    public static void main(String[] args) {
        check(EditorGuard.emptyDraft("", 0));
        check(!EditorGuard.emptyDraft(null, 0));
        check(!EditorGuard.emptyDraft("", 1));
        check(!EditorGuard.emptyDraft("", -1));
        check(!EditorGuard.emptyDraft("原有草稿", 0));
        check(!EditorGuard.emptyDraft(" ", 0));
        check(EditorGuard.ordinaryInput(TEXT));
        check(!EditorGuard.ordinaryInput(InputType.TYPE_NULL));
        check(!EditorGuard.ordinaryInput(TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD));
        check(EditorGuard.matches("新正文", "新正文", 0));
        check(!EditorGuard.matches("新正文", "旧草稿", 0));
        check(!EditorGuard.matches("新正文", "新正文", 2));
        check(!EditorGuard.matches("新正文", null, 0));
        check(EditorGuard.wholeSelection(0, 9, 9, 0));
        check(EditorGuard.wholeSelection(9, 0, 9, -1));
        check(!EditorGuard.wholeSelection(0, 8, 9, 0));
        check(!EditorGuard.wholeSelection(0, 9, 9, 1));
        check(!EditorGuard.wholeSelection(1, 9, 9, 0));
        check(!EditorGuard.wholeSelection(0, 0, 0, 0));
        for (int type : new int[] {
                TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD | InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS,
                TEXT | InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD,
                TEXT | InputType.TYPE_TEXT_VARIATION_WEB_PASSWORD,
                InputType.TYPE_CLASS_NUMBER | InputType.TYPE_NUMBER_VARIATION_PASSWORD}) {
            check(EditorGuard.password(type));
        }
    }
}
