package app.anydive.phone;

/** A blackout invalidates all earlier commands, even if the same pixels return. */
final class ScreenVisibility {
    static final long GRACE_MS = 2000;
    private long invalidThrough;
    private long deadline;

    // The capture thread changes the gate. The UI thread checks commands and the timer.
    synchronized boolean pause(long lastFrame, long now) {
        if (lastFrame == 0 || deadline != 0) return false;
        invalidThrough = lastFrame;
        deadline = now + GRACE_MS;
        return true;
    }

    synchronized boolean paused() {
        return deadline != 0;
    }

    synchronized boolean expired(long now) {
        return deadline != 0 && now >= deadline;
    }

    synchronized boolean allows(long frame) {
        return deadline == 0 && frame > invalidThrough;
    }

    synchronized void published(long frame) {
        if (frame > invalidThrough) deadline = 0;
    }
}
