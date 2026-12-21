package app.anydive.phone;

import android.Manifest;
import android.app.Activity;
import android.app.KeyguardManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.graphics.Point;
import android.media.projection.MediaProjection;
import android.media.projection.MediaProjectionManager;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;
import android.view.WindowManager;
import android.widget.Toast;

import okhttp3.OkHttpClient;
import okhttp3.Response;
import okhttp3.WebSocket;
import okhttp3.WebSocketListener;

import okio.ByteString;

import org.json.JSONObject;

import java.util.concurrent.ExecutorService;

public final class SessionService extends Service {
    static SessionService running;
    static String last;
    static Pairing pairing;
    private static final String CHANNEL = "live";
    private static final long SESSION_TIMEOUT_MS = 600_000L;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final long created = SystemClock.elapsedRealtime();
    private MediaProjection projection;
    private Capture capture;
    private GestureService gestures;
    private OkHttpClient client;
    private WebSocket socket;
    private boolean duplex, executing, onConsole, busy, microphonePrepared;
    boolean control, continuous, preparing = true;
    boolean notificationOnly;
    private boolean awaitingExit;
    private String stage = "启动共享服务";
    volatile boolean editing, hidden;
    private CommandBar bar;
    private long requestNumber;
    private boolean parallel;
    private volatile boolean screenPause;
    private int watchCount, replyCount, previewCount;

    String watchLabel() {
        if (watchCount == 0) return "";
        return (watchCount > 1 ? watchCount + " 条监控" : "监控中")
                + (replyCount > 0 ? " · 自动回复" : previewCount > 0 ? " · 发送前确认" : " · 只提醒");
    }
    private String task, result;
    private long captionAt;
    private volatile boolean closed;
    volatile boolean ready;
    volatile boolean voice;
    int width, height, frameWidth = 432, frameHeight;
    private long lastId;

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private Notification notification(String info) {
        Intent stop = new Intent(this, SessionService.class).setAction("stop");
        PendingIntent end = PendingIntent.getService(this, 0, stop, PendingIntent.FLAG_IMMUTABLE);
        Notification.Builder builder =
                Build.VERSION.SDK_INT >= 26
                        ? new Notification.Builder(this, CHANNEL)
                        : new Notification.Builder(this);
        Intent open =
                new Intent(this, MainActivity.class)
                        .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent console =
                PendingIntent.getActivity(this, 1, open, PendingIntent.FLAG_IMMUTABLE);
        return builder.setSmallIcon(R.drawable.ic_status)
                .setContentTitle(
                        (watchCount > 0 ? "AnyDive · " + watchLabel()
                                : control ? "AnyDive · 共享和操作" : "AnyDive · 只读共享")
                                + (voice ? " · 收音中" : ""))
                .setContentText(info)
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setVisibility(Notification.VISIBILITY_PRIVATE)
                .setContentIntent(continuous ? console : end)
                .addAction(
                        new Notification.Action.Builder(R.drawable.ic_status, "停止共享", end).build())
                .build();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null) {
            end("已停止共享");
            return START_NOT_STICKY;
        }
        if ("stop".equals(intent.getAction())) {
            stopSharing();
            return START_NOT_STICKY;
        }
        if (running != null) return START_NOT_STICKY;
        running = this;
        notificationOnly = intent.getBooleanExtra("notificationOnly", false);
        continuous = intent.getBooleanExtra("continuous", false);
        voice = intent.getBooleanExtra("voice", false);
        microphonePrepared = voice;
        control = intent.getBooleanExtra("control", false);
        duplex = intent.getBooleanExtra("duplex", false);
        task = intent.getStringExtra("text");
        try {
            NotificationManager manager = getSystemService(NotificationManager.class);
            if (Build.VERSION.SDK_INT >= 26) {
                manager.createNotificationChannel(
                        new NotificationChannel(
                                CHANNEL, "屏幕共享", NotificationManager.IMPORTANCE_LOW));
            }
            Notification initial = notification("正在连接服务");
            if (Build.VERSION.SDK_INT >= 29) {
                int type = ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION;
                if (voice && Build.VERSION.SDK_INT >= 30)
                    type |= ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE;
                startForeground(7, initial, type);
            } else {
                startForeground(7, initial);
            }
            if (Build.VERSION.SDK_INT >= 24 && !manager.areNotificationsEnabled())
                throw new IllegalStateException();
            report("获取录屏授权");
            Intent data = intent.getParcelableExtra("capture");
            projection =
                    getSystemService(MediaProjectionManager.class)
                            .getMediaProjection(Activity.RESULT_OK, data);
            projection.registerCallback(
                    new MediaProjection.Callback() {
                        @Override
                        public void onStop() {
                            end("系统已停止共享");
                        }

                        @Override
                        public void onCapturedContentResize(int w, int h) {
                            if (Math.abs(w - width) > 2 || Math.abs(h - height) > 2)
                                end("屏幕尺寸已变化，请重新共享整个屏幕");
                        }
                    },
                    main);
            Point size = screenSize();
            width = size.x;
            height = size.y;
            // Use more horizontal detail on unfolded screens, including landscape.
            frameWidth = height <= width * 1.4f ? 864 : 432;
            frameHeight = 2 * Math.round(height * frameWidth / (2f * width));
            if (frameHeight < 360 || frameHeight > (frameWidth == 864 ? 1210 : 1440)) {
                end("当前屏幕比例不支持，请切换方向后重新共享");
                return START_NOT_STICKY;
            }
            gestures = GestureService.active;
            if (control && gestures == null) {
                end("无障碍服务尚未连接");
                return START_NOT_STICKY;
            }
            if (gestures != null) gestures.attach(this);
            report("连接配对服务");
            Pairing pair = pairing;
            pairing = null;
            client = pair.client();
            socket = client.newWebSocket(pair.request, new Listener());
            main.postDelayed(this::watch, 1000);
        } catch (Exception | LinkageError err) {
            end(stage + "失败 · " + LocalReport.summary(err));
        }
        return START_NOT_STICKY;
    }

    private Point screenSize() {
        Point p = new Point();
        WindowManager wm = getSystemService(WindowManager.class);
        if (Build.VERSION.SDK_INT >= 30) {
            android.graphics.Rect bounds = wm.getMaximumWindowMetrics().getBounds();
            p.set(bounds.width(), bounds.height());
        } else {
            wm.getDefaultDisplay().getRealSize(p);
        }
        return p;
    }

    boolean usable() {
        return !closed
                && !getSystemService(KeyguardManager.class).isKeyguardLocked()
                && getSystemService(PowerManager.class).isInteractive()
                && screenSize().equals(width, height);
    }

    private void watch() {
        if (closed) return;
        long elapsed = SystemClock.elapsedRealtime() - created;
        if (!usable()) {
            end("锁屏或屏幕尺寸变化，已停止共享");
            return;
        }
        if ((!continuous && elapsed >= SESSION_TIMEOUT_MS) || (!ready && elapsed > 18_000)) {
            end(ready ? "会话超时，已停止共享" : stage + "超时，请检查网络和系统权限");
            return;
        }
        if (capture != null) capture.heartbeat();
        main.postDelayed(
                this::watch, continuous ? 1000L : Math.min(1000L, SESSION_TIMEOUT_MS - elapsed));
    }

    private final class Listener extends WebSocketListener {
        @Override
        public void onMessage(WebSocket ws, String data) {
            main.post(
                    () -> {
                        if (closed) return;
                        try {
                            handle(new JSONObject(data));
                        } catch (Exception | LinkageError invalid) {
                            end(stage + "失败 · " + LocalReport.summary(invalid));
                        }
                    });
        }

        @Override
        public void onFailure(WebSocket ws, Throwable cause, Response response) {
            if (closed) return;
            if (response != null) {
                int code = response.code();
                if (code == 401) {
                    abort("HTTP 401 · 配对失效，请重新粘贴配对信息");
                } else if (code == 409) {
                    abort("HTTP 409 · 服务端上已有共享会话，请先停止上次共享或稍后重试");
                } else {
                    abort("服务未接受连接 · HTTP " + code);
                }
            } else if (cause instanceof javax.net.ssl.SSLException) {
                abort("证书校验失败，请检查手机日期和配对信息");
            } else {
                abort("未连上服务，请检查同一 Wi-Fi、Mac 服务和端口 · " + cause.getClass().getSimpleName());
            }
        }

        @Override
        public void onClosing(WebSocket ws, int code, String reason) {
            abort("服务连接已关闭");
        }
    }

    private void handle(JSONObject msg) throws Exception {
        String info = msg.optString("text", "");
        switch (msg.getString("kind")) {
            case "hello":
                if (capture != null || msg.getInt("version") != 1)
                    throw new IllegalStateException();
                if (continuous && !msg.optBoolean("continuous")) {
                    end("请更新手机后端，或关闭持续会话后重试");
                    return;
                }
                if (control && !msg.optBoolean("visual_targets")) {
                    end("仅用画面定位需要配套 Mac 服务和本机文字识别组件，请更新服务后重试");
                    return;
                }
                parallel = continuous && duplex && msg.optBoolean("parallel");
                screenPause = msg.optBoolean("screen_pause");
                report("准备录屏");
                capture = new Capture(this);
                capture.prepare(projection, getResources().getDisplayMetrics().densityDpi);
                sendJson(
                        "start",
                        "app_version",
                        getPackageManager().getPackageInfo(getPackageName(), 0).versionName,
                        "visual_only",
                        true,
                        "empty_draft_guard",
                        true,
                        "contact_review",
                        true,
                        "planner_version",
                        2,
                        "action_plan",
                        true,
                        "replace_text",
                        true,
                        "control",
                        control,
                        "voice",
                        voice,
                        "duplex",
                        duplex,
                        "text",
                        task,
                        "continuous",
                        continuous);
                if (continuous && !notificationOnly) {
                    report(LocalReport.OVERLAY);
                    openBar(false);
                } else {
                    handOff();
                }
                break;
            case "ready":
                ready = true;
                stage = "共享中";
                LocalReport.stage(this, stage);
                if (bar != null) bar.refresh();
                info = voice ? "正在连接语音" : continuous ? "共享中，等待指令" : "已开始共享";
                if (continuous && bar == null) info = "共享中，点通知可追加指令";
                break;
            case "execute":
                long id = msg.getLong("id");
                if (!control
                        || !ready
                        || gestures == null
                        || executing
                        || id != lastId + 1
                        || !usable()) throw new IllegalStateException();
                lastId = id;
                if (!allowsFrame(msg.optLong("frame", 0))) {
                    sendJson("ack", "id", id, "result", "stale");
                    return;
                }
                if (editing || onConsole) {
                    sendJson("ack", "id", id, "result", parallel && editing ? "stale" : "editing");
                    break;
                }
                // Newer frames are allowed during inference unless sharing was interrupted.
                executing = true;
                GestureService executor = gestures;
                executor.execute(
                        this,
                        msg,
                        result -> {
                            executing = false;
                            if (!closed) sendJson("ack", "id", id, "result", result,
                                    "focus", executor.focusStatus, "input_path", executor.inputPath);
                        });
                break;
            case "monitors":
                watchCount = msg.optInt("count");
                replyCount = msg.optInt("replies");
                previewCount = msg.optInt("previews");
                if (bar != null) bar.refresh();
                info = watchCount == 0 ? "监控已结束" : watchLabel();
                break;
            case "caption":
                if (bar != null && !onConsole)
                    bar.message(VoiceFeedback.message("caption", "", info));
                return;
            case "partial":
                if (info.isEmpty()) return;
                long now = SystemClock.elapsedRealtime();
                if (now - captionAt < 300) return;
                captionAt = now;
                if (bar != null && !onConsole)
                    bar.message(VoiceFeedback.message("partial", "", info));
                break;
            case "user":
                result = null;
                working(true);
                break;
            case "result":
                result = info;
                if (!continuous && !voice) {
                    end(info);
                    return;
                }
                working(false);
                display(info);
                break;
            case "disconnected":
                if (!continuous) {
                    end(info);
                    return;
                }
                voice = false;
                if (bar != null) bar.refresh();
                working(false);
                display(info);
                break;
            case "status":
                String state = msg.optString("state");
                if ("error".equals(state) || "stop".equals(state)) {
                    if (!continuous && (!voice || "error".equals(state))) {
                        end(info);
                        return;
                    }
                    working(false);
                    display(info);
                } else if ("listen".equals(state)) {
                    working(false);
                    String feedback = VoiceFeedback.message("status", state, info);
                    if (!feedback.isEmpty()) display(feedback);
                }
                break;
            case "notice":
                String notice = VoiceFeedback.message("notice", "", info);
                if (!notice.isEmpty()) display(notice);
                break;
            default:
                return;
        }
        if (!closed && !info.isEmpty()) {
            last = info;
            getSystemService(NotificationManager.class).notify(7, notification(info));
        }
    }

    private void report(String name) {
        stage = name;
        LocalReport.stage(this, name);
        last = name + "…";
        MainActivity screen = MainActivity.foreground();
        if (screen != null) screen.progress(last);
    }

    private void openBar(boolean regular) {
        if (closed || bar != null) return;
        GestureService host = regular ? null : gestures;
        if (host == null && !CommandBar.permitted(this)) {
            end("悬浮窗权限不可用，请在系统设置中允许 AnyDive 显示悬浮窗");
            return;
        }
        try {
            bar = new CommandBar(this, host);
            if (busy) bar.working(true);
        } catch (RuntimeException | LinkageError failure) {
            rejectBar(host, LocalReport.summary(failure));
            return;
        }
        CommandBar created = bar;
        main.postDelayed(
                () -> {
                    if (closed || bar != created || onConsole) return;
                    if (!created.shown()) rejectBar(host, "系统未显示窗口");
                    else if (preparing) handOff();
                },
                650);
    }

    private void rejectBar(GestureService host, String reason) {
        if (bar != null) {
            bar.close();
            bar = null;
        }
        if (host != null && CommandBar.permitted(this)) {
            openBar(true);
            return;
        }
        MainActivity screen = MainActivity.foreground();
        if (screen != null) screen.overlayFailed = true;
        end("悬浮窗启动失败，请在系统中允许悬浮窗，或使用通知模式 · " + reason);
    }

    private void handOff() {
        if (closed || !preparing) return;
        MainActivity screen = MainActivity.foreground();
        if (screen == null) {
            end("启动共享时请保持控制台在前台");
            return;
        }
        report("切换到目标应用");
        if (!screen.leaveConsole()) {
            end("无法切回桌面，请重新打开控制台");
            return;
        }
        preparing = false;
        // onStop, not a fixed animation delay, tells us when the console is off screen.
        // watch() bounds the wait if Android never finishes hiding the activity.
        awaitingExit = true;
    }

    void console(boolean shown) {
        if (closed || preparing) return;
        if (awaitingExit && !shown && MainActivity.foreground() == null) {
            awaitingExit = false;
            if (!usable()) {
                end("锁屏或屏幕尺寸变化，已停止共享");
                return;
            }
            try {
                report("等待第一帧");
                capture.begin();
            } catch (RuntimeException | LinkageError error) {
                end(stage + "失败 · " + LocalReport.summary(error));
                return;
            }
        }
        if (!continuous) {
            if (shown) end("已返回控制台，停止共享");
            return;
        }
        onConsole = shown;
        if (shown && busy) sendJson("text", "text", "停止");
        if (bar != null) bar.visible(!shown);
        if (!shown && ready && bar == null && !notificationOnly) {
            if (gestures == null && GestureService.active != null) {
                gestures = GestureService.active;
                gestures.attach(this);
            }
            openBar(false);
        }
        hidden = shown || editing;
    }

    private void display(String message) {
        if (bar != null && !onConsole && bar.message(message)) return;
        Toast.makeText(this, message, Toast.LENGTH_LONG).show();
    }

    private void working(boolean value) {
        if (busy == value) return;
        busy = value;
        if (bar != null) bar.working(value);
    }

    void beginEdit() {
        editing = hidden = true;
        if (parallel) {
            ++requestNumber;
            sendJson("editing", "active", true);
        } else if (busy) sendJson("text", "text", "停止");
    }

    void finishEdit() {
        editing = false;
        hidden = onConsole;
        if (parallel) {
            long n = requestNumber;
            main.postDelayed(() -> {
                if (!closed && !editing && n == requestNumber)
                    sendJson("editing", "active", false);
            }, 500);
        }
    }

    void submit(String next) {
        if (closed || !ready || !continuous || next.isEmpty()) return;
        working(true);
        if (parallel) {
            // Queue the new goal (or stop) before allowing the old one to act.
            sendJson("text", "text", next);
            return;
        }
        long n = ++requestNumber;
        // Release our keyboard/focus before the controller reads the next screen.
        main.postDelayed(
                () -> {
                    if (!closed && !editing && n == requestNumber) sendJson("text", "text", next);
                },
                500);
    }

    boolean intercepts(float x, float y) {
        return bar != null && bar.intersects(x, y);
    }

    void microphone(boolean on, boolean foreground) {
        if (closed || !continuous || !ready || voice == on) return;
        if (on
                && (checkSelfPermission(Manifest.permission.RECORD_AUDIO)
                                != PackageManager.PERMISSION_GRANTED
                        || (!foreground && !microphonePrepared && Build.VERSION.SDK_INT >= 30))) {
            display("请点通知返回控制台，打开实时语音并允许麦克风");
            return;
        }
        if (on && !microphonePrepared && Build.VERSION.SDK_INT >= 30) {
            try {
                startForeground(
                        7,
                        notification("正在连接语音"),
                        ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION
                                | ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE);
            } catch (RuntimeException failed) {
                display("无法开启麦克风，请重新开始共享并勾选实时语音");
                return;
            }
        }
        microphonePrepared |= on;
        voice = on;
        getSharedPreferences("options", MODE_PRIVATE).edit().putBoolean("voice", on).apply();
        sendJson("voice", "enabled", on);
        if (on) capture.startAudio();
        working(false);
        if (bar != null) bar.refresh();
        last = on ? "正在连接语音" : "已关闭麦克风，仍可输入文字";
        getSystemService(NotificationManager.class).notify(7, notification(last));
    }

    void audioFailed() {
        main.post(
                () -> {
                    if (closed || !voice) return;
                    if (!continuous) {
                        end("麦克风不可用");
                        return;
                    }
                    microphone(false, false);
                    display("麦克风不可用，仍可输入文字");
                });
    }

    void sendJson(String kind, Object... fields) {
        if (closed) return;
        try {
            JSONObject msg = new JSONObject().put("kind", kind);
            for (int i = 0; i < fields.length; i += 2) msg.put((String) fields[i], fields[i + 1]);
            if (!socket.send(msg.toString())) abort("连接已断开");
        } catch (Exception e) {
            abort("消息发送失败");
        }
    }

    void send(ByteString packet) {
        if (closed) return;
        if (socket.queueSize() > 750000 || !socket.send(packet)) abort("网络过慢，停止共享");
    }

    boolean allowsFrame(long frame) {
        return !closed && capture != null && frame <= capture.seq && capture.visibility.allows(frame);
    }

    void screenHidden(long frame) {
        if (closed) return;
        // Older peers cannot invalidate an in-flight plan. Retain fail-closed behavior.
        if (!screenPause) {
            abort("屏幕不可见，已停止共享");
            return;
        }
        sendJson("screen_hidden", "frame", frame);
        main.postDelayed(() -> {
            if (!closed && capture != null && capture.visibility.expired(SystemClock.elapsedRealtime()))
                end("屏幕持续不可见，已停止共享", "screen_timeout");
        }, ScreenVisibility.GRACE_MS);
    }

    void abort(String reason) {
        main.post(() -> end(reason));
    }

    // Closing even an idle TLS socket can write to the network. Use this session's
    // own dispatcher so a rejected handshake cannot crash the UI during teardown.
    private static void closeTransport(OkHttpClient client, WebSocket socket, String stopSource) {
        if (client == null) return;
        ExecutorService worker = client.dispatcher().executorService();
        worker.execute(
                () -> {
                    try {
                        // Report only fixed stop codes, never the local status text.
                        // Never wait to drain a backlog of screen or microphone data.
                        if (socket != null && !(stopSource != null && socket.queueSize() == 0
                                && socket.send("{\"kind\":\"stop\",\"source\":\"" + stopSource + "\"}")
                                && socket.close(1000, "user".equals(stopSource) ? "user_stop" : stopSource)))
                            socket.cancel();
                        client.connectionPool().evictAll();
                    } finally {
                        worker.shutdown();
                    }
                });
    }

    void stopSharing() {
        end("已停止共享和收音", "user");
    }

    void end(String reason) {
        end(reason, null);
    }

    private void end(String reason, String stopSource) {
        if (closed) return;
        closed = true;
        pairing = null;
        last = (result != null && !reason.equals(result)) ? result + " · " + reason : reason;
        String graceful = ready ? stopSource : null;
        ready = false;
        main.removeCallbacksAndMessages(null);
        closeTransport(client, socket, graceful);
        if (bar != null) {
            bar.close();
            bar = null;
        }
        if (capture != null) capture.close();
        if (projection != null) projection.stop();
        if (gestures != null) gestures.detach();
        if (Build.VERSION.SDK_INT >= 24) stopForeground(STOP_FOREGROUND_REMOVE);
        else stopForeground(true);
        stopSelf();
        if (running == this) running = null;
        LocalReport.clear(this);
        MainActivity screen = MainActivity.foreground();
        if (screen != null) screen.stopped(last);
        else Toast.makeText(this, reason, Toast.LENGTH_LONG).show();
    }

    @Override
    public void onDestroy() {
        end("共享已结束");
        super.onDestroy();
    }
}
