package app.anydive.phone;

import android.content.Context;
import android.graphics.PixelFormat;
import android.graphics.Rect;
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.provider.Settings;
import android.text.Editable;
import android.text.InputFilter;
import android.text.InputType;
import android.text.TextWatcher;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewConfiguration;
import android.view.WindowManager;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputMethodManager;
import android.widget.EditText;
import android.widget.ImageButton;
import android.widget.LinearLayout;
import android.widget.TextView;

/** A small non-modal window. It takes input focus only during composition. */
final class CommandBar {
    private final SessionService session;
    private final WindowManager manager;
    private final WindowManager.LayoutParams params;
    private final LinearLayout root, pill;
    private final TextView reply;
    private final ImageButton grip, action, stop;
    private final EditText input;
    private final int wide;
    private boolean compact, folded;
    private boolean removed;

    static boolean permitted(Context context) {
        try {
            return Settings.canDrawOverlays(context);
        } catch (RuntimeException | LinkageError unsupported) {
            return false;
        }
    }

    boolean shown() {
        return !removed
                && root.isAttachedToWindow()
                && root.isShown()
                && root.getWindowVisibility() == View.VISIBLE
                && root.getWidth() > 0;
    }

    private String draft = "";
    private int expandedX, expandedY;
    private final Runnable dismiss = () -> hideReply();
    private final int flags =
            WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL
                    | WindowManager.LayoutParams.FLAG_WATCH_OUTSIDE_TOUCH;

    private int dp(int value) {
        return Math.round(value * session.getResources().getDisplayMetrics().density);
    }

    private GradientDrawable round(int color, int outline, int radius) {
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(color);
        bg.setCornerRadius(dp(radius));
        if (outline != 0) bg.setStroke(dp(2), outline);
        return bg;
    }

    private ImageButton button(int icon, String name, int size) {
        ImageButton button = new ImageButton(session);
        button.setBackground(null);
        button.setImageResource(icon);
        button.setContentDescription(name);
        pill.addView(button, dp(size), dp(size));
        return button;
    }

    CommandBar(SessionService owner, GestureService accessibility) {
        session = owner;
        Context host = accessibility == null ? owner : accessibility;
        manager = host.getSystemService(WindowManager.class);
        int type =
                accessibility != null
                        ? WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY
                        : Build.VERSION.SDK_INT >= 26
                                ? WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
                                : WindowManager.LayoutParams.TYPE_PHONE;
        wide = Math.min(dp(352), session.width - dp(24));
        params =
                new WindowManager.LayoutParams(
                        wide,
                        WindowManager.LayoutParams.WRAP_CONTENT,
                        type,
                        flags | WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE,
                        PixelFormat.TRANSLUCENT);
        params.gravity = Gravity.TOP | Gravity.START;
        params.softInputMode = WindowManager.LayoutParams.SOFT_INPUT_ADJUST_PAN;
        params.x = expandedX = (session.width - wide) / 2;
        params.y = expandedY = Math.min(dp(100), session.height / 5);
        params.setTitle("AnyDive Commands");
        root = new LinearLayout(session);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setPadding(dp(3), dp(3), dp(3), dp(3));
        root.setOnTouchListener(
                (v, e) -> {
                    if (e.getActionMasked() == MotionEvent.ACTION_OUTSIDE && session.editing)
                        finish(false);
                    return false;
                });
        pill = new LinearLayout(session);
        pill.setGravity(Gravity.CENTER_VERTICAL);
        pill.setPadding(dp(3), dp(2), dp(5), dp(2));
        pill.setElevation(dp(3));
        root.addView(pill, -1, dp(52));
        grip = button(R.drawable.anydive, "拖动或点按收起", 40);
        grip.setOnTouchListener(new Drag());
        grip.setOnClickListener(
                v -> {
                    if (session.editing) finish(false);
                    folded = !compact;
                    layout(folded);
                });
        input =
                new EditText(session) {
                    @Override
                    public boolean onKeyPreIme(int code, KeyEvent event) {
                        if (code == KeyEvent.KEYCODE_BACK
                                && event.getAction() == KeyEvent.ACTION_UP) {
                            finish(false);
                            return true;
                        }
                        return super.onKeyPreIme(code, event);
                    }
                };
        input.setSingleLine(true);
        input.setTextSize(16);
        input.setTextColor(0xff292637);
        input.setHintTextColor(0xff766574);
        input.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_CAP_SENTENCES);
        input.setFilters(new InputFilter[] {new InputFilter.LengthFilter(500)});
        input.setSaveEnabled(false);
        input.setImeOptions(EditorInfo.IME_ACTION_SEND | EditorInfo.IME_FLAG_NO_EXTRACT_UI);
        input.setBackground(null);
        input.setPadding(0, 0, dp(3), 0);
        input.setFocusable(false);
        input.setOnClickListener(v -> edit());
        input.setOnEditorActionListener(
                (v, id, e) -> {
                    if (id == EditorInfo.IME_ACTION_SEND
                            || id == EditorInfo.IME_ACTION_DONE
                            || (e != null
                                    && e.getKeyCode() == KeyEvent.KEYCODE_ENTER
                                    && e.getAction() == KeyEvent.ACTION_DOWN)) {
                        finish(true);
                        return true;
                    }
                    return false;
                });
        pill.addView(input, new LinearLayout.LayoutParams(0, dp(48), 1));
        action = button(R.drawable.ic_mic, "开关实时语音", 40);
        action.setOnClickListener(
                v -> {
                    if (input.length() > 0) finish(true);
                    else {
                        if (session.editing) finish(false);
                        session.microphone(!session.voice, false);
                    }
                });
        input.addTextChangedListener(
                new TextWatcher() {
                    public void beforeTextChanged(CharSequence s, int a, int b, int c) {}

                    public void onTextChanged(CharSequence s, int a, int b, int c) {}

                    public void afterTextChanged(Editable e) {
                        refresh();
                    }
                });
        stop = button(R.drawable.ic_end, "结束共享和收音", 40);
        stop.setOnClickListener(v -> session.stopSharing());
        reply = new TextView(session);
        reply.setBackground(round(0xfaf8faff, 0, 16));
        reply.setTextColor(0xff18284d);
        reply.setTextSize(14);
        reply.setMaxLines(4);
        reply.setEllipsize(android.text.TextUtils.TruncateAt.END);
        reply.setPadding(dp(14), dp(10), dp(14), dp(10));
        reply.setOnClickListener(v -> hideReply());
        reply.setVisibility(View.GONE);
        LinearLayout.LayoutParams box = new LinearLayout.LayoutParams(-1, -2);
        box.setMargins(dp(4), dp(6), dp(4), 0);
        root.addView(reply, box);
        layout(false);
        manager.addView(root, params);
    }

    private void update() {
        if (!removed && root.isAttachedToWindow()) {
            try {
                manager.updateViewLayout(root, params);
            } catch (RuntimeException invalidWindow) {
                session.abort("悬浮窗已被系统移除，请检查悬浮窗权限");
            }
        }
    }

    void refresh() {
        boolean send = input.length() > 0;
        input.setHint(
                session.editing
                        ? "输入指令…"
                        : !draft.isEmpty() ? "继续编辑指令…"
                        : !session.watchLabel().isEmpty() ? session.watchLabel()
                        : session.voice ? "正在听 · 也可打字" : "控制手机…");
        action.setImageResource(send ? R.drawable.ic_send : R.drawable.ic_mic);
        action.setContentDescription(send ? "发送指令" : session.voice ? "关闭实时语音" : "开启实时语音");
        action.setColorFilter(send || session.voice ? 0xffffffff : 0xff766574);
        action.setBackground(
                send || session.voice ? round(send ? 0xff3855e8 : 0xff087e76, 0, 24) : null);
        if (compact) {
            pill.setBackgroundResource(session.watchLabel().isEmpty()
                    ? R.drawable.anydive : R.drawable.anydive_monitor);
        } else {
            pill.setBackground(round(session.voice ? 0xffeffffb : 0xfffff2f5, 0xff20b9b0, 28));
        }
    }

    private void layout(boolean small) {
        compact = small;
        if (small) hideReply();
        for (View v : new View[] {input, action, stop})
            v.setVisibility(small ? View.GONE : View.VISIBLE);
        // The compact pill already carries the full logo; preserve the drag hit area.
        grip.setScaleType(android.widget.ImageView.ScaleType.FIT_CENTER);
        grip.setImageResource(small ? 0 : R.drawable.anydive);
        grip.setContentDescription(small ? "展开输入框" : "拖动或点按收起");
        grip.setPadding(dp(4), dp(4), dp(4), dp(4));
        params.width = small ? dp(56) : wide;
        params.x = small ? session.width - params.width - dp(3) : expandedX;
        params.y = small ? session.height / 3 : expandedY;
        refresh();
        update();
    }

    private void edit() {
        if (session.editing || !session.ready) return;
        session.beginEdit();
        hideReply();
        params.flags = flags | WindowManager.LayoutParams.FLAG_SECURE;
        params.y = Math.min(params.y, session.height / 4);
        input.setFocusableInTouchMode(true);
        input.setText(draft);
        input.setSelection(input.length());
        input.requestFocus();
        update();
        refresh();
        input.postDelayed(
                () -> {
                    if (session.editing && input.isAttachedToWindow()) {
                        input.requestFocus();
                        session.getSystemService(InputMethodManager.class)
                                .showSoftInput(input, InputMethodManager.SHOW_IMPLICIT);
                    }
                },
                180);
    }

    private void finish(boolean send) {
        String text = input.getText().toString().trim();
        if (send && text.isEmpty()) return;
        session.getSystemService(InputMethodManager.class)
                .hideSoftInputFromWindow(input.getWindowToken(), 0);
        input.clearFocus();
        input.setFocusable(false);
        draft = send ? "" : input.getText().toString();
        input.setText("");
        params.flags = flags | WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE;
        params.y = expandedY;
        update();
        refresh();
        session.finishEdit();
        if (send) session.submit(text);
    }

    private void hideReply() {
        reply.setVisibility(View.GONE);
    }

    boolean message(String text) {
        if (compact || session.editing || text.isEmpty()) return false;
        reply.setText(text);
        reply.setVisibility(View.VISIBLE);
        root.removeCallbacks(dismiss);
        root.postDelayed(dismiss, 12000);
        return true;
    }

    void working(boolean value) {
        if (!session.editing) layout(value || folded);
    }

    void visible(boolean visible) {
        if (!visible && session.editing) finish(false);
        root.setVisibility(visible ? View.VISIBLE : View.GONE);
    }

    boolean intersects(float x, float y) {
        Rect rect = new Rect();
        if (root.getVisibility() != View.VISIBLE || !root.getGlobalVisibleRect(rect)) return false;
        int[] pos = new int[2];
        root.getLocationOnScreen(pos);
        rect.offsetTo(pos[0], pos[1]);
        if (!rect.contains((int) x, (int) y)) return false;
        layout(true);
        params.y = y < session.height / 2 ? session.height * 2 / 3 : session.height / 4;
        update();
        return true;
    }

    void close() {
        root.removeCallbacks(dismiss);
        if (removed) return;
        removed = true;
        try {
            manager.removeViewImmediate(root);
        } catch (IllegalArgumentException alreadyRemoved) {
            // The window's service token can disappear before our stop callback.
        }
    }

    private final class Drag implements View.OnTouchListener {
        float downX, downY;
        int x, y;
        boolean moved;

        @Override
        public boolean onTouch(View view, MotionEvent event) {
            float dx = event.getRawX() - downX, dy = event.getRawY() - downY;
            switch (event.getActionMasked()) {
                case MotionEvent.ACTION_DOWN:
                    x = params.x;
                    y = params.y;
                    downX = event.getRawX();
                    downY = event.getRawY();
                    moved = false;
                    break;
                case MotionEvent.ACTION_MOVE:
                    if (Math.hypot(dx, dy) > ViewConfiguration.get(session).getScaledTouchSlop())
                        moved = true;
                    if (moved) {
                        params.x =
                                Math.max(0, Math.min(session.width - params.width, x + (int) dx));
                        params.y = Math.max(0, Math.min(session.height - dp(136), y + (int) dy));
                        if (!compact) {
                            expandedX = params.x;
                            expandedY = params.y;
                        }
                        update();
                    }
                    break;
                case MotionEvent.ACTION_UP:
                    if (!moved) view.performClick();
                    break;
            }
            return true;
        }
    }
}
