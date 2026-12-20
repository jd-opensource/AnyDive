package app.anydive.phone;

/** No Android calls. Times are elapsed milliseconds, with no sleeps. */
public final class ScreenVisibilityTest {
    private static void check(boolean condition) {
        if (!condition) throw new AssertionError();
    }

    public static void main(String[] args) {
        ScreenVisibility screen = new ScreenVisibility();
        check(!screen.pause(0, 10)); // Startup still waits for a real first frame.
        check(!screen.paused() && !screen.allows(0));
        screen.published(1);
        check(screen.allows(1));
        check(screen.pause(1, 50));
        check(!screen.allows(1) && !screen.allows(2));
        check(!screen.pause(1, 230));
        screen.published(1);
        check(screen.paused());
        screen.published(2);
        check(!screen.paused() && screen.allows(2) && !screen.allows(1));
        check(screen.pause(2, 1400));
        check(!screen.expired(2050)); // A delayed timer for the earlier blackout.
        check(!screen.pause(2, 3300)); // More black buffers cannot extend the grace period.
        check(!screen.expired(3399) && screen.expired(3400));
        check(!screen.allows(3));
    }
}
