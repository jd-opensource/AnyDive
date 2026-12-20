package app.anydive.phone;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.media.projection.MediaProjectionConfig;
import android.media.projection.MediaProjectionManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.view.View;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.EditText;
import android.widget.Switch;
import android.widget.TextView;

import java.lang.ref.WeakReference;
import java.util.ArrayList;

public final class MainActivity extends Activity {
    private static final int PERMISSIONS = 20, SHARE = 21;
    private static Pairing paired;
    private EditText pair, task;
    private Switch voice, control, duplex, continuous;
    private SharedPreferences prefs;
    private boolean syncing;
    private static final int ADD_MIC = 22;
    private TextView status;
    private Button access;
    private boolean requesting;
    private boolean launching, notificationOnly;
    boolean overlayFailed;
    private static WeakReference<MainActivity> visible = new WeakReference<>(null);

    static MainActivity foreground() {
        MainActivity activity = visible.get();
        return activity == null || activity.isFinishing() || activity.isDestroyed()
                ? null
                : activity;
    }

    @Override
    public void onCreate(Bundle saved) {
        super.onCreate(saved);
        setContentView(R.layout.main);
        getWindow()
                .setSoftInputMode(
                        WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_HIDDEN
                                | WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
        if (Build.VERSION.SDK_INT >= 35) {
            findViewById(R.id.root)
                    .setOnApplyWindowInsetsListener(
                            (v, insets) -> {
                                android.graphics.Insets padding =
                                        insets.getInsets(
                                                android.view.WindowInsets.Type.systemBars()
                                                        | android.view.WindowInsets.Type
                                                                .displayCutout());
                                v.setPadding(
                                        padding.left, padding.top, padding.right, padding.bottom);
                                return insets;
                            });
        }
        status = findViewById(R.id.status);
        String diagnostic = LocalReport.previous(this);
        if (diagnostic != null) {
            SessionService.last = diagnostic;
        }
        pair = findViewById(R.id.pair);
        task = findViewById(R.id.task);
        voice = findViewById(R.id.voice);
        duplex = findViewById(R.id.duplex);
        control = findViewById(R.id.control);
        continuous = findViewById(R.id.continuous);
        prefs = getSharedPreferences("options", MODE_PRIVATE);
        voice.setChecked(prefs.getBoolean("voice", false));
        duplex.setChecked(prefs.getBoolean("duplex", false));
        continuous.setChecked(prefs.getBoolean("continuous", true));
        duplex.setOnCheckedChangeListener((v, on) -> prefs.edit().putBoolean("duplex", on).apply());
        continuous.setOnCheckedChangeListener(
                (v, on) -> {
                    prefs.edit().putBoolean("continuous", on).apply();
                    refresh();
                });
        voice.setOnCheckedChangeListener(
                (v, on) -> {
                    if (syncing) return;
                    SessionService live = SessionService.running;
                    if (live == null) prefs.edit().putBoolean("voice", on).apply();
                    else if (live.continuous) {
                        if (on
                                && checkSelfPermission(Manifest.permission.RECORD_AUDIO)
                                        != PackageManager.PERMISSION_GRANTED) {
                            requestPermissions(
                                    new String[] {Manifest.permission.RECORD_AUDIO}, ADD_MIC);
                        } else live.microphone(on, true);
                    }
                });
        findViewById(R.id.overlay).setOnClickListener(v -> overlaySettings());
        findViewById(R.id.stopSharing)
                .setOnClickListener(
                        v -> {
                            if (SessionService.running != null) SessionService.running.stopSharing();
                            control.setChecked(false);
                            refresh();
                        });
        access = findViewById(R.id.access);
        access.setOnClickListener(
                v -> startActivity(new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)));
        findViewById(R.id.start).setOnClickListener(v -> begin());
        if (SessionService.last != null) status.setText(SessionService.last);
        if (paired != null) pair.setHint("已填入 · 粘贴可更换服务");
    }

    @Override
    protected void onStart() {
        super.onStart();
        visible = new WeakReference<>(this);
    }

    @Override
    protected void onStop() {
        if (visible.get() == this) visible.clear();
        if (SessionService.running != null) SessionService.running.console(false);
        super.onStop();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (SessionService.running != null && !SessionService.running.preparing)
            SessionService.running.console(true);
        refresh();
    }

    private void overlaySettings() {
        try {
            startActivity(
                    new Intent(
                            Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                            Uri.parse("package:" + getPackageName())));
        } catch (RuntimeException unsupported) {
            error("请在系统设置的应用权限中允许 AnyDive 显示悬浮窗");
        }
    }

    void progress(String text) {
        SessionService.last = text;
        status.setText(text);
        findViewById(R.id.root).scrollTo(0, 0);
    }

    boolean leaveConsole() {
        if (!moveTaskToBack(true)) return false;
        launching = requesting = false;
        task.setText("");
        control.setChecked(false);
        return true;
    }

    void stopped(String text) {
        launching = requesting = false;
        refresh();
        progress(text);
    }

    private void refresh() {
        SessionService live = SessionService.running;
        boolean active = live != null;
        boolean hasOverlay = GestureService.active != null || CommandBar.permitted(this);
        boolean starting = launching || (active && live.preparing);
        syncing = true;
        if (active) {
            voice.setChecked(live.voice);
            control.setChecked(live.control);
        } else voice.setChecked(prefs.getBoolean("voice", false));
        syncing = false;
        continuous.setEnabled(!active && !starting);
        voice.setEnabled(!starting && (!active || live.continuous));
        control.setEnabled(!active && !starting);
        duplex.setEnabled(!active && !starting);
        task.setEnabled(!starting);
        findViewById(R.id.start).setEnabled(!starting);
        findViewById(R.id.pairCard).setVisibility(active ? View.GONE : View.VISIBLE);
        findViewById(R.id.stopSharing).setVisibility(active ? View.VISIBLE : View.GONE);
        ((Button) findViewById(R.id.start))
                .setText(starting ? "正在连接…" : active ? "返回共享画面 / 发送指令" : "开始共享屏幕");
        Button overlay = findViewById(R.id.overlay);
        overlay.setVisibility(continuous.isChecked() ? View.VISIBLE : View.GONE);
        overlay.setEnabled(!starting && !active && (!hasOverlay || overlayFailed));
        overlay.setText(
                active && live.notificationOnly
                        ? "本次仅用通知"
                        : hasOverlay && !overlayFailed ? "悬浮输入框已就绪" : "开启悬浮输入框  ›");
        ((TextView) findViewById(R.id.sessionHint))
                .setText(
                        continuous.isChecked()
                                ? "任务结束后继续共享和已开启的收音，直到手动停止或锁屏。可用悬浮框或回到这里追加指令。"
                                : "单次共享最多 10 分钟，纯文字任务完成后结束。");
        if (SessionService.last != null) status.setText(SessionService.last);
        access.setText(GestureService.active == null ? "打开无障碍设置  ›" : "无障碍服务已开启  ›");
    }

    private void error(String msg) {
        requesting = false;
        status.setText(msg);
        findViewById(R.id.root).scrollTo(0, 0);
    }

    private void begin() {
        if (requesting) return;
        SessionService live = SessionService.running;
        if (live != null) {
            String next = task.getText().toString().trim();
            if (!next.isEmpty() && (!live.ready || !live.continuous)) {
                error(live.continuous ? "正在连接，请稍后发送" : "请结束共享后开启持续会话");
                return;
            }
            task.setText("");
            moveTaskToBack(true);
            if (!next.isEmpty()) live.submit(next);
            return;
        }
        try {
            String value = pair.getText().toString().trim();
            if (!value.isEmpty()) {
                paired = new Pairing(value);
                pair.setText("");
                pair.setHint("已填入 · 粘贴可更换服务");
            }
        } catch (RuntimeException invalid) {
            error("配对信息格式有误，请粘贴完整的一行");
            return;
        }
        if (paired == null) {
            error("请粘贴 Mac 本次启动生成的完整配对串。");
            return;
        }
        if (!continuous.isChecked()
                && !voice.isChecked()
                && task.getText().toString().trim().isEmpty()) {
            error("请输入文字指令或开启实时语音");
            return;
        }
        if (control.isChecked() && GestureService.active == null) {
            error("请在无障碍设置中启用本应用的手机操作服务，或关闭自动操作");
            return;
        }
        notificationOnly = false;
        if (continuous.isChecked()
                && (overlayFailed
                        || (GestureService.active == null && !CommandBar.permitted(this)))) {
            new AlertDialog.Builder(this)
                    .setTitle(overlayFailed ? "上次未能显示悬浮输入框" : "尚未开启悬浮输入框")
                    .setMessage("允许显示在其他应用上层后，就能在桌面继续输入。也可以只用常驻通知，点通知回到控制台。")
                    .setPositiveButton(
                            overlayFailed ? "重试悬浮窗" : "开启悬浮窗",
                            (dialog, which) -> {
                                if (overlayFailed) {
                                    overlayFailed = false;
                                    askPermissions();
                                } else overlaySettings();
                            })
                    .setNegativeButton(
                            "仅用通知",
                            (dialog, which) -> {
                                notificationOnly = true;
                                askPermissions();
                            })
                    .show();
            return;
        }
        askPermissions();
    }

    private void askPermissions() {
        requesting = true;
        ArrayList<String> permissions = new ArrayList<>();
        if (voice.isChecked()
                && checkSelfPermission(Manifest.permission.RECORD_AUDIO)
                        != PackageManager.PERMISSION_GRANTED) {
            permissions.add(Manifest.permission.RECORD_AUDIO);
        }
        if (Build.VERSION.SDK_INT >= 33
                && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
                        != PackageManager.PERMISSION_GRANTED) {
            permissions.add(Manifest.permission.POST_NOTIFICATIONS);
        }
        if (permissions.isEmpty()) share();
        else requestPermissions(permissions.toArray(new String[0]), PERMISSIONS);
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] permissions, int[] grants) {
        if (code == ADD_MIC) {
            if (SessionService.running != null
                    && grants.length > 0
                    && grants[0] == PackageManager.PERMISSION_GRANTED)
                SessionService.running.microphone(true, true);
            refresh();
            return;
        }
        if (code != PERMISSIONS) return;
        if (grants.length == 0) {
            error("已取消");
            return;
        }
        for (int grant : grants) {
            if (grant != PackageManager.PERMISSION_GRANTED) {
                error("需要通知权限来提供停止按钮，开启语音还需麦克风权限");
                return;
            }
        }
        share();
    }

    private void share() {
        MediaProjectionManager manager = getSystemService(MediaProjectionManager.class);
        Intent consent =
                Build.VERSION.SDK_INT >= 34
                        ? manager.createScreenCaptureIntent(
                                MediaProjectionConfig.createConfigForDefaultDisplay())
                        : manager.createScreenCaptureIntent();
        try {
            startActivityForResult(consent, SHARE);
        } catch (RuntimeException error) {
            error("系统无法打开录屏授权 · " + error.getClass().getSimpleName());
        }
    }

    @Override
    protected void onActivityResult(int code, int result, Intent data) {
        if (code != SHARE) return;
        requesting = false;
        if (result != RESULT_OK || data == null || paired == null) {
            error("已取消共享");
            return;
        }
        SessionService.pairing = paired;
        Intent start =
                new Intent(this, SessionService.class)
                        .putExtra("capture", data)
                        .putExtra("control", control.isChecked())
                        .putExtra("voice", voice.isChecked())
                        .putExtra("continuous", continuous.isChecked())
                        .putExtra("notificationOnly", notificationOnly)
                        .putExtra("duplex", duplex.isChecked())
                        .putExtra("text", task.getText().toString().trim());
        pair.clearFocus();
        task.clearFocus();
        launching = requesting = true;
        LocalReport.stage(this, "启动共享服务");
        progress("已获得录屏授权，正在启动共享服务…");
        refresh();
        try {
            if ((Build.VERSION.SDK_INT >= 26 ? startForegroundService(start) : startService(start))
                    == null) throw new IllegalStateException();
            status.postDelayed(
                    () -> {
                        if (launching && SessionService.running == null) {
                            SessionService.pairing = null;
                            LocalReport.clear(this);
                            stopped("系统未能启动共享服务，请检查 AnyDive 的后台运行权限。");
                        }
                    },
                    6000);
        } catch (RuntimeException failure) {
            SessionService.pairing = null;
            LocalReport.clear(this);
            stopped("系统拒绝启动共享服务 · " + failure.getClass().getSimpleName());
        }
    }
}
