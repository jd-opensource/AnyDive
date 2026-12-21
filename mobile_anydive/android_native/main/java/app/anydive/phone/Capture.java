package app.anydive.phone;

import android.graphics.Bitmap;
import android.graphics.PixelFormat;
import android.hardware.display.DisplayManager;
import android.hardware.display.VirtualDisplay;
import android.media.AudioFormat;
import android.media.AudioRecord;
import android.media.Image;
import android.media.ImageReader;
import android.media.MediaRecorder;
import android.media.projection.MediaProjection;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.SystemClock;

import okio.ByteString;

import java.io.ByteArrayOutputStream;
import java.io.DataOutputStream;
import java.nio.ByteBuffer;

/** Capture the latest pixels only. No audio or screen data is written to disk. */
final class Capture {
    private final SessionService session;
    final ScreenVisibility visibility = new ScreenVisibility();
    private final HandlerThread thread = new HandlerThread("AnyDive capture");
    private final int w, h;
    private ImageReader reader;
    private VirtualDisplay display;
    private long lastRead;
    private int[] previous;
    private volatile boolean closed;
    volatile long seq;

    Capture(SessionService session) {
        this.session = session;
        w = session.frameWidth;
        h = session.frameHeight;
    }

    void prepare(MediaProjection projection, int dpi) {
        thread.start();
        reader = ImageReader.newInstance(w, h, PixelFormat.RGBA_8888, 3);
        Handler handler = new Handler(thread.getLooper());
        reader.setOnImageAvailableListener(
                r -> {
                    if (closed || scheduled) return;
                    scheduled = true;
                    // Drain to the most recent image, including the last frame of an animation.
                    handler.postDelayed(
                            () -> readLatest(r),
                            Math.max(0, 130 - (SystemClock.elapsedRealtime() - lastRead)));
                },
                handler);
        display =
                projection.createVirtualDisplay(
                        "AnyDive",
                        w,
                        h,
                        dpi,
                        DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,
                        null,
                        null,
                        null);
        if (display == null) throw new IllegalStateException();
    }

    // Do not expose the console, bootstrap fields or permission dialog to the controller.
    void begin() {
        display.setSurface(reader.getSurface());
        if (session.voice) startAudio();
    }

    private boolean scheduled;

    private void readLatest(ImageReader r) {
        scheduled = false;
        if (closed) return;
        try (Image img = r.acquireLatestImage()) {
            if (img != null && !session.hidden)
                publish(unpack(img));
        } catch (Exception e) {
            if (!closed) session.abort("读取屏幕失败 · " + e.getClass().getSimpleName());
        }
    }

    private Bitmap unpack(Image img) {
        Image.Plane p = img.getPlanes()[0];
        ByteBuffer buffer = p.getBuffer();
        int stride = p.getRowStride();
        if (p.getPixelStride() != 4 || stride < 4 * w) throw new IllegalStateException();
        Bitmap bmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
        if (stride == 4 * w) {
            bmp.copyPixelsFromBuffer(buffer);
        } else {
            ByteBuffer tight = ByteBuffer.allocate(w * h * 4);
            for (int i = 0; i < h; i++) {
                buffer.limit(i * stride + 4 * w).position(i * stride);
                tight.put(buffer);
            }
            tight.rewind();
            bmp.copyPixelsFromBuffer(tight);
        }
        return bmp;
    }

    private void publish(Bitmap bmp) throws Exception {
        lastRead = SystemClock.elapsedRealtime();
        int[] pixels = new int[w * h];
        bmp.getPixels(pixels, 0, w, 0, 0, w, h);
        int diff = 0, visible = 0;
        for (int i = (h / 25) * w; i < pixels.length - (h / 20) * w; i++) {
            int c = pixels[i];
            // Ignore the edge stop bubble when checking for a protected/black display.
            if (i % w < w * 4 / 5 && (c & 0x00f0f0f0) != 0) visible++;
            if (previous != null) {
                int d = previous[i];
                if (Math.abs((c & 255) - (d & 255))
                                + Math.abs(((c >> 8) & 255) - ((d >> 8) & 255))
                                + Math.abs(((c >> 16) & 255) - ((d >> 16) & 255))
                        > 110) diff++;
            }
        }
        if (visible < 80) {
            // A transition may deliver just one black buffer and then no more callbacks.
            // Never forward that buffer. Restart change detection on the next visible one.
            if (visibility.pause(seq, lastRead)) {
                previous = null;
                session.screenHidden(seq);
            }
            return;
        }
        if (previous != null && diff < 80) return;
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        DataOutputStream packet = new DataOutputStream(bytes);
        packet.writeByte('F');
        packet.writeLong(seq + 1);
        if (!bmp.compress(Bitmap.CompressFormat.JPEG, 86, bytes)) throw new IllegalStateException();
        synchronized (this) {
            if (closed || session.hidden) return;
            if (visibility.expired(SystemClock.elapsedRealtime())) return;
            previous = pixels;
            seq++;
            session.send(ByteString.of(bytes.toByteArray()));
            visibility.published(seq);
        }
    }

    synchronized void heartbeat() {
        if (!closed && seq > 0 && !visibility.paused()) session.sendJson("still", "frame", seq);
    }

    private boolean recording;

    synchronized void startAudio() {
        if (closed || recording || !session.voice) return;
        recording = true;
        new Thread(this::audio, "AnyDive microphone").start();
    }

    @android.annotation.SuppressLint("MissingPermission")
    private void audio() {
        final int format = AudioFormat.ENCODING_PCM_16BIT, mono = AudioFormat.CHANNEL_IN_MONO;
        AudioRecord mic = null;
        try {
            mic =
                    new AudioRecord(
                            MediaRecorder.AudioSource.VOICE_RECOGNITION,
                            24000,
                            mono,
                            format,
                            Math.max(7680, 2 * AudioRecord.getMinBufferSize(24000, mono, format)));
            mic.startRecording();
            byte[] packet = new byte[1921];
            packet[0] = 'A';
            while (!closed && session.voice) {
                int n = mic.read(packet, 1, 1920, AudioRecord.READ_BLOCKING);
                if (n <= 0 || n % 2 != 0) throw new IllegalStateException();
                if (!closed && session.voice && session.ready && !visibility.paused())
                    session.send(ByteString.of(packet, 0, n + 1));
            }
        } catch (RuntimeException failed) {
            if (!closed) session.audioFailed();
        } finally {
            if (mic != null) mic.release();
            synchronized (this) {
                recording = false;
            }
        }
    }

    void close() {
        closed = true;
        if (display != null) display.release();
        if (reader != null) reader.close();
        thread.quitSafely();
    }
}
