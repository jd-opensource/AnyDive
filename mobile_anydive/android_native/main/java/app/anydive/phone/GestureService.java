package app.anydive.phone;

import android.accessibilityservice.AccessibilityService;
import android.accessibilityservice.GestureDescription;
import android.content.Intent;
import android.graphics.Path;
import android.view.accessibility.AccessibilityEvent;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

public final class GestureService extends AccessibilityService {
    interface Completion {
        void accept(String result);
    }

    static GestureService active;
    private SessionService owner;

    @Override
    protected void onServiceConnected() {
        active = this;
    }

    private String lastPackage;
    private String foreground;

    @Override
    public void onAccessibilityEvent(AccessibilityEvent event) {
        if (owner != null
                && event.getEventType() == AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED
                && event.getPackageName() != null && !getPackageName().contentEquals(event.getPackageName()))
            foreground = event.getPackageName().toString();
    }

    private boolean protectedApp(String app) {
        return app.equals(getPackageName()) || app.endsWith(".permissioncontroller")
                || app.endsWith(".packageinstaller");
    }

    @Override
    public void onInterrupt() {
        // Android asks us to stop accessibility feedback (speech/vibration).
        // This service produces neither. Disconnection is handled by onUnbind.
    }

    private void disconnected() {
        if (active == this) active = null;
        if (owner != null) owner.end("无障碍服务已断开，请检查系统设置");
    }

    @Override
    public boolean onUnbind(Intent intent) {
        disconnected();
        return super.onUnbind(intent);
    }

    @Override
    public void onDestroy() {
        disconnected();
        super.onDestroy();
    }

    void attach(SessionService session) {
        owner = session;
    }

    void detach() {
        lastPackage = foreground = null;
        owner = null;
    }

    // Diagnostics are fixed labels only. Never transmit the node, its value or editor metadata.
    String focusStatus, inputPath;

    private static final class EditorConnection {
        // Android 13+ can edit through the active input connection without any
        // AccessibilityNodeInfo, root lookup, findFocus or window enumeration.
        static String screenEdit(GestureService service, String cmd, String text, String expected, boolean requireEmpty) {
            android.accessibilityservice.InputMethod ime = service.getInputMethod();
            if (ime == null || !ime.getCurrentInputStarted()) return "no_focus";
            android.view.inputmethod.EditorInfo info = ime.getCurrentInputEditorInfo();
            android.accessibilityservice.InputMethod.AccessibilityInputConnection connection =
                    ime.getCurrentInputConnection();
            if (info == null || info.packageName == null || connection == null) return "no_focus";
            if (service.protectedApp(info.packageName) || EditorGuard.password(info.inputType))
                return "protected";
            if (!EditorGuard.ordinaryInput(info.inputType)) return "no_focus";
            service.inputPath = "ime";
            try {
                if (expected != null) {
                    if (!info.packageName.equals(service.lastPackage)) return "draft_changed";
                    android.view.inputmethod.SurroundingText content =
                            connection.getSurroundingText(512, 512, 0);
                    return content != null && EditorGuard.matches(expected, content.getText(),
                            content.getOffset()) ? "ok" : "draft_changed";
                }
                if (EditorGuard.writing(cmd)) {
                    if (text.isEmpty() || text.codePointCount(0, text.length()) > 160
                            || text.indexOf('\n') >= 0 || text.indexOf('\r') >= 0) return "rejected";
                    if (requireEmpty) {
                        android.view.inputmethod.SurroundingText existing =
                                connection.getSurroundingText(1, 1, 0);
                        if (existing == null || !EditorGuard.emptyDraft(existing.getText(), existing.getOffset()))
                            return "draft_present";
                    }
                    service.lastPackage = info.packageName;
                    return write(connection, cmd, text);
                }
                if ("select_all".equals(cmd)) connection.performContextMenuAction(android.R.id.selectAll);
                else if ("backspace".equals(cmd)) connection.deleteSurroundingText(1, 0);
                else if ("enter".equals(cmd)) {
                    int action = info.imeOptions & android.view.inputmethod.EditorInfo.IME_MASK_ACTION;
                    if (action <= android.view.inputmethod.EditorInfo.IME_ACTION_NONE
                            || action == android.view.inputmethod.EditorInfo.IME_ACTION_SEND)
                        return "no_enter";
                    connection.performEditorAction(action);
                } else return "rejected";
                return "ok";
            } catch (RuntimeException failed) {
                return "edit_failed";
            }
        }

        private static String write(
                android.accessibilityservice.InputMethod.AccessibilityInputConnection connection,
                String cmd, String text) {
            try {
                if ("replace".equals(cmd)) {
                    connection.performContextMenuAction(android.R.id.selectAll);
                    android.view.inputmethod.SurroundingText selected =
                            connection.getSurroundingText(1, 1, 0);
                    if (selected == null || !EditorGuard.wholeSelection(
                            selected.getSelectionStart(), selected.getSelectionEnd(),
                            selected.getText().length(), selected.getOffset())) {
                        return "edit_failed";
                    }
                }
                connection.commitText(text, 1, null);
                return "ok";
            } catch (RuntimeException uncertain) {
                return "edit_failed";
            }
        }
    }

    private float pixel(int value, int axis) {
        int n = axis == 0 ? owner.frameWidth : owner.frameHeight;
        if (value < 0 || value >= n) throw new IllegalArgumentException();
        return (value + 0.5f) * (axis == 0 ? owner.width : owner.height) / n;
    }

    void execute(SessionService source, JSONObject message, Completion done) throws JSONException {
        focusStatus = inputPath = null;
        if (source != owner || active != this) {
            done.accept("unavailable");
            return;
        }
        String cmd = message.getString("cmd");
        String value = message.optString("value", "");
        if (message.has("target")) {
            done.accept("rejected");
            return;
        }
        if (foreground != null && protectedApp(foreground)) {
            done.accept("protected");
            return;
        }
        if (message.has("expected")) {
            String status = EditorConnection.screenEdit(this, cmd, value, message.getString("expected"), false);
            if (!"ok".equals(status)) {
                done.accept(status);
                return;
            }
        }
        if (!owner.allowsFrame(message.getLong("frame"))) {
            done.accept("stale");
            return;
        }
        boolean ok;
        switch (cmd) {
            case "home":
                ok = performGlobalAction(GLOBAL_ACTION_HOME);
                break;
            case "back":
                ok = performGlobalAction(GLOBAL_ACTION_BACK);
                break;
            case "recents":
                ok = performGlobalAction(GLOBAL_ACTION_RECENTS);
                break;
            case "select_all":
            case "backspace":
            case "type":
            case "replace":
            case "enter":
                done.accept(EditorConnection.screenEdit(this, cmd, value, null, message.optBoolean("require_empty")));
                return;
            case "swipe":
            case "tap":
            case "hold":
                float x, y, endX, endY;
                int duration = "hold".equals(cmd) ? 700 : 80;
                JSONArray xy = message.optJSONArray("value");
                if ("swipe".equals(cmd) && xy == null) {
                    int dx = "left".equals(value) ? -1 : "right".equals(value) ? 1 : 0;
                    int dy = "up".equals(value) ? -1 : "down".equals(value) ? 1 : 0;
                    if (dx == 0 && dy == 0) {
                        done.accept("denied");
                        return;
                    }
                    x = owner.width * (.5f - .3f * dx);
                    y = owner.height * (.5f - .29f * dy);
                    endX = owner.width * (.5f + .3f * dx);
                    endY = owner.height * (.5f + .29f * dy);
                    duration = 350;
                } else {
                    if (xy == null) throw new IllegalArgumentException();
                    x = endX = pixel(xy.getInt(0), 0);
                    y = endY = pixel(xy.getInt(1), 1);
                    if ("swipe".equals(cmd)) {
                        endX = pixel(xy.getInt(2), 0);
                        endY = pixel(xy.getInt(3), 1);
                        duration = xy.getInt(4);
                        if (duration < 80 || duration > 1500) throw new IllegalArgumentException();
                    }
                }
                if (owner.intercepts(x, y) || owner.intercepts(endX, endY)) {
                    done.accept("overlay");
                    return;
                }
                Path path = new Path();
                path.moveTo(x, y);
                if ("swipe".equals(cmd)) path.lineTo(endX, endY);
                Touch.dispatch(this, path, duration, done);
                return;
            default:
                ok = false;
        }
        done.accept(ok ? "ok" : "rejected");
    }

    private static final class Touch {
        static void dispatch(GestureService service, Path path, int duration, Completion done) {
            GestureDescription gesture =
                    new GestureDescription.Builder()
                            .addStroke(new GestureDescription.StrokeDescription(path, 0, duration))
                            .build();
            if (!service.dispatchGesture(
                    gesture,
                    new GestureResultCallback() {
                        @Override
                        public void onCompleted(GestureDescription d) {
                            done.accept("ok");
                        }

                        @Override
                        public void onCancelled(GestureDescription d) {
                            done.accept("interrupted");
                        }
                    },
                    null)) done.accept("rejected");
        }
    }
}
