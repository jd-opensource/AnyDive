package app.anydive.phone;

import android.text.InputType;

/** Policy for the optional accessibility input connection. No text or editor is retained. */
final class EditorGuard {
    private EditorGuard() {}

    static boolean password(int type) {
        int kind = type & InputType.TYPE_MASK_CLASS;
        int variation = type & InputType.TYPE_MASK_VARIATION;
        if (kind == InputType.TYPE_CLASS_NUMBER)
            return variation == InputType.TYPE_NUMBER_VARIATION_PASSWORD;
        return kind == InputType.TYPE_CLASS_TEXT
                && (variation == InputType.TYPE_TEXT_VARIATION_PASSWORD
                        || variation == InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD
                        || variation == InputType.TYPE_TEXT_VARIATION_WEB_PASSWORD);
    }

    static boolean ordinaryInput(int type) {
        int kind = type & InputType.TYPE_MASK_CLASS;
        return !password(type) && (kind == InputType.TYPE_CLASS_TEXT
                || kind == InputType.TYPE_CLASS_NUMBER || kind == InputType.TYPE_CLASS_PHONE
                || kind == InputType.TYPE_CLASS_DATETIME);
    }

    static boolean matches(String expected, CharSequence actual, int offset) {
        return expected != null && !expected.isEmpty() && actual != null
                && offset <= 0 && expected.contentEquals(actual);
    }

    static boolean writing(String cmd) {
        return "type".equals(cmd) || "replace".equals(cmd);
    }

    // Query with one character on either side. A partial selection would leave
    // material from the previous message in the outgoing reply.
    static boolean wholeSelection(int start, int end, int length, int offset) {
        return length > 0 && offset <= 0 && Math.min(start, end) == 0
                && Math.max(start, end) == length;
    }

    static boolean emptyDraft(CharSequence text, int offset) {
        return text != null && text.length() == 0 && offset == 0;
    }
}
